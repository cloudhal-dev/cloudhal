/**
 * One fold (RFC-0059 §4.4, #677): a group of snapshots into its last one, as one atomic batch
 * under the sweep's lease (AGENTS.md rule 4: no transaction).
 *
 * 1. **The marks.** Every bucket the members' trees reach goes into `gc_objects` as `marked`: they
 *    sit below the sweep's watermark, and once the manifest is gone nothing else names them
 *    (§4.1a). Marks are candidates only: the sweep drops those a remaining tree still reaches.
 *    They are taken for every member, before the UPDATE, whether or not it is folded.
 * 2. **The fold.** `tree` goes, `squashedInto` is written into the header. The UPDATE itself checks
 *    everything that can change on a snapshot, row by row, so a publish, an approval, a release or
 *    the setting that landed after the read keeps its snapshot, and a batch run twice folds nothing
 *    the second time.
 *
 * What names a snapshot is matched by value anywhere inside the JSON columns that hold ids:
 * approvals of any status (`input`, `result`), releases of any state (`metadata`, `outcome`: a
 * release's `baseSnapshotId` need not have been live) and runs (`outcome`). An audit row names one
 * too, by design: the header stays for it.
 *
 * **What a fold reads** (#969) must not grow with the site's snapshots or the folds before it, or a
 * first squash reads rows that grow with the square of the history. So both statements find their
 * snapshots by id: `+site_id` keeps SQLite off the indexes that start with the site, which walk all
 * of its snapshots. An earlier fold and a
 * migration are looked up per snapshot in their partial indexes. That lookup may run while the
 * UPDATE writes: the rows it writes name the target alone, which is no member. The ids inside JSON
 * have no index: each fold does read every approval, release and run of the site (17 rows for one of
 * each, on D1), and judges them at the instant it writes.
 * Worker-safe.
 */
import type { SqlStatement } from "@cloudhal/storage";
import { leased } from "../gc/state.ts";
import { reachedBuckets } from "../gc/sweep-buckets.ts";
import type { SquashGroup } from "./rules.ts";

export interface FoldInput extends SquashGroup {
  readonly siteId: string;
  readonly token: string;
  /** The setting the run read: a fold under another one (or none) changes nothing. */
  readonly after: string;
  readonly now: Date;
}

/** Snapshot ids inside a table's JSON columns, for one site (params: the site id per column). */
const named = (table: string, columns: readonly string[]) =>
  columns
    .map(
      (c) =>
        `SELECT t.atom FROM ${table} x, json_tree(CASE WHEN json_valid(x.${c}) THEN x.${c} ELSE 'null' END) t WHERE x.site_id = ? AND instr(x.${c}, 'snap_') > 0 AND t.type = 'text'`,
    )
    .join(" UNION ");

const NAMED = [
  named("approvals", ["input", "result"]),
  named("releases", ["metadata", "outcome"]),
  named("schedule_runs", ["outcome"]),
];
const NAMED_PARAMS = 5;

const MEMBERS =
  "+s.site_id = ? AND s.id IN (SELECT value FROM json_each(?)) AND s.tree IS NOT NULL";
const MARK = `${reachedBuckets(MEMBERS)}
INSERT OR IGNORE INTO gc_objects (site_id, kind, key, state, bytes, marked_at)
SELECT ?, 'bucket', live.hash, 'marked',
  (SELECT length(b.body) FROM snapshot_buckets b WHERE b.site_id = ? AND b.hash = live.hash), ?
FROM live WHERE live.hash IS NOT NULL`;

const FOLD = `UPDATE snapshots SET tree = NULL, body = json_set(body, '$.squashedInto', ?)
WHERE +site_id = ? AND id IN (SELECT value FROM json_each(?)) AND id <> ?
  AND tree IS NOT NULL AND published = 0 AND reason = 'agentMutation' AND squashed_into IS NULL
  AND NOT EXISTS (SELECT 1 FROM snapshots m WHERE m.site_id = ? AND m.squashed_into = snapshots.id)
  AND NOT EXISTS (SELECT 1 FROM snapshots m WHERE m.site_id = ? AND m.migration_id = snapshots.id)
  AND id NOT IN (SELECT q.snapshot_id FROM search_state q WHERE q.site_id = ? AND q.snapshot_id IS NOT NULL)
${NAMED.map(
  (ids) => `  AND id NOT IN (${ids})
`,
).join(
  "",
)}  AND EXISTS (SELECT 1 FROM snapshots t WHERE t.id = ? AND t.site_id = ? AND t.tree IS NOT NULL)
  AND EXISTS (SELECT 1 FROM nodes n WHERE n.id = ? AND n.kind = 'site'
    AND json_extract(n.body, '$.history.squash.after') = ?
    AND json_extract(n.body, '$.publishedSnapshotId') IS NOT snapshots.id)`;

/** The batch: the marks, then the fold, whose `changes` is how many snapshots went. */
export function foldStatements(o: FoldInput): [marks: SqlStatement, fold: SqlStatement] {
  const { siteId, target, now } = o;
  const lease = leased(siteId, o.token);
  const ids = JSON.stringify(o.members);
  return [
    {
      sql: `${MARK} AND ${lease.sql}`,
      params: [siteId, ids, siteId, siteId, siteId, now.toISOString(), ...(lease.params ?? [])],
    },
    {
      sql: `${FOLD} AND ${lease.sql}`,
      params: [
        target,
        siteId,
        ids,
        target,
        siteId,
        siteId,
        siteId,
        ...Array.from({ length: NAMED_PARAMS }, () => siteId),
        target,
        siteId,
        siteId,
        o.after,
        ...(lease.params ?? []),
      ],
    },
  ];
}
