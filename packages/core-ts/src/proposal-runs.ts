/**
 * RFC-0058 phase E7: the open proposals of a run (body proposals and page proposals), its child
 * runs' included when the caller names them (the API reads them from `schedule_runs`). Only open
 * proposals: every read matches the partial indexes `body_proposals_run` and `page_proposals_run`
 * (`(site_id, run_id, node_id) WHERE run_id IS NOT NULL AND status = 'open'`, migrations 0039 and
 * 0040), so `run_id IS NOT NULL` and `status = 'open'` are written as literals, never bound,
 * and the read names its index (`INDEXED BY`): without statistics SQLite would rather walk the
 * site's open proposals by date (`*_open`) to skip the sort. The ids go `RUN_IDS_PER_READ` to a read (D1 binds at most 100 parameters); the reads' rows are
 * merged newest first, as `list` orders them.
 *
 * Phase E10's `openRunRows` reads every run's open proposals on a site the same way, bounded by a
 * row count instead of run ids, for Studio's "Runs to review".
 */
import type { Actor } from "@cloudhal/core-contracts";
import type { SqlDriver } from "@cloudhal/storage";
import { ProposalError } from "./proposals.ts";

/** `list`'s filters (bodies' and pages'). `runId` lists open proposals only. */
export interface ProposalListQuery<S extends string> {
  nodeId?: string | undefined;
  status?: S | "all" | undefined;
  /** A run, or a run and its child runs (at most `MAX_RUN_IDS`). */
  runId?: string | readonly string[] | undefined;
  limit?: number | undefined;
}

/** Run ids one read names. */
export const RUN_IDS_PER_READ = 50;
/** Run ids one listing names at most (a root and its child runs, as the API bounds them). */
export const MAX_RUN_IDS = 200;

/** The run ids a `runId` filter names, checked: at least one, at most `MAX_RUN_IDS`. */
export function runIdsOf(runId: string | readonly string[], status: string | undefined): string[] {
  if ((status ?? "open") !== "open")
    throw new ProposalError("invalid", "a run's proposals are listed while open only");
  const ids = [...new Set(typeof runId === "string" ? [runId] : runId)];
  if (ids.length === 0 || ids.length > MAX_RUN_IDS || ids.some((id) => !id))
    throw new ProposalError("invalid", `name 1 to ${MAX_RUN_IDS} runs`);
  return ids;
}

/** The open rows of `table` the runs `runIds` filed (on `nodeId` only, if given), newest first. */
export async function openRowsOfRuns<R extends Record<string, unknown>>(
  sql: SqlDriver,
  input: {
    table: "body_proposals" | "page_proposals";
    siteId: string;
    runIds: readonly string[];
    nodeId?: string | undefined;
    limit: number;
  },
): Promise<R[]> {
  const rows: R[] = [];
  for (let at = 0; at < input.runIds.length; at += RUN_IDS_PER_READ) {
    const ids = input.runIds.slice(at, at + RUN_IDS_PER_READ);
    rows.push(
      ...(await sql.all<R>(openOfRunsSql(input.table, ids.length, input.nodeId !== undefined), [
        input.siteId,
        ...ids,
        ...(input.nodeId !== undefined ? [input.nodeId] : []),
        input.limit,
      ])),
    );
  }
  return rows.sort(newestFirst).slice(0, input.limit);
}

/** The read of `openRowsOfRuns` for `runs` ids (exported for the suites' query-plan check). */
export function openOfRunsSql(
  table: "body_proposals" | "page_proposals",
  runs: number,
  onNode: boolean,
): string {
  const marks = Array.from({ length: runs }, () => "?").join(", ");
  return `SELECT * FROM ${table} INDEXED BY ${table}_run WHERE site_id = ? AND run_id IN (${marks})
    AND run_id IS NOT NULL AND status = 'open'${onNode ? " AND node_id = ?" : ""}
    ORDER BY created_at DESC, id DESC LIMIT ?`;
}

/** `ORDER BY created_at DESC, id DESC`. */
function newestFirst(a: Record<string, unknown>, b: Record<string, unknown>): number {
  const [x, y] = [String(a.created_at), String(b.created_at)];
  if (x !== y) return x < y ? 1 : -1;
  return String(a.id) < String(b.id) ? 1 : String(a.id) > String(b.id) ? -1 : 0;
}

/** Open run-filed rows a listing of runs (`openRunRows`) reads at most, per table. */
export const OPEN_RUN_ROWS_MAX = 1000;

/** One open proposal a run filed, as `openRunRows` reads it. */
export interface OpenRunRow {
  runId: string;
  nodeId: string;
  createdAt: string;
  /** The agent that filed it. */
  actor: Actor;
  /** `body` (an article body or a page's rich-text section) or `page`. */
  kind: "body" | "page";
}

/**
 * RFC-0058 E10's "Runs to review": the open proposals runs filed on `siteId`, body and page, read
 * on the partial run indexes (no sort, so the read stops after `max` rows of each table);
 * `truncated` says a table had more. Every open run-filed proposal counts, branch or single write.
 */
export async function openRunRows(
  sql: SqlDriver,
  siteId: string,
  max: number = OPEN_RUN_ROWS_MAX,
): Promise<{ rows: OpenRunRow[]; truncated: boolean }> {
  const rows: OpenRunRow[] = [];
  let truncated = false;
  for (const [table, kind] of [
    ["body_proposals", "body"],
    ["page_proposals", "page"],
  ] as const) {
    const read = await sql.all<{
      run_id: string;
      node_id: string;
      created_at: string;
      actor: string;
    }>(openRunRowsSql(table), [siteId, max + 1]);
    if (read.length > max) truncated = true;
    for (const r of read.slice(0, max))
      rows.push({
        runId: r.run_id,
        nodeId: r.node_id,
        createdAt: r.created_at,
        actor: JSON.parse(r.actor) as Actor,
        kind,
      });
  }
  return { rows, truncated };
}

/** The read of `openRunRows` (exported for the suites' query-plan check). */
export function openRunRowsSql(table: "body_proposals" | "page_proposals"): string {
  return `SELECT run_id, node_id, created_at, actor FROM ${table} INDEXED BY ${table}_run
    WHERE site_id = ? AND run_id IS NOT NULL AND status = 'open' LIMIT ?`;
}
