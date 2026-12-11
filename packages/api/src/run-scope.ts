/**
 * RFC-0058 phase E7: the runs a `?runId=` review covers. A root run's review includes its child
 * runs (decision 4 on #538): the run and the runs nested under it through
 * `schedule_runs.parent_run_id`, read with `SqlSessionRuns.descendants` over the graph store's
 * database, where `open_run` writes session runs and Stop reads its tree, whether or not the
 * deployment serves schedules. Bounded (`RUN_REVIEW_BOUNDS`: 4 levels under the run, 200 runs in
 * all, breadth first); past the bound the deeper or later runs are left out and `truncated` says
 * so. A run id `schedule_runs` does not know (an older run, or another site's) covers itself only.
 */
import { type RunDescendants, SqlSessionRuns } from "@cloudhal/schedules/sql";
import type { Context } from "hono";
import type { Env } from "./context.ts";
import { apiError } from "./errors.ts";
import { param } from "./params.ts";

/** A run id as the contract has it (`common.schema.json`); anchored and bounded, so linear. */
const RUN_ID = /^run_[A-Za-z0-9]{6,32}$/;

/** The runs `?runId=` names with their child runs; `undefined` without the parameter. */
export async function runScopeOf(c: Context<Env>): Promise<RunDescendants | undefined> {
  const runId = c.req.query("runId");
  if (runId === undefined) return undefined;
  if (runId.length > 36 || !RUN_ID.test(runId))
    throw apiError(400, "invalid", "runId: a run id (run_…)");
  const status = c.req.query("status");
  if (status !== undefined && status !== "open")
    throw apiError(400, "invalid", "a run's proposals are listed while open only");
  const found = await new SqlSessionRuns(c.get("store").sql).descendants(param(c, "siteId"), runId);
  return found.ids.length > 0 ? found : { ids: [runId], truncated: false };
}

/** `?offset=` and `?limit=` as small whole numbers, when given. */
export function pageOf(c: Context<Env>): { offset?: number; limit?: number } {
  const out: { offset?: number; limit?: number } = {};
  for (const key of ["offset", "limit"] as const) {
    const raw = c.req.query(key);
    if (raw === undefined) continue;
    if (!/^\d{1,6}$/.test(raw)) throw apiError(400, "invalid", `${key}: a whole number`);
    out[key] = Number(raw);
  }
  return out;
}
