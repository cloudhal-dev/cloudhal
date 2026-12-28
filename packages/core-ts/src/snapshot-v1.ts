/**
 * Snapshot v1 read back from stored rows (RFC-0059 1b-3, #685).
 *
 * A row with a tree stores only the header (everything but `nodes`, `snapshotBody`): its `nodes`
 * are rebuilt from the tree, in id order as rows have always listed them. A row without a tree (not
 * backfilled yet, or marked invalid) is read as it was written.
 *
 * Reads stay few, because callers run inside a tick's statement budget (the built-in automations'
 * live index, a publish's search plan): the records the rows reach are read once, however many rows
 * share them, up to 256 to a statement (one bound JSON list, not one parameter each), so a whole
 * tree's top level is one read, and the leaves of split buckets one more. Worker-safe.
 */
import type { NodeRef, SnapshotV1 } from "@cloudhal/core-contracts";
import type { SqlDriver, SqlValue } from "@cloudhal/storage";
import { SnapshotSquashedError } from "./errors.ts";
import { type LoadedTree, type Manifest, toNodeRef, treeRefs } from "./snapshot-tree.ts";
import type { SnapshotTreeRow } from "./sync-bundle.ts";
import {
  manifestOf,
  manifestRecordHashes,
  type RecordSource,
  treeFromRecords,
} from "./sync-bundle-trees.ts";

const COLUMNS =
  "id, site_id, parent_id, site_rev, body, created_at, root, tree, node_count, body_bytes";

/** Records per read: a full top level (at most 256 buckets) is one statement. */
const RECORDS_PER_READ = 256;

/** Snapshot rows with their tree columns: `SELECT … FROM snapshots ${rest}`. */
export function snapshotTreeRows(
  sql: SqlDriver,
  rest: string,
  params: readonly SqlValue[],
): Promise<SnapshotTreeRow[]> {
  return sql.all<SnapshotTreeRow>(`SELECT ${COLUMNS} FROM snapshots ${rest}`, params);
}

async function readTexts(
  sql: SqlDriver,
  siteId: string,
  hashes: Iterable<string>,
  into: Map<string, string>,
): Promise<void> {
  const wanted = [...new Set(hashes)].filter((h) => !into.has(h));
  for (let i = 0; i < wanted.length; i += RECORDS_PER_READ) {
    const rows = await sql.all<{ hash: string; body: string }>(
      "SELECT hash, body FROM snapshot_buckets WHERE site_id = ? AND hash IN (SELECT value FROM json_each(?))",
      [siteId, JSON.stringify(wanted.slice(i, i + RECORDS_PER_READ))],
    );
    for (const r of rows) into.set(r.hash, r.body);
  }
}

/** The trees of `manifests` (one site's): top-level records first, then split buckets' leaves. */
async function treesOf(
  sql: SqlDriver,
  siteId: string,
  manifests: readonly Manifest[],
): Promise<LoadedTree[]> {
  const texts = new Map<string, string>();
  const source: RecordSource = (h) => texts.get(h);
  await readTexts(
    sql,
    siteId,
    manifests.flatMap((m) => manifestRecordHashes(m)),
    texts,
  );
  await readTexts(
    sql,
    siteId,
    manifests.flatMap((m) => manifestRecordHashes(m, source)),
    texts,
  );
  return manifests.map((m) => treeFromRecords(m, source));
}

const refsOf = (tree: LoadedTree): NodeRef[] => treeRefs(tree).map(toNodeRef);

/**
 * `rows`, all of one site, as Snapshot v1, in their order. A row the squash folded has no nodes to
 * list (RFC-0059 §4.4): `SnapshotSquashedError`.
 */
export async function v1Snapshots(
  sql: SqlDriver,
  rows: readonly SnapshotTreeRow[],
): Promise<SnapshotV1[]> {
  const siteId = rows[0]?.site_id;
  if (siteId === undefined) return [];
  const parsed = rows.map((r) => JSON.parse(r.body) as SnapshotV1);
  for (const s of parsed) {
    const { squashedInto } = s as { squashedInto?: string };
    if (squashedInto !== undefined) throw new SnapshotSquashedError(s.id, squashedInto);
  }
  const manifests = new Map<number, Manifest>();
  for (const [i, r] of rows.entries())
    if (r.tree !== null && !Array.isArray(parsed[i]?.nodes))
      manifests.set(i, manifestOf(r.tree, `snapshot ${r.id}: tree`));
  const trees = await treesOf(sql, siteId, [...manifests.values()]);
  const rebuilt = new Map([...manifests.keys()].map((i, k) => [i, trees[k] as LoadedTree]));
  return parsed.map((s, i) => {
    const tree = rebuilt.get(i);
    if (tree) return { ...s, nodes: refsOf(tree) };
    return Array.isArray(s.nodes) ? s : { ...s, nodes: [] };
  });
}

/**
 * A stored row's refs from its tree column, else from its inline `nodes` (the JSON text of
 * `json_extract(body, '$.nodes')`, which a reader selects only for rows without a tree).
 */
export async function storedRowRefs(
  sql: SqlDriver,
  siteId: string,
  row: { readonly tree: string | null; readonly nodes: string | null },
): Promise<NodeRef[]> {
  if (row.tree === null) return row.nodes === null ? [] : (JSON.parse(row.nodes) as NodeRef[]);
  const [tree] = await treesOf(sql, siteId, [manifestOf(row.tree, "snapshot tree")]);
  return refsOf(tree as LoadedTree);
}
