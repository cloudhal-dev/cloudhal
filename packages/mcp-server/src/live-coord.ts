/**
 * What the phase B live tools share (RFC-0058 §6, §6a.4–5, §7): who asks, what the node looks
 * like, one request to its room, and how the room's refusals read.
 *
 * - The actor comes from the credential (`liveActor` for agents; a person as themselves), the
 *   role from the site's membership (`callerRole`), never from arguments.
 * - Below the site's `coordination` level every phase B tool answers `coordination_off`; a
 *   runtime without rooms (stdio `cloudhal mcp`) answers `room_unavailable`.
 * - One `coord` request per call, within `COORD_BUDGET_MS`, with a fresh `requestId` the runtime
 *   reuses when it retries (the room answers a repeated id as it did the first time).
 */
import { holds, type Principal } from "@cloudhal/agent-runtime";
import type { LiveActor, LiveLocator } from "@cloudhal/core-contracts";
import { liveAtLeast } from "@cloudhal/core-ts";
import {
  actorColor,
  type ClaimFence,
  type CoordAnswer,
  type CoordOp,
  type CoordProblem,
  type CoordRequest,
  isLiveRole,
  type LiveRole,
} from "@cloudhal/core-ts/live";
import {
  entryLimitCheck,
  id,
  type JsonSchema,
  obj,
  requireSite,
  type ToolContext,
  ToolError,
  type ToolErrorCode,
} from "./common.ts";
import { type LiveNode, type LiveRooms, liveLevel, withinBudget } from "./live.ts";
import { liveActor, liveRunOf, plainLabel } from "./live-actor.ts";

/** How long a claim or plan call waits for its room. */
export const COORD_BUDGET_MS = 3_000;
/** The node kinds claims and work items live on. */
export const TARGET_KINDS = ["entry", "page", "menu", "term", "site"] as const;

export const TARGET: JsonSchema = obj(
  { kind: { type: "string", enum: [...TARGET_KINDS] }, id },
  ["kind", "id"],
  { description: "The node: an article (entry), page, menu, term or the site" },
);
/** One part of the node: a field, a body block, or a JSON Pointer (none of them: the node). */
export const PART: JsonSchema = obj(
  {
    field: {
      type: "string",
      maxLength: 200,
      description: "title, summary, body, sections, seo or fields.<key>",
    },
    block: { type: "string", pattern: "^blk_[0-9A-Za-z]{8,24}$" },
    pointer: { type: "string", maxLength: 1024, description: "A JSON Pointer, e.g. /sections/2" },
    locale: { type: "string", maxLength: 35 },
  },
  [],
);
export const SCOPE: JsonSchema = { type: "array", minItems: 1, maxItems: 50, items: PART };
export const INTENT: JsonSchema = {
  type: "string",
  minLength: 1,
  maxLength: 280,
  description: "What you will do there, plain text people see",
};
export const CLAIM_ID: JsonSchema = { type: "string", pattern: "^clm_[0-9A-Za-z]{8,24}$" };
export const WORK_ITEM_ID: JsonSchema = { type: "string", pattern: "^wki_[0-9A-Za-z]{8,24}$" };
export const TTL: JsonSchema = {
  type: "integer",
  minimum: 1,
  maximum: 900,
  description: "Seconds the claim lives without activity (≤ 900)",
};
/** A room's answer: `status` and what goes with it (`granted`'s claim, `conflict`'s holders…). */
export const COORD_ANSWER: JsonSchema = {
  type: "object",
  properties: {
    status: { type: "string" },
    notices: { type: "array", description: "Notices for you since your last call here" },
  },
  required: ["status"],
};
/** Claims, plans and Stop change no content: every mode may make them (like `open_run`). */
export const COORDINATION = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

/**
 * A person's role on the site (`forSite` applied it), for exclusive claims, Take over and Stop.
 * Only people have one (RFC-0058 §6: people win; Take over and Stop are people's controls): an
 * agent key or OAuth client never gets its creator's role, and neither does an automation. Their
 * rights come from their mode (exclusive claims in `auto`/`bypass`, the room's rule) and, for
 * Stop, from owning the run (`live-stop.ts`).
 *
 * A person-less human principal holding `content:write` counts as an editor: that is the
 * auth-less local server (`cloudhal studio` without a membership source), whose one user is
 * the site's owner in all but name.
 */
export function callerRole(principal: Principal | undefined): LiveRole | undefined {
  if (principal?.actor.kind !== "human") return undefined;
  const role = principal.person?.role;
  if (isLiveRole(role)) return role;
  return !principal.person && holds(principal.scopes, "content:write") ? "editor" : undefined;
}

/** Who the room sees: the agent as presence shows it, or the person as themselves. */
export function coordActor(ctx: ToolContext): LiveActor {
  const client = ctx.client ?? "mcp";
  const agent = liveActor(ctx.principal, { run: ctx.run, session: ctx.session, client });
  if (agent) return agent;
  const { actor, person } = ctx.principal;
  const actorId = person?.id ?? actor.id;
  return {
    kind: actor.kind === "system" ? "system" : "human",
    id: actorId,
    name: plainLabel(actor.name ?? person?.name ?? "", 200) || actorId,
    color: actorColor(actorId),
    client,
  };
}

/** The room API of the runtime, once the site is at `coordination`; throws otherwise. */
export async function coordRooms(
  ctx: ToolContext,
  siteId: string,
): Promise<Required<Pick<LiveRooms, "coord">> & LiveRooms> {
  await requireSite(ctx, siteId);
  const level = await liveLevel(ctx, siteId);
  if (!liveAtLeast(level, "coordination"))
    throw new ToolError(
      "coordination_off",
      `live coordination is ${level === "off" ? "off" : "at presence only"} on this site: a person turns on "Presence and coordination" in Site settings › Live. Work without claims until then.`,
    );
  const live = ctx.live;
  if (!live?.coord)
    throw new ToolError(
      "room_unavailable",
      "this server has no live rooms (cloudhal mcp over stdio runs apart from Studio), so claims and plans cannot be kept here",
    );
  return live as Required<Pick<LiveRooms, "coord">> & LiveRooms;
}

const newRequestId = (): string => crypto.randomUUID().replaceAll("-", "");

/**
 * One request to the node's room, as the caller (with its role and, for agents, the touch that
 * shows the call in presence). Throws `room_unavailable` when the room does not answer in time.
 */
export async function askRoom(
  ctx: ToolContext,
  input: { siteId: string; node: LiveNode; tool: string; op: CoordOp },
): Promise<CoordAnswer> {
  const live = await coordRooms(ctx, input.siteId);
  const actor = coordActor(ctx);
  const role = callerRole(ctx.principal);
  const run = liveRunOf(ctx.run, ctx.session);
  const request = {
    ...input.op,
    actor,
    ...(role ? { role } : {}),
    requestId: newRequestId(),
    ...(actor.kind === "agent" || actor.kind === "system"
      ? { touch: { call: { tool: input.tool }, ...(run ? { run } : {}) } }
      : {}),
  } as CoordRequest;
  const answer = await withinBudget(
    () => live.coord(input.siteId, input.node, request),
    undefined,
    COORD_BUDGET_MS,
  );
  if (!answer)
    throw new ToolError(
      "room_unavailable",
      "the live room did not answer; call again (the same call is safe to repeat)",
    );
  return answer;
}

const REFUSALS: Readonly<Record<CoordProblem, [ToolErrorCode, string]>> = {
  wrong_node: ["invalid", "every part of scope must be on target"],
  invalid_claim: [
    "invalid",
    "scope: 1–50 parts of the node; intent: plain text of 1–280 characters; ttlSec: 1–900",
  ],
  exclusive_needs_mode: [
    "denied",
    "exclusive claims are for agents in auto or bypass mode; claim with mode soft",
  ],
  exclusive_too_large: [
    "invalid",
    "an agent's exclusive claim names at most 20 blocks (fields, blocks or pointers, not a whole body or node); claim smaller parts, or soft",
  ],
  exclusive_needs_role: ["denied", "exclusive claims need a role of editor or above"],
  too_many_claims: [
    "conflict",
    "you already hold 5 claims on this node; release one (release_claim) first",
  ],
  queue_full: ["conflict", "50 requests already wait for this scope; try another part"],
  not_found: ["not_found", "no such claim or work item on this node (released or expired)"],
  not_holder: ["denied", "that claim is someone else's"],
  takeover_needs_role: ["denied", "Take over needs a role of editor or above"],
  person_claim: ["denied", "an agent never takes over a person's claim"],
  too_many_items: ["conflict", "this node already holds 200 work items"],
  invalid_item: [
    "invalid",
    "each item needs a scope on target and an intent of 1–280 plain characters",
  ],
  unknown_parent: ["invalid", "parentId names no work item of this node"],
  not_planned: ["conflict", "only a planned work item can be taken or changed that way"],
  run_stopped: [
    "run_stopped",
    "a person stopped this run: its claims ended and its calls are refused; stop working on this node",
  ],
  view_only: ["denied", "viewers cannot claim"],
  coordination_off: ["coordination_off", "live coordination is off on this site"],
  not_allowed: [
    "denied",
    "only the run's own person, or an editor or above, may stop a run or take over",
  ],
};

/** The tool error for a room's refusal. */
export function refusal(problem: CoordProblem): ToolError {
  const [code, message] = REFUSALS[problem] ?? ["conflict", problem];
  return new ToolError(code, message);
}

/** An answer as a tool result: refusals thrown, the caller's notices kept when there are any. */
export function resultOf(answer: CoordAnswer): Record<string, unknown> {
  if (answer.status === "refused") throw refusal(answer.problem);
  const { notices, room: _room, ...rest } = answer;
  return { ...rest, ...(notices.length > 0 ? { notices } : {}) };
}

/** A target from arguments. */
export function targetOf(raw: unknown): LiveNode {
  const t = raw as { kind?: unknown; id?: unknown } | undefined;
  if (typeof t?.kind !== "string" || typeof t.id !== "string")
    throw new ToolError("invalid", "target: {kind, id}");
  return { kind: t.kind, id: t.id } as LiveNode;
}

/** Scope parts as locators on the target. */
export function locatorsOf(siteId: string, node: LiveNode, parts: unknown): LiveLocator[] {
  if (!Array.isArray(parts) || parts.length === 0)
    throw new ToolError("invalid", "scope: at least one part ({} is the whole node)");
  return parts.map((raw) => {
    const p = (raw ?? {}) as Record<string, unknown>;
    const str = (k: string) => (typeof p[k] === "string" ? { [k]: p[k] as string } : {});
    return {
      siteId,
      node: { kind: node.kind, id: node.id },
      ...str("locale"),
      ...str("field"),
      ...str("block"),
      ...str("pointer"),
    };
  });
}

/** What a claim needs of the node: its fence and its addressable parts in document order. */
export interface NodeShape {
  fence: ClaimFence;
  candidates: LiveLocator[];
}

/**
 * Reads the node (it must be the site's) and checks an own-limited caller may work on it:
 * their own article only. `claimed` blocks get their hashes in the fence.
 */
export async function nodeShape(
  ctx: ToolContext,
  siteId: string,
  node: LiveNode,
  claimed: readonly LiveLocator[] = [],
): Promise<NodeShape> {
  if (node.kind === "entry") return entryShape(ctx, siteId, node.id, claimed);
  if (ctx.limit) throw new ToolError("denied", "you may claim and plan only on your own articles");
  if (node.kind === "page") return pageShape(ctx, siteId, node.id);
  const other =
    node.kind === "site"
      ? node.id === siteId
        ? await ctx.store.getSite(siteId)
        : undefined
      : node.kind === "menu"
        ? await ctx.store.getMenu(node.id)
        : await ctx.store.getTerm(node.id);
  if (!other || ("siteId" in other && other.siteId !== siteId))
    throw new ToolError("not_found", `${node.kind} ${node.id} not found`);
  return { fence: { rev: other.rev }, candidates: [] };
}

async function entryShape(
  ctx: ToolContext,
  siteId: string,
  id: string,
  claimed: readonly LiveLocator[],
): Promise<NodeShape> {
  const base = { siteId, node: { kind: "entry" as const, id } };
  const entry = await ctx.store.getContentEntry(id);
  if (!entry || entry.siteId !== siteId) throw new ToolError("not_found", `entry ${id} not found`);
  if (ctx.limit) await entryLimitCheck(ctx, "update", entry);
  const blocks = entry.body.blocks ?? [];
  const wanted = new Set(claimed.flatMap((at) => (at.block ? [at.block] : [])));
  const hashes: Record<string, string> = {};
  for (const blk of blocks) if (wanted.has(blk.id)) hashes[blk.id] = blk.hash;
  const custom = Object.keys(entry.fields ?? {}).map((k) => `fields.${k}`);
  return {
    fence: { rev: entry.rev, ...(Object.keys(hashes).length > 0 ? { hashes } : {}) },
    candidates: [
      ...["title", "summary"].map((field) => ({ ...base, field })),
      ...blocks.map((blk) => ({ ...base, field: "body", block: blk.id })),
      ...custom.map((field) => ({ ...base, field })),
    ],
  };
}

async function pageShape(ctx: ToolContext, siteId: string, id: string): Promise<NodeShape> {
  const base = { siteId, node: { kind: "page" as const, id } };
  const page = await ctx.store.getPage(id);
  if (!page || page.siteId !== siteId) throw new ToolError("not_found", `page ${id} not found`);
  return {
    fence: { rev: page.rev },
    candidates: [
      { ...base, pointer: "/title" },
      { ...base, pointer: "/seo" },
      ...page.sections.map((_s, i) => ({ ...base, pointer: `/sections/${i}` })),
    ],
  };
}
