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
      /** Nodes at a version the tree lacks, marked ones too: a snapshot stores their bodies. */
      readonly fresh: number;
      readonly drift: readonly DriftCount[];
    }
  /** Records of the tree are gone, so nothing can be said about its refs. */
  | { readonly state: "unreadable"; readonly head: string; readonly missing: number };

const HEAD = "FROM snapshots WHERE site_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1";

/** A ref beside the node it names. `+site_id`: found by its key, not among all of the site. */
const NODE_OF_REF = "LEFT JOIN nodes AS n ON n.id = r.id AND +n.site_id = ?";

/**
 * `judged` is empty when there is nothing to judge, and then no ref or node is read. `list` holds
 * the records' lists of refs (or the one in the row of a snapshot from before trees), `ref` takes
 * them apart.
 *
 * `seen` and `here` decide with one pass over the refs, each with its node, and a count of the
 * nodes: three rows read a node. Only when they leave something open (a difference that no mark and
 * no missing stamp explains, or nodes the tree lacks) are the refs read again, to say which.
 * `marked` lies behind the body in the row, so it is read for nodes that differ and no others. The
 * joins go from the refs to the nodes: the other way round SQLite has no index, and 20,000 nodes
 * took 15 s, half of what D1 gives a query.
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
), list(body, at, id, kind, hash) AS MATERIALIZED (
  SELECT b.body, '$.refs', '$[0]', '$[1]', '$[3]'
  FROM leaf AS l CROSS JOIN snapshot_buckets AS b ON b.site_id = ? AND b.hash = l.hash
  UNION ALL
  SELECT body, '$.nodes', '$.id', '$.kind', '$.hash' FROM judged WHERE tree IS NULL
), ref(id, kind, hash) AS NOT MATERIALIZED (
  SELECT json_extract(e.value, l.id), json_extract(e.value, l.kind), json_extract(e.value, l.hash)
  FROM list AS l CROSS JOIN json_each(l.body, l.at) AS e
), seen AS MATERIALIZED (
  SELECT count(*) AS refs, count(n.id) AS nodes, count(CASE WHEN n.hash <> r.hash THEN 1 END) AS changed,
    count(CASE WHEN n.hash IS r.hash THEN NULL
      WHEN EXISTS (SELECT 1 FROM site_dirty AS m WHERE m.site_id = ? AND m.node_id = r.id) THEN NULL
      WHEN n.marked IS NOT n.hash THEN NULL ELSE 1 END) AS odd
  FROM ref AS r ${NODE_OF_REF}
), here AS MATERIALIZED (
  SELECT count(*) AS nodes FROM judged CROSS JOIN nodes AS n ON n.site_id = ?
), added(id) AS MATERIALIZED (
  SELECT n.id FROM seen CROSS JOIN here CROSS JOIN nodes AS n ON n.site_id = ?
  WHERE here.nodes > seen.nodes
  EXCEPT
  SELECT r.id FROM seen CROSS JOIN here CROSS JOIN ref AS r WHERE here.nodes > seen.nodes
), differs(change, kind, id) AS (
  SELECT CASE WHEN n.id IS NULL THEN 'removed' ELSE 'changed' END, r.kind, r.id
  FROM seen CROSS JOIN ref AS r ${NODE_OF_REF} WHERE seen.odd > 0 AND n.hash IS NOT r.hash
  UNION ALL
  SELECT 'added', n.kind, n.id FROM added AS a CROSS JOIN nodes AS n ON n.id = a.id
), drift AS (
  SELECT d.change, d.kind, d.id FROM differs AS d
  WHERE NOT EXISTS (SELECT 1 FROM site_dirty AS m WHERE m.site_id = ? AND m.node_id = d.id)
    AND NOT EXISTS (SELECT 1 FROM nodes AS n WHERE n.id = d.id AND n.marked IS NOT n.hash)
)
SELECT 'head' AS change, NULL AS kind, seen.refs AS n, h.id AS id, h.working AS working,
  EXISTS (SELECT 1 FROM judged) AS judged, seen.changed + here.nodes - seen.nodes AS fresh,
  (SELECT count(*) FROM (SELECT hash FROM top WHERE depth = 2 UNION ALL SELECT hash FROM leaf) AS r
   WHERE NOT EXISTS (SELECT 1 FROM snapshot_buckets AS b WHERE b.site_id = ? AND b.hash = r.hash)) AS missing
FROM head AS h, seen, here
UNION ALL
SELECT change, kind, count(*), min(id), NULL, NULL, NULL, NULL FROM drift GROUP BY change, kind`;

/** How often the statement names the site. */
const SITE_PARAMS = COMPARE.split("?").length - 1;

type CompareRow =
  | {
      change: "head";
      kind: null;
      n: number;
      id: string;
      working: number | null;
      judged: number;
      fresh: number;
      missing: number;
    }
  | {
      change: DriftChange;
      kind: NodeRef["kind"];
      n: number;
      id: string;
      working: null;
      judged: null;
      fresh: null;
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
  if (head.judged !== 1)
    return { state: "skipped", why: head.working === 1 ? "whole_site_mark" : "not_working" };
  if (head.missing > 0) return { state: "unreadable", head: head.id, missing: head.missing };
  const order = (d: DriftCount) => `${d.change} ${d.kind}`;
  drift.sort((a, b) => (order(a) < order(b) ? -1 : 1));
  return drift.length > 0
    ? { state: "drift", head: head.id, nodes: head.n, fresh: head.fresh, drift }
    : { state: "same", head: head.id, nodes: head.n };
}
