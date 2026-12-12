/**
 * RFC-0059 §4.2 (phase 3a-A, #763): the admin Worker's `snapshots.blobs` system job. Self-host runs
 * it too, on workerd's cron. Every five minutes, offset from the other five-minute jobs, it records
 * the `bucket_blobs` rows of tree records written without them (`backfillBucketBlobs`). Once no
 * record is left, a run costs one read.
 *
 * The budget holds to the tick's meter:
 * - `cost` is the run's statement budget, which the backfill enforces on every statement (D1 also
 *   limits the queries of one invocation, so the job keeps its own count).
 * - `reads` bounds its blob `get` calls for asset bodies the working copy no longer holds. R2 and
 *   D1 calls count against Workers' 1,000 subrequests to internal services per invocation (50 is
 *   the limit for `fetch()` and the Cache API only); the bound keeps the tick's time predictable.
 */
import { backfillBucketBlobs } from "@cloudhal/core-ts";
import type { SystemJobDefinition } from "@cloudhal/schedules";
import type { BlobStore, SqlDriver } from "@cloudhal/storage";

const EVERY_MS = 5 * 60_000;
/**
 * Four minutes past the five-minute mark: clear of `lists.backfill` (0:00), `snapshots.trees`
 * (1:00) and `refs.rebuild` (2:30), and of the hourly jobs at :17 and :43.
 */
const OFFSET_MS = 4 * 60_000;

/** The next five-minute mark plus 4:00 strictly after `after` (UTC). */
export const everyFiveMinutesAtFour = (after: Date): Date =>
  new Date((Math.floor((after.getTime() - OFFSET_MS) / EVERY_MS) + 1) * EVERY_MS + OFFSET_MS);

export function snapshotBlobsJob(
  sql: SqlDriver,
  blobs: () => BlobStore,
  o: { paid: boolean; log: (line: string) => void },
): SystemJobDefinition {
  // A page of up to 50 records is one read and a batch of two or three statements.
  const budget = o.paid
    ? { buckets: 2000, ms: 20_000, statements: 150, reads: 400 }
    : { buckets: 100, ms: 4_000, statements: 12, reads: 20 };
  return {
    name: "snapshots.blobs",
    cost: budget.statements,
    next: everyFiveMinutesAtFour,
    async run() {
      const r = await backfillBucketBlobs(sql, blobs(), { budget });
      if (r.scanned > 0)
        o.log(
          `snapshot blobs: ${r.written} of ${r.scanned} record(s) recorded${r.missing ? `, ${r.missing} asset body(ies) missing` : ""}${r.done ? "" : " (more next run)"}`,
        );
    },
  };
}
