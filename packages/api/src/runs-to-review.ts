/**
 * RFC-0058 E10's "Runs to review" (Studio's Approvals card and the sidebar count): the runs whose
 * open proposals wait for a person, body or page, each child run grouped under the run whose
 * review covers it (decision 4 on #538: a root run's review includes its child runs).
 *
 * Bounded at every step: `openRunRows` reads at most `OPEN_RUN_ROWS_MAX` open run-filed rows of
 * each table on the partial run indexes; of the runs found, the `RUNS_MAX` with the newest
 * proposals are kept; `SqlSessionRuns.roots` walks each up by primary key, 4 levels at most
 * (`RUN_REVIEW_BOUNDS.depth`, as `descendants` reads down). Past a bound `truncated` says so. A run
 * `schedule_runs` does not know (an older run) is its own root.
 */
import type { Actor } from "@cloudhal/core-contracts";
import { type OpenRunRow, openRunRows } from "@cloudhal/core-ts";
import { type RunRoot, SqlSessionRuns } from "@cloudhal/schedules/sql";
import type { SqlDriver } from "@cloudhal/storage";

/** Runs with open proposals one listing groups at most (the newest kept). */
export const RUNS_MAX = 200;

/** A run to review: the root run and the child runs grouped under it. */
export interface RunToReview {
  /** The run whose review covers the group (`/sites/:siteId/runs/:runId/review`). */
  runId: string;
  /** As `schedule_runs` has the root run, when it knows it. */
  kind?: string;
  label?: string;
  state?: RunRoot["state"];
  startedAt?: string;
  endedAt?: string;
  /** The agent that filed the newest open proposal of the group. */
  agent: Actor;
  /** Agents that filed the group's open proposals. */
  agents: number;
  /** Runs of the group that filed open proposals (the root among them when it did). */
  runs: number;
  /** Open proposals, body and page. */
  proposals: number;
  /** Articles and pages they change. */
  nodes: number;
  /** When the newest open proposal was filed. */
  newestAt: string;
}

/** The runs to review, newest first, and whether a bound left some out. */
export interface RunsToReviewList {
  items: RunToReview[];
  truncated: boolean;
}

interface Tally {
  runIds: Set<string>;
  proposals: number;
  nodes: Set<string>;
  agents: Set<string>;
  newest: OpenRunRow;
}

function add(into: Map<string, Tally>, key: string, row: OpenRunRow): void {
  const t = into.get(key) ?? {
    runIds: new Set<string>(),
    proposals: 0,
    nodes: new Set<string>(),
    agents: new Set<string>(),
    newest: row,
  };
  t.runIds.add(row.runId);
  t.proposals += 1;
  t.nodes.add(row.nodeId);
  t.agents.add(row.actor.id);
  if (newer(row, t.newest)) t.newest = row;
  into.set(key, t);
}

const newer = (a: { createdAt: string; runId: string }, b: { createdAt: string; runId: string }) =>
  a.createdAt > b.createdAt || (a.createdAt === b.createdAt && a.runId > b.runId);

/** Newest first, then by run id (descending), the order the cursor pages in. */
export const byNewest = (a: RunToReview, b: RunToReview): number =>
  a.newestAt !== b.newestAt
    ? a.newestAt < b.newestAt
      ? 1
      : -1
    : a.runId < b.runId
      ? 1
      : a.runId > b.runId
        ? -1
        : 0;

function itemOf(rootId: string, t: Tally, root: RunRoot | undefined): RunToReview {
  return {
    runId: rootId,
    ...(root
      ? {
          kind: root.kind,
          ...(root.label ? { label: root.label } : {}),
          state: root.state,
          ...(root.startedAt ? { startedAt: root.startedAt } : {}),
          ...(root.endedAt ? { endedAt: root.endedAt } : {}),
        }
      : {}),
    agent: t.newest.actor,
    agents: t.agents.size,
    runs: t.runIds.size,
    proposals: t.proposals,
    nodes: t.nodes.size,
    newestAt: t.newest.createdAt,
  };
}

/** Every run to review on `siteId`, grouped under its root, newest first. */
export async function runsToReview(sql: SqlDriver, siteId: string): Promise<RunsToReviewList> {
  const read = await openRunRows(sql, siteId);
  const perRun = new Map<string, Tally>();
  for (const row of read.rows) add(perRun, row.runId, row);
  const ranked = [...perRun.entries()].sort(([, a], [, b]) => (newer(a.newest, b.newest) ? -1 : 1));
  const kept = ranked.slice(0, RUNS_MAX);
  const roots = await new SqlSessionRuns(sql).roots(
    siteId,
    kept.map(([id]) => id),
  );
  const keptIds = new Set(kept.map(([id]) => id));
  const groups = new Map<string, Tally>();
  for (const row of read.rows) {
    if (!keptIds.has(row.runId)) continue;
    add(groups, roots.get(row.runId)?.id ?? row.runId, row);
  }
  const rootRun = new Map([...roots.values()].map((r) => [r.id, r]));
  const items = [...groups].map(([id, t]) => itemOf(id, t, rootRun.get(id))).sort(byNewest);
  return { items, truncated: read.truncated || ranked.length > kept.length };
}
