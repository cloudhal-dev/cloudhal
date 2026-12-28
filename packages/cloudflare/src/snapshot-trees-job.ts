/**
 * RFC-0059 §6 (phase 1b-2, #684): the admin Worker's `snapshots.trees` system job. Self-host runs it
 * too, on workerd's cron. Every five minutes, offset from `lists.backfill` and `refs.rebuild`, it
 * gives snapshots written before trees their tree (`backfillSnapshotTrees`, newest first per site),
 * and strips inline `nodes` from rows that have one (#685). Once no row is left, a run costs one read.
 *
 * The budget holds to the tick's meter:
 * - `cost` is the run's statement budget, which the backfill enforces on every statement.
 * - `heads` bounds its blob `head` calls. R2 and D1 calls count against Workers' 1,000 subrequests
 *   to internal services per invocation (50 is the limit for `fetch()` and the Cache API only), and
 *   a batch is one of them; the job's statement budget is its share of the tick's (`cost`).
 */
import { backfillSnapshotTrees } from "@cloudhal/core-ts";
import type { SystemJobDefinition } from "@cloudhal/schedules";
import type { BlobStore, SqlDriver } from "@cloudhal/storage";

const EVERY_MS = 5 * 60_000;
/** A minute past the five-minute mark: clear of `lists.backfill` (0:00) and `refs.rebuild` (2:30). */
const OFFSET_MS = 60_000;

/** The next five-minute mark plus 1:00 strictly after `after` (UTC). */
export const everyFiveMinutesAtOne = (after: Date): Date =>
  new Date((Math.floor((after.getTime() - OFFSET_MS) / EVERY_MS) + 1) * EVERY_MS + OFFSET_MS);

export function snapshotTreesJob(
  sql: SqlDriver,
  blobs: () => BlobStore,
  o: { paid: boolean; log: (line: string) => void },
): SystemJobDefinition {
  // A row is about four statements when its base knows every hash; a site's first one up to 14.
  const budget = o.paid
    ? { rows: 200, ms: 20_000, statements: 150, heads: 400 }
    : { rows: 10, ms: 5_000, statements: 20, heads: 20 };
  return {
    name: "snapshots.trees",
    cost: budget.statements,
    next: everyFiveMinutesAtOne,
    async run() {
      const r = await backfillSnapshotTrees(sql, blobs(), { budget });
      const rows = r.sites.reduce((n, s) => n + s.rows, 0);
      if (r.sites.length > 0 || r.invalid > 0)
        o.log(
          `snapshot trees: ${rows} row(s) given a tree, ${r.sites.filter((s) => s.done).length} site(s) done${r.stripped ? `, ${r.stripped} stripped to the header` : ""}${r.invalid ? `, ${r.invalid} without a node list` : ""}${r.exhausted ? " (more next run)" : ""}`,
        );
    },
  };
}
