/**
 * Room-sequenced writes on the MCP server's side (RFC-0058 §6a.3): which calls go to a node's
 * room, the one request each sends, and the reply.
 *
 * - **When.** The site's `live` level is `coordination` and the runtime has rooms that take writes
 *   (`LiveRooms.write`): an agent's write wakes the room (§6a.3: a room is live while anyone is
 *   connected or an agent wrote in the last 10 minutes), so every eligible agent write goes
 *   through it. Below `coordination`, on stdio (no rooms), or for a call the room does not
 *   sequence, the tool runs against the store exactly as before.
 * - **What.** `edit_body` (not `mode: "propose"`), `patch_draft`, and `update_entry` when it
 *   changes only the fields a room keeps on its node (title, summary, body, fields, cover image).
 *   Calls under an own limit stay on the store (the limit's owner lookup is the server's). A
 *   server with a Build view sends its calls too (phase C4b): the room's answer is told to the
 *   view here (`toldBuild`), as the tool tells it outside a room, so the view stays the SSE view
 *   of the same page room and its frames do not change.
 * - **The request.** The call's arguments and its touch in one request, with the writer as the
 *   policy engine decided it (actor, scopes, mode) and whether it may change a Form. The room runs
 *   the tool itself (`writeInRoom`), so a refusal reads as it would outside a room.
 * - **The reply.** The tool's own fields, plus `seq`, `pending` (true while the op waits for a
 *   checkpoint; `rev` is then the last committed one) and `notices` when the room has any for the
 *   caller. A write a person was in the way of (B4b, §6) answers as `edit_body`'s `propose` mode
 *   does (`proposal`), with `notices` naming why; it has no `seq`. A room that does not answer in time fails the call with the retryable
 *   `room_unavailable`; retrying with the same `ifHash` is safe (a duplicate is refused by hash).
 */
import { holds } from "@cloudhal/agent-runtime";
import { LiveFrameSchema, type Page } from "@cloudhal/core-contracts";
import { liveAtLeast } from "@cloudhal/core-ts";
import {
  isRoomWriteTool,
  type RoomWriteAnswer,
  type RoomWriteRequest,
  type RoomWriteTool,
} from "@cloudhal/core-ts/live";
import {
  type JsonSchema,
  notifyBuild,
  type ToolContext,
  type ToolDefinition,
  ToolError,
} from "./common.ts";
import { type LiveNode, liveLevel, liveMaxAgents } from "./live.ts";
import { liveActor } from "./live-actor.ts";
import { touchOf } from "./live-touch.ts";
import { defsClosure } from "./schema-transforms.ts";

/** How long a call waits for its room: the op applied and its batch durable (or committed). */
export const ROOM_WRITE_BUDGET_MS = 10_000;

/** `update_entry`'s arguments a room may apply; any other one sends the call to the store. */
const ENTRY_FIELDS = new Set([
  "siteId",
  "entryId",
  "rev",
  "title",
  "summary",
  "body",
  "fields",
  "fieldsStrict",
  "clearFields",
  "coverImage",
]);

/** The node a call writes, when its room may sequence it. */
export function roomNodeOf(tool: string, args: Record<string, unknown>): LiveNode | undefined {
  if (!isRoomWriteTool(tool) || typeof args.siteId !== "string") return undefined;
  const id = (v: unknown) => (typeof v === "string" ? v : undefined);
  if (tool === "edit_body") {
    if (args.mode === "propose") return undefined;
    const entryId = id(args.entryId);
    if (entryId) return { kind: "entry", id: entryId };
    const pageId = id(args.pageId);
    return pageId ? { kind: "page", id: pageId } : undefined;
  }
  if (tool === "patch_draft") {
    const pageId = id(args.pageId);
    return pageId ? { kind: "page", id: pageId } : undefined;
  }
  const entryId = id(args.entryId);
  if (!entryId || Object.keys(args).some((k) => !ENTRY_FIELDS.has(k))) return undefined;
  return { kind: "entry", id: entryId };
}

/** The request a call sends its room, or nothing when the call stays on the store. */
export async function roomRequest(
  def: ToolDefinition,
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<{ siteId: string; node: LiveNode; request: RoomWriteRequest } | undefined> {
  if (!ctx.live?.write || ctx.limit) return undefined;
  const node = roomNodeOf(def.name, args);
  const siteId = args.siteId as string;
  if (!node) return undefined;
  const client = ctx.client ?? "mcp";
  const actor = liveActor(ctx.principal, { run: ctx.run, session: ctx.session, client });
  if (!actor) return undefined;
  if (!liveAtLeast(await liveLevel(ctx, siteId), "coordination")) return undefined;
  const touch = touchOf(ctx, { def, args, client, decision: "allow" });
  const { principal } = ctx;
  const request: RoomWriteRequest = {
    requestId: `rw_${crypto.randomUUID().replaceAll("-", "")}`,
    actor,
    writer: {
      actor: principal.actor,
      scopes: [...principal.scopes],
      ...(principal.mode ? { mode: principal.mode } : {}),
    },
    client,
    tool: def.name as RoomWriteTool,
    args,
    formsWrite: holds(principal.scopes, "forms:write"),
    ...(ctx.claimId ? { claimId: ctx.claimId } : {}),
    ...(touch ? { touch: { call: touch.call, ...(touch.run ? { run: touch.run } : {}) } } : {}),
    at: touch?.at ?? { siteId, node },
    maxAgents: await liveMaxAgents(ctx, siteId),
  };
  return { siteId, node, request };
}

const unavailable = () =>
  new ToolError(
    "room_unavailable",
    "the live room for this node did not answer in time; try the same call again (a repeated change is refused by its ifHash, so a retry is safe)",
    { retryable: true },
  );

/** Sends the request; a room that throws or does not answer in time is `room_unavailable`. */
async function send(
  ctx: ToolContext,
  to: { siteId: string; node: LiveNode; request: RoomWriteRequest },
): Promise<RoomWriteAnswer> {
  const write = ctx.live?.write;
  if (!write) throw unavailable();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(unavailable()), ROOM_WRITE_BUDGET_MS);
  });
  try {
    return await Promise.race([
      write(to.siteId, to.node, to.request).catch(() => Promise.reject(unavailable())),
      late,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A room's answer to a page write, told to the server's Build view (RFC-0020 §6) as the tool
 * tells it outside a room: the page as the room holds it after an applied write, the issues of a
 * patch refused as `invalid_surface`.
 */
async function toldBuild(
  ctx: ToolContext,
  to: { siteId: string; node: LiveNode; request: RoomWriteRequest },
  answer: RoomWriteAnswer,
): Promise<void> {
  const build = ctx.build;
  if (!build || to.node.kind !== "page") return;
  const { tool, args } = to.request;
  const actor = ctx.principal.actor;
  if (answer.status === "refused") {
    const issues = answer.error.details?.issues;
    if (answer.error.code === "invalid_surface" && Array.isArray(issues))
      await notifyBuild(() =>
        build.patchRejected({ siteId: to.siteId, pageId: to.node.id, tool, actor, issues }),
      );
    return;
  }
  const page = answer.result.page;
  if (answer.status !== "applied" || typeof page !== "object" || page === null) return;
  const repairs = answer.result.repairs;
  await notifyBuild(() =>
    build.pageChanged({
      siteId: to.siteId,
      page: page as Page,
      tool,
      actor,
      ...(Array.isArray(args.ops) ? { ops: args.ops as unknown[] } : {}),
      ...(Array.isArray(repairs) ? { repairs: repairs as string[] } : {}),
    }),
  );
}

/** The tool's handler, sending the call to its node's room when it is live (module comment). */
function roomHandler(def: ToolDefinition): ToolDefinition["handler"] {
  return async (args, ctx) => {
    const to = await roomRequest(def, args, ctx);
    if (!to) return def.handler(args, ctx);
    const answer = await send(ctx, to);
    // The room showed the call in presence; the server does not touch again.
    if (ctx.liveCall) ctx.liveCall.roomTouched = true;
    await toldBuild(ctx, to, answer);
    if (answer.status === "refused") {
      const { code, message, details } = answer.error;
      throw new ToolError(code as ToolError["code"], message, {
        ...details,
        ...(answer.notices.length ? { notices: answer.notices } : {}),
      });
    }
    if (answer.status === "proposed")
      return { ...answer.result, ...(answer.notices.length ? { notices: answer.notices } : {}) };
    ctx.report?.({ seq: answer.seq, pending: answer.pending });
    return {
      ...answer.result,
      seq: answer.seq,
      pending: answer.pending,
      ...(answer.notices.length ? { notices: answer.notices } : {}),
    };
  };
}

/** The live fields every room-sequenced tool's reply may carry (RFC-0058 §6a.3, additive). */
function withLiveOutput(schema: JsonSchema): JsonSchema {
  const props = (schema.properties ?? {}) as Record<string, unknown>;
  const defs = (schema.$defs ?? {}) as Record<string, unknown>;
  return {
    ...schema,
    properties: {
      ...props,
      seq: {
        type: "integer",
        minimum: 1,
        description: "RFC-0058: the write's place in its live room's log",
      },
      pending: {
        type: "boolean",
        description:
          "RFC-0058: true while the write waits for the room's next checkpoint (`rev` is then the last committed one)",
      },
      notices: { $ref: "#/$defs/LiveNotices" },
    },
    $defs: { ...defsClosure(LiveFrameSchema as JsonSchema, "LiveNotices"), ...defs },
  };
}

/** `defineTools`' step: the room-sequenced tools get the room path and the live reply fields. */
export function withRoomWrites(def: ToolDefinition): ToolDefinition {
  if (!isRoomWriteTool(def.name)) return def;
  return { ...def, handler: roomHandler(def), outputSchema: withLiveOutput(def.outputSchema) };
}
