/**
 * Compares a site's newest snapshot with its working copy (RFC-0059, amendment A6, #943).
 *
 * **One statement, so one instant.** The newest snapshot, every ref of its tree, the site's nodes
 * and its marks are read together. A save writes its node and its mark in one batch, and a snapshot
 * lands and drops marks in one batch, so whatever happens meanwhile this statement sees all of it
 * or nothing. Read apart, a save between two of the reads would look like drift.
 *
 * **Drift** is a difference the next snapshot does not know of: no mark names the node, and its row
 * is stamped (`nodes.marked`, A7: an unstamped row is as good as a mark). Only a copy of the whole
 * working copy (`working = 1`) on a site without `*` is judged: after any other newest snapshot the
 * next one reads every node anyway.
 *
 * The database does the comparing. A Worker gets a few counts back, whatever the site's size.
 * Worker-safe.
 */
import type { NodeRef } from "@cloudhal/core-contracts";
import type { SqlDriver } from "@cloudhal/storage";

/** Against the newest tree: `added` is a node it lacks, `removed` one it still has. */
export type DriftChange = "added" | "changed" | "removed";

export interface DriftCount {
  readonly change: DriftChange;
  readonly kind: NodeRef["kind"];
  readonly count: number;
  /** One of them, for the log. */
  readonly example: string;
}

export type Comparison =
  /** Nothing to judge: no snapshot, not a working copy, or the next snapshot reads everything. */
  | { readonly state: "skipped"; readonly why: "no_snapshot" | "not_working" | "whole_site_mark" }
  | { readonly state: "same"; readonly head: string; readonly nodes: number }
  | {
      readonly state: "drift";
      readonly head: string;
      /** Refs the tree holds. */
      readonly nodes: number;
      readonly drift: readonly DriftCount[];
    }
  /** Records of the tree are gone, so nothing can be said about its refs. */
  | { readonly state: "unreadable"; readonly head: string; readonly missing: number };

const HEAD = "FROM snapshots WHERE site_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1";

/**
 * `judged` is empty when there is nothing to judge, and then no ref or node is read. `differs` asks
 * for the hashes alone; what a mark or a missing stamp explains goes after it, so `marked`, which
 * lies behind the body in the row, is read for those few only. Refs and nodes meet in a `GROUP BY`
 * and not in a join: SQLite built no index for the join, and 20,000 nodes took 15 s, half of what
 * D1 gives a query.
 */
const COMPARE = `WITH head AS MATERIALIZED (
  SELECT id, working, squashed_into, tree, CASE WHEN tree IS NULL THEN body END AS body ${HEAD}
), judged AS MATERIALIZED (
  SELECT id, tree, body FROM head WHERE working = 1 AND squashed_into IS NULL
    AND NOT EXISTS (SELECT 1 FROM site_dirty WHERE site_id = ? AND node_id = '*')
), top AS MATERIALIZED (
  SELECT json_extract(e.value, '$[1]') AS hash, json_extract(e.value, '$[4]') AS depth
  FROM judged AS j, json_each(j.tree, '$.buckets') AS e
), leaf AS MATERIALIZED (
  SELECT hash FROM top WHERE depth = 1
  UNION ALL
  SELECT json_extract(e.value, '$[1]') FROM top AS t
  CROSS JOIN snapshot_buckets AS b ON b.site_id = ? AND b.hash = t.hash
  CROSS JOIN json_each(b.body, '$.buckets') AS e WHERE t.depth = 2
), ref(id, kind, hash) AS MATERIALIZED (
  SELECT json_extract(e.value, '$[0]'), json_extract(e.value, '$[1]'), json_extract(e.value, '$[3]')
  FROM leaf AS l CROSS JOIN snapshot_buckets AS b ON b.site_id = ? AND b.hash = l.hash
  CROSS JOIN json_each(b.body, '$.refs') AS e
  UNION ALL
  SELECT json_extract(e.value, '$.id'), json_extract(e.value, '$.kind'), json_extract(e.value, '$.hash')
  FROM judged AS j, json_each(j.body, '$.nodes') AS e WHERE j.tree IS NULL
), version(id, kind, was, now) AS (
  SELECT id, kind, hash, NULL FROM ref
  UNION ALL
  SELECT n.id, n.kind, NULL, n.hash FROM judged CROSS JOIN nodes AS n ON n.site_id = ?
), differs(change, kind, id) AS MATERIALIZED (
  SELECT CASE WHEN max(was) IS NULL THEN 'added' WHEN max(now) IS NULL THEN 'removed' ELSE 'changed' END,
    max(kind), id
  FROM version GROUP BY id HAVING max(was) IS NOT max(now)
), drift AS (
  SELECT d.change, d.kind, d.id FROM differs AS d
  WHERE NOT EXISTS (SELECT 1 FROM site_dirty AS m WHERE m.site_id = ? AND m.node_id = d.id)
    AND NOT EXISTS (SELECT 1 FROM nodes AS n WHERE n.id = d.id AND n.marked IS NOT n.hash)
)
SELECT 'head' AS change, NULL AS kind, (SELECT count(*) FROM ref) AS n, h.id AS id,
  h.working AS working, EXISTS (SELECT 1 FROM judged) AS judged,
  (SELECT count(*) FROM (SELECT hash FROM top WHERE depth = 2 UNION ALL SELECT hash FROM leaf) AS r
   WHERE NOT EXISTS (SELECT 1 FROM snapshot_buckets AS b WHERE b.site_id = ? AND b.hash = r.hash)) AS missing
FROM head AS h
UNION ALL
SELECT change, kind, count(*), min(id), NULL, NULL, NULL FROM drift GROUP BY change, kind`;

/** How often the statement names the site. */
const SITE_PARAMS = 7;

type CompareRow =
  | {
      change: "head";
      kind: null;
      n: number;
      id: string;
      working: number | null;
      judged: number;
      missing: number;
    }
  | {
      change: DriftChange;
      kind: NodeRef["kind"];
      n: number;
      id: string;
      working: null;
      judged: null;
      missing: null;
    };

/** What the site's newest tree and its nodes disagree about, at one instant. One read. */
export async function compareNewestTree(sql: SqlDriver, siteId: string): Promise<Comparison> {
  const rows = await sql.all<CompareRow>(COMPARE, Array(SITE_PARAMS).fill(siteId));
  const drift: DriftCount[] = [];
  let head: Extract<CompareRow, { change: "head" }> | undefined;
  for (const r of rows)
    if (r.change === "head") head = r;
    else drift.push({ change: r.change, kind: r.kind, count: r.n, example: r.id });
  if (!head) return { state: "skipped", why: "no_snapshot" };
  if (head.working !== 1) return { state: "skipped", why: "not_working" };
  if (head.judged !== 1) return { state: "skipped", why: "whole_site_mark" };
  if (head.missing > 0) return { state: "unreadable", head: head.id, missing: head.missing };
  const order = (d: DriftCount) => `${d.change} ${d.kind}`;
  drift.sort((a, b) => (order(a) < order(b) ? -1 : 1));
  return drift.length > 0
    ? { state: "drift", head: head.id, nodes: head.n, drift }
    : { state: "same", head: head.id, nodes: head.n };
}
