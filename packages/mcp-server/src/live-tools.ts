/**
 * RFC-0058 §7's first live tools (phase A):
 *
 * - `open_run` / `close_run` (§6b.1): session runs for any agent key or OAuth client, nested under
 *   an orchestrator's open run for its sub-agents. Stored in `schedule_runs` (`SqlSessionRuns`);
 *   an idle run closes itself after 30 minutes. `begin_run`/`end_run` stay for automations.
 * - `get_activity` (§6b.4, `content:read`): who is on a node, grouped by run, and its free scopes;
 *   or, without a node, the site lobby's roll-up. With the site's `live` setting `off` it says so.
 *
 * At the `coordination` level `get_activity` also lists a node's claims (intents, queue lengths)
 * and work items, and carries the caller's notices. Phase B's claim, plan and Stop tools are in
 * `live-claim-tools.ts`, `live-plan-tools.ts` and `live-stop.ts`.
 */
import { LIVE_LEVELS, liveAtLeast } from "@cloudhal/core-ts";
import { SqlSessionRuns } from "@cloudhal/schedules/sql";
import {
  id,
  type JsonSchema,
  obj,
  requireSite,
  str,
  type ToolContext,
  type ToolDefinition,
  ToolError,
} from "./common.ts";
import { type LiveNode, liveLevel, TOUCH_BUDGET_MS, withinBudget } from "./live.ts";
import {
  coordinatedActivity,
  freeScopes,
  lobbyActivity,
  nodeParts,
  roomActivity,
} from "./live-activity.ts";
import { askRoom } from "./live-coord.ts";
import { forgetSession } from "./session-attach.ts";

const RUN_ID = { type: "string", pattern: "^run_[A-Za-z0-9]{6,32}$" };
/** Session runs: bookkeeping that changes no content, so every mode allows it (like `begin_run`). */
const BOOKKEEPING = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};
const READ = { ...BOOKKEEPING, idempotentHint: true };
const NODE_KINDS = ["entry", "page", "menu", "term", "site"];
/** How long `get_activity` waits for a room or the lobby. */
const READ_BUDGET_MS = 3_000;
const LIVE: JsonSchema = {
  type: "object",
  properties: { live: { type: "string", enum: [...LIVE_LEVELS] } },
  required: ["live"],
};

const OPEN_REFUSALS = {
  invalid_label: () =>
    new ToolError("invalid", "label: plain text of at most 200 characters, on one line"),
  parent_not_open: (parent: string | undefined) =>
    new ToolError(
      "not_found",
      `parentRunId: ${parent} is not an open run of this site; open the parent first, or leave parentRunId out`,
    ),
  too_many_runs: () =>
    new ToolError(
      "conflict",
      "this key already has 100 open session runs on the site; close some with close_run",
    ),
} as const;

/** The caller's actor id, for an agent key or OAuth client outside an automation run. */
function sessionCredential(ctx: ToolContext): string {
  if (ctx.run)
    throw new ToolError("run", "inside an automation run, calls belong to it (begin_run, end_run)");
  if (ctx.principal.actor.kind !== "agent")
    throw new ToolError("denied", "session runs belong to agent keys and OAuth clients");
  return ctx.principal.actor.id;
}

const sessionRuns = (ctx: ToolContext) =>
  new SqlSessionRuns(ctx.store.sql, ctx.now ? { now: ctx.now } : {});

function openRun(): ToolDefinition {
  return {
    name: "open_run",
    title: "Open a session run",
    description:
      "Open a session run so your calls show together in presence and the audit log: pass the runId it returns on your calls. An orchestrator opens one and its sub-agents each open a child with parentRunId, so people see them as one group. A run closes itself after 30 minutes without calls; close it with close_run when you are done. label is plain text people see (for example the task).",
    inputSchema: obj(
      {
        siteId: id,
        parentRunId: { ...RUN_ID, description: "An open run of the same site to nest under" },
        label: str("What the run is for, plain text (≤ 200 characters)", { maxLength: 200 }),
      },
      ["siteId"],
    ),
    outputSchema: obj(
      {
        runId: { type: "string" },
        siteId: { type: "string" },
        parentRunId: { type: "string" },
        label: { type: "string" },
        openedAt: { type: "string" },
        idleMinutes: { type: "integer" },
      },
      ["runId", "siteId", "openedAt", "idleMinutes"],
    ),
    annotations: BOOKKEEPING,
    scopes: [],
    handler: async (a, ctx) => {
      const siteId = a.siteId as string;
      const credential = sessionCredential(ctx);
      await requireSite(ctx, siteId);
      const runs = sessionRuns(ctx);
      await runs.closeIdle(siteId).catch(() => 0);
      const parentRunId = typeof a.parentRunId === "string" ? a.parentRunId : undefined;
      const label = typeof a.label === "string" ? a.label : undefined;
      const opened = await runs.open({ siteId, credential, parentRunId, label });
      if (!opened.ok) throw OPEN_REFUSALS[opened.code](parentRunId);
      ctx.report?.({ runId: opened.run.id });
      return {
        runId: opened.run.id,
        siteId,
        ...(parentRunId ? { parentRunId } : {}),
        ...(label !== undefined ? { label } : {}),
        openedAt: opened.run.occurrenceAt,
        idleMinutes: 30,
      };
    },
  };
}

function closeRun(): ToolDefinition {
  return {
    name: "close_run",
    title: "Close a session run",
    description:
      "Close a session run you opened with open_run. Its agents leave presence 90 seconds after their last call. Child runs stay open until they are closed or go idle.",
    inputSchema: obj({ runId: RUN_ID }, ["runId"]),
    outputSchema: obj({ runId: { type: "string" }, closed: { type: "boolean" } }, [
      "runId",
      "closed",
    ]),
    annotations: BOOKKEEPING,
    scopes: [],
    handler: async (a, ctx) => {
      const runId = a.runId as string;
      const credential = sessionCredential(ctx);
      const runs = sessionRuns(ctx);
      const done = await runs.close(runId, credential);
      if (done === "not_found")
        throw new ToolError("not_found", `${runId} is not a session run this key opened`);
      forgetSession(runId);
      const record = await runs.get(runId);
      const siteId = record?.run.siteId;
      if (siteId) {
        await runs.closeIdle(siteId).catch(() => 0);
        const live = ctx.live;
        if (live && done === "closed" && liveAtLeast(await liveLevel(ctx, siteId), "presence"))
          await withinBudget(() => live.closeRun(siteId, runId), undefined, TOUCH_BUDGET_MS);
      }
      return { runId, closed: done === "closed" };
    },
  };
}

async function activity(a: Record<string, unknown>, ctx: ToolContext) {
  const siteId = a.siteId as string;
  await requireSite(ctx, siteId);
  const level = await liveLevel(ctx, siteId);
  if (!liveAtLeast(level, "presence"))
    return {
      live: level,
      note: "Live presence is off on this site (a person turns it on in Site settings); tools work as usual.",
    };
  const live = ctx.live;
  if (!live)
    return {
      live: level,
      available: false,
      note: "This server has no live rooms (cloudhal mcp over stdio runs apart from Studio); presence is not tracked here.",
    };
  const unavailable = () =>
    new ToolError("room_unavailable", "the live room did not answer; call get_activity again");
  const raw = a.node as { kind?: unknown; id?: unknown } | undefined;
  if (!raw) {
    const view = await withinBudget(() => live.lobby(siteId), undefined, READ_BUDGET_MS);
    if (!view) throw unavailable();
    return { live: level, ...lobbyActivity(view) };
  }
  const node = { kind: raw.kind, id: raw.id } as LiveNode;
  const parts = await nodeParts(ctx, siteId, node);
  if (liveAtLeast(level, "coordination") && live.coord) {
    const answer = await askRoom(ctx, { siteId, node, tool: "get_activity", op: { op: "view" } });
    if (answer.status !== "view" || !answer.room) throw unavailable();
    return { live: level, node, ...coordinatedActivity(parts, answer) };
  }
  const view = await withinBudget(() => live.room(siteId, node), undefined, READ_BUDGET_MS);
  if (!view) throw unavailable();
  const free = freeScopes(parts, view.presence);
  return { live: level, node, ...roomActivity(view), ...(free ? { free } : {}) };
}

function getActivity(): ToolDefinition {
  return {
    name: "get_activity",
    title: "Who is working where",
    description:
      "Read first before a large edit. With node: who is on that article or page now (people and agents, grouped by run, with what they do and where) and its free scopes: the fields, blocks or sections nobody is at or has claimed, where you can work without meeting anyone; with coordination on, also the claims (intent, queue length) and planned work items. Without node: the site's nodes with someone on them, and the runs in progress. Says so when live presence is off.",
    inputSchema: obj(
      {
        siteId: id,
        node: obj({ kind: { type: "string", enum: NODE_KINDS }, id }, ["kind", "id"]),
      },
      ["siteId"],
    ),
    outputSchema: LIVE,
    annotations: READ,
    scopes: ["content:read"],
    handler: activity,
  };
}

/** The live tools, in `tools/list` order. */
export function liveTools(): ToolDefinition[] {
  return [getActivity(), openRun(), closeRun()];
}
