/**
 * The oracle of the bucket watermark (#968): whatever moves `gc_state.buckets_checked`, no tree
 * record below it is one that nothing reaches, unless the sweep has it marked. No later pass looks
 * at such a record again, so it would stay for good, with every body and file it names. And where
 * the window's own manifests were enough (#968), no `bucket` mark stands: such a run settles none.
 * Asked in the database right after the batch that moved it, below every rewrite of the statements.
 */
import type { SqlDriver, SqlStatement, SqlValue } from "@cloudhal/storage";
import { reachedBuckets } from "../../src/gc/sweep-buckets.ts";

const MOVE = "UPDATE gc_state SET buckets_checked = ?";

const PASSED = `${reachedBuckets("s.site_id = ? AND s.tree IS NOT NULL")}
SELECT b.hash, b.created_at, g.buckets_checked FROM gc_state g JOIN snapshot_buckets b ON b.site_id = g.site_id
WHERE g.site_id = ? AND b.created_at < g.buckets_checked
  AND b.hash NOT IN (SELECT hash FROM live WHERE hash IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM gc_objects o
    WHERE o.site_id = b.site_id AND o.kind = 'bucket' AND o.key = b.hash AND o.state = 'marked')`;

const MARKED =
  "SELECT key FROM gc_objects WHERE site_id = ? AND kind = 'bucket' AND state = 'marked' LIMIT 1";

/** `sql`, asked after each move; `moved` hears whether the manifests of the window were enough. */
export function watchWatermark(
  sql: SqlDriver,
  on: { passed: (what: string) => void; moved: (window: boolean) => void },
): SqlDriver {
  return {
    name: sql.name,
    get: <T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) =>
      sql.get<T>(q, p),
    all: <T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) =>
      sql.all<T>(q, p),
    run: (q: string, p?: readonly SqlValue[]) => sql.run(q, p),
    exec: (q: string) => sql.exec(q),
    close: () => sql.close(),
    batch: async (statements: readonly SqlStatement[]) => {
      const results = await sql.batch(statements);
      for (const [i, s] of statements.entries()) {
        if (!s.sql.includes(MOVE) || results[i]?.changes !== 1) continue;
        const window = s.sql.startsWith("WITH ");
        on.moved(window);
        const siteId = s.params?.[0] as string; // the window's first
        const mark = window && (await sql.get<{ key: string }>(MARKED, [siteId]));
        if (mark) on.passed(`${siteId}: the mark of record ${mark.key} still stands`);
        for (const { site_id: id } of await sql.all<{ site_id: string }>(
          "SELECT site_id FROM gc_state WHERE buckets_checked IS NOT NULL",
        ))
          for (const r of await sql.all<Record<string, string>>(PASSED, [id, id, id]))
            on.passed(`${id}: record ${r.hash} of ${r.created_at} is below ${r.buckets_checked}`);
      }
      return results;
    },
  };
}
