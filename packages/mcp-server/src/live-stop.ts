/**
 * Stop (RFC-0058 §6, §6b.1): a person ends a run and its child runs at once. MCP's `stop_run`
 * and Studio's `POST /api/sites/:siteId/live/runs/:runId/stop` both call `stopRun`.
 *
 * 1. Who may: the run's own person (the person the session's key acts for), the key itself or
 *    another key of the same person, or a person whose role is editor and above. Agents never
 *    carry a role (`callerRole`), so an editor's agent key stops only its own person's runs.
 *    Anyone else is refused `not_allowed`.
 * 2. What ends: the run and every run under it (`parentRunId`, `SqlSessionRuns.tree`, ≤ 500).
 *    Their session runs are marked `killed` with `run_stopped`, so `attachSession` refuses their
 *    later calls and no child opens under them. Automation runs are left to their own budgets
 *    and kill switch (RFC-0008); the rooms refuse them all the same.
 * 3. The rooms: `LiveRooms.stop` ends the runs' claims and refuses their claim and touch
 *    requests from now on (`run_stopped`), each room telling the run's agents (notice
 *    `run_stopped`).
 */
import type { OwnershipResolver } from "@cloudhal/agent-runtime";
import type { LiveActor } from "@cloudhal/core-contracts";
import { isEditorOrAbove, type LiveRole } from "@cloudhal/core-ts/live";
import { SqlSessionRuns } from "@cloudhal/schedules/sql";
import type { SqlDriver } from "@cloudhal/storage";
import { callerPerson, obj, type ToolContext, type ToolDefinition, ToolError } from "./common.ts";
import type { LiveRooms } from "./live.ts";
import { withinBudget } from "./live.ts";
import { COORDINATION, callerRole, coordActor, coordRooms } from "./live-coord.ts";
import { forgetSession } from "./session-attach.ts";

/** How long Stop waits for the rooms (the runs are already stopped in storage by then). */
export const STOP_BUDGET_MS = 5_000;
const RUN_ID = { type: "string", pattern: "^run_[A-Za-z0-9]{6,32}$" };

export interface StopRunInput {
  sql: SqlDriver;
  siteId: string;
  runId: string;
  /** Who stops, as the rooms show them. */
  by: LiveActor;
  /** The caller's role on the site. */
  role?: LiveRole | undefined;
  /** The caller's person and credential (actor id), for "the run's own person". */
  person?: string | undefined;
  credential?: string | undefined;
  ownership?: OwnershipResolver | undefined;
  live?: LiveRooms | undefined;
  now?: (() => Date) | undefined;
}

export type StopRunResult =
  | { ok: true; runIds: string[]; stopped: number; rooms: boolean }
  | { ok: false; code: "not_found" | "not_allowed" };

/** May the caller stop a run whose root is `root`? */
async function mayStop(
  input: StopRunInput,
  root: { kind: string; subjectId: string },
): Promise<boolean> {
  if (isEditorOrAbove(input.role)) return true;
  if (root.kind !== "session") return false;
  if (input.credential !== undefined && root.subjectId === input.credential) return true;
  if (!input.person || !input.ownership) return false;
  const owner = await input.ownership
    .personOf({ kind: "agent", id: root.subjectId })
    .catch(() => undefined);
  return owner === input.person;
}

/** Stops `runId` and its child runs; see the module comment. */
export async function stopRun(input: StopRunInput): Promise<StopRunResult> {
  const runs = new SqlSessionRuns(input.sql, input.now ? { now: input.now } : {});
  const tree = await runs.tree(input.siteId, input.runId);
  const root = tree[0];
  if (!root) return { ok: false, code: "not_found" };
  if (!(await mayStop(input, root))) return { ok: false, code: "not_allowed" };
  const runIds = tree.map((run) => run.id);
  const sessions = tree
    .filter((run) => run.kind === "session" && run.state === "running")
    .map((run) => run.id);
  const stopped = sessions.length > 0 ? await runs.stop(input.siteId, sessions) : 0;
  for (const id of runIds) forgetSession(id);
  const live = input.live;
  const rooms = live?.stop
    ? await withinBudget(
        () =>
          live.stop?.(input.siteId, runIds, input.by).then(() => true) ?? Promise.resolve(false),
        false,
        STOP_BUDGET_MS,
      )
    : false;
  return { ok: true, runIds, stopped, rooms };
}

function stopRunTool(): ToolDefinition {
  return {
    name: "stop_run",
    title: "Stop a run",
    description:
      "Stop a run and every run under it (its sub-agents' runs) at once: their claims end, their later calls are refused (run_stopped) and their agents are told. For the person the run acts for, and for editors and above.",
    inputSchema: obj({ siteId: { type: "string", minLength: 1 }, runId: RUN_ID }, [
      "siteId",
      "runId",
    ]),
    outputSchema: obj(
      {
        runId: { type: "string" },
        runIds: { type: "array", items: { type: "string" } },
        stopped: { type: "integer" },
      },
      ["runId", "runIds", "stopped"],
    ),
    annotations: { ...COORDINATION, destructiveHint: false },
    scopes: ["content:read"],
    handler: async (a, ctx: ToolContext) => {
      const siteId = a.siteId as string;
      const runId = a.runId as string;
      const live = await coordRooms(ctx, siteId);
      const result = await stopRun({
        sql: ctx.store.sql,
        siteId,
        runId,
        by: coordActor(ctx),
        role: callerRole(ctx.principal),
        person: callerPerson(ctx),
        credential: ctx.principal.actor.id,
        ownership: ctx.ownership,
        live,
        now: ctx.now,
      });
      if (!result.ok)
        throw result.code === "not_found"
          ? new ToolError("not_found", `${runId} is not a run of this site`)
          : new ToolError(
              "denied",
              "only the person the run acts for, or an editor or above, may stop it",
            );
      return { runId, runIds: result.runIds, stopped: result.stopped };
    },
  };
}

/** Stop, in `tools/list` order. */
export function stopTools(): ToolDefinition[] {
  return [stopRunTool()];
}
