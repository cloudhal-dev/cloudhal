/**
 * `exportSite`'s snapshots in `cloudhal.site-bundle@2` (RFC-0059 §5.3, #690).
 *
 * - `@1` (`bundleV1Row`): every row as its v1 body; a header-only row (#685) gets `nodes` back from
 *   its stored tree.
 * - A row with a stored tree travels as its Snapshot v2 header (canonical JSON, no `nodes`) with
 *   its tree columns; the records it reaches go into `buckets` once, however many rows share them.
 *   They are read from `snapshot_buckets` 90 to a query for all rows at once, not per row.
 * - A row without a tree (not backfilled yet) gets one here with `snapshotV1ToV2`, oldest first,
 *   each on the previous row's tree so buckets are shared. A body's size is the UTF-8 length of
 *   its text in the bundle, else the base tree's, else the stored body's (`head`).
 * - A row that cannot have one (`root = 'invalid'`, a size nowhere to be found, a record missing
 *   from the store) travels as its v1 body with `nodes` and null tree columns; the importer builds
 *   its tree. Worker-safe.
 */
import type { NodeRef, SnapshotV1 } from "@cloudhal/core-contracts";
import type { SqlDriver } from "@cloudhal/storage";
import { canonicalJson } from "./hash.ts";
import { snapshotV1ToV2 } from "./snapshot-migrate.ts";
import {
  type LoadedTree,
  type Manifest,
  TREE_FORMAT,
  toNodeRef,
  treeRefs,
  utf8Bytes,
} from "./snapshot-tree.ts";
import { bytesByHash } from "./snapshot-tree-write.ts";
import type { SnapshotRow, SnapshotTreeRow } from "./sync-bundle.ts";
import {
  inlineNodes,
  manifestOf,
  manifestRecordHashes,
  type ParsedRecords,
  type RecordSource,
  treeFromRecords,
  treeRecordHashes,
} from "./sync-bundle-trees.ts";

/** What the backfill marks a row it could not build (`snapshot-backfill.ts`). */
const INVALID_ROOT = "invalid";
/** Records per `IN` read, inside D1's bound-parameter cap (as `snapshot-tree-sql.ts`). */
const RECORDS_PER_READ = 90;

/**
 * The site's snapshot rows with their tree columns, oldest first (the bundle's order). A snapshot
 * the squash folded (RFC-0059 §4.4) stays behind: neither format can carry a snapshot without
 * nodes, and an importer of any version would refuse it. Its children then name the nearest
 * ancestor that travels, so the copy's chain has no hole.
 */
export async function readSnapshotRows(sql: SqlDriver, siteId: string): Promise<SnapshotTreeRow[]> {
  const rows = await sql.all<SnapshotTreeRow>(
    // Named columns: migration 0042's generated columns are derived from body, not bundle data.
    "SELECT id, site_id, parent_id, site_rev, body, created_at, root, tree, node_count, body_bytes FROM snapshots WHERE site_id = ? AND squashed_into IS NULL ORDER BY created_at, id",
    [siteId],
  );
  const folded = await sql.all<{ id: string; parent_id: string | null }>(
    "SELECT id, parent_id FROM snapshots WHERE site_id = ? AND squashed_into IS NOT NULL",
    [siteId],
  );
  if (folded.length === 0) return rows;
  const parents = new Map(folded.map((r) => [r.id, r.parent_id]));
  return rows.map((row) => {
    let parent = row.parent_id;
    if (parent === null || !parents.has(parent)) return row;
    const seen = new Set<string>();
    while (parent !== null && parents.has(parent) && !seen.has(parent)) {
      seen.add(parent);
      parent = parents.get(parent) ?? null;
    }
    return withParent(row, parent);
  });
}

/** `row` naming another parent, in its column and in its body: its own was folded. */
export function withParent(row: SnapshotTreeRow, parent: string | null): SnapshotTreeRow {
  const { parentId: _, ...header } = JSON.parse(row.body) as Record<string, unknown>;
  const body = canonicalJson(parent === null ? header : { ...header, parentId: parent });
  return { ...row, parent_id: parent, body };
}

/**
 * The stored trees of a site's rows. Each distinct record is held and parsed once; a row's tree or
 * refs are put together when asked for and not kept, so memory follows the records and not the
 * snapshots times their nodes (RFC-0063: 1,000 snapshots of 10,000 nodes were 10 million refs).
 */
export interface StoredTrees {
  /** The row's stored tree; undefined when it has none that can be read whole. */
  treeOf(row: SnapshotTreeRow): LoadedTree | undefined;
  /** The row's node refs: from its tree, or its inline `nodes`; throws when it has neither. */
  refsOf(row: SnapshotTreeRow): NodeRef[];
  /** Record texts read from `snapshot_buckets`, by hash. */
  readonly records: ReadonlyMap<string, string>;
}

async function readRecords(
  sql: SqlDriver,
  siteId: string,
  hashes: Iterable<string>,
  into: Map<string, string>,
): Promise<void> {
  const wanted = [...new Set(hashes)].filter((h) => !into.has(h));
  for (let i = 0; i < wanted.length; i += RECORDS_PER_READ) {
    const chunk = wanted.slice(i, i + RECORDS_PER_READ);
    const rows = await sql.all<{ hash: string; body: string }>(
      `SELECT hash, body FROM snapshot_buckets WHERE site_id = ? AND hash IN (${chunk.map(() => "?").join(", ")})`,
      [siteId, ...chunk],
    );
    for (const r of rows) into.set(r.hash, r.body);
  }
}

/** A row's stored manifest; undefined for a row without one (or one that does not read). */
export function storedManifest(row: SnapshotTreeRow): Manifest | undefined {
  if (row.tree === null || row.root === null || row.root === INVALID_ROOT) return undefined;
  try {
    return manifestOf(row.tree);
  } catch {
    return undefined;
  }
}

/** Reads the rows' stored trees: top-level records, then the leaves of split buckets. */
export async function storedTrees(
  sql: SqlDriver,
  siteId: string,
  rows: readonly SnapshotTreeRow[],
): Promise<StoredTrees> {
  const manifests = rows.flatMap((row) => storedManifest(row) ?? []);
  const records = new Map<string, string>();
  const source: RecordSource = (h) => records.get(h);
  const read = (from?: RecordSource) =>
    readRecords(
      sql,
      siteId,
      manifests.flatMap((m) => manifestRecordHashes(m, from)),
      records,
    );
  await read();
  await read(source);
  return treesOver(rows, records);
}

/** The trees of `rows` over records already at hand. */
export function treesOver(
  rows: readonly SnapshotTreeRow[],
  records: ReadonlyMap<string, string>,
): StoredTrees {
  const source: RecordSource = (h) => records.get(h);
  const manifests = new Map<string, Manifest>();
  for (const row of rows) {
    const m = storedManifest(row);
    if (m) manifests.set(row.id, m);
  }
  const parsed: ParsedRecords = new Map();
  const treeOf = (row: SnapshotTreeRow) => {
    const m = manifests.get(row.id);
    try {
      return m && treeFromRecords(m, source, parsed);
    } catch {
      return undefined; // a record missing from the store: the row travels as v1
    }
  };
  const refsOf = (row: SnapshotTreeRow) => {
    const tree = treeOf(row);
    return tree ? treeRefs(tree).map(toNodeRef) : inlineNodes(row);
  };
  return { treeOf, refsOf, records };
}

/**
 * For each of `rows`, in the order given, the refs of its buckets that no row before it had (a row
 * without a tree: all of its refs), in `refsOf`'s order. Rows share most of their buckets, so all
 * of a history's refs are read in time near its distinct records.
 */
export function* freshRefs(
  rows: Iterable<SnapshotTreeRow>,
  stored: StoredTrees,
): Generator<NodeRef[]> {
  const seen = new Set<string>();
  for (const row of rows) {
    const tree = stored.treeOf(row);
    if (!tree) {
      yield inlineNodes(row);
      continue;
    }
    const fresh = [...tree.leaves].filter(([key]) => {
      const hash = tree.leafHashes.get(key) as string;
      if (seen.has(hash)) return false;
      seen.add(hash);
      return true;
    });
    yield treeRefs({ ...tree, leaves: new Map(fresh) }).map(toNodeRef);
  }
}

/** The Snapshot v2 header of a row with a stored tree, as canonical JSON. */
function headerOf(row: SnapshotTreeRow, manifest: Manifest, root: string): SnapshotTreeRow {
  const body = JSON.parse(row.body) as Record<string, unknown>;
  const count = manifest.buckets.reduce((n, e) => n + e[2], 0);
  const bytes = manifest.buckets.reduce((n, e) => n + e[3], 0);
  const { nodes: _, ...rest } = body;
  const header =
    rest.schemaVersion === 2
      ? rest
      : { ...rest, schemaVersion: 2, refs: { format: TREE_FORMAT, root, count, bytes } };
  return { ...row, body: canonicalJson(header), root, node_count: count, body_bytes: bytes };
}

/**
 * A stored row as an `@2` row, from the row alone (an export in pages, RFC-0063 §2): its header
 * with its tree, or, without a tree, its v1 body. Unlike `treeSnapshotRows` it builds no tree and
 * does not look whether the tree's records are there.
 */
export function pageRow(row: SnapshotTreeRow): SnapshotTreeRow {
  const manifest = storedManifest(row);
  return manifest && row.root !== null ? headerOf(row, manifest, row.root) : v1Row(row);
}

/**
 * A stored row as `@1` carries it: its v1 body, with `nodes` rebuilt from its tree when the row
 * stores the header only (#685), and no tree columns.
 */
export function bundleV1Row(row: SnapshotTreeRow, stored: StoredTrees): SnapshotRow {
  const { root: _r, tree: _t, node_count: _c, body_bytes: _b, ...v1 } = row;
  const body = JSON.parse(row.body) as Record<string, unknown>;
  if (Array.isArray(body.nodes)) return v1;
  return { ...v1, body: canonicalJson({ ...body, nodes: stored.refsOf(row) }) };
}

const v1Row = (row: SnapshotTreeRow): SnapshotTreeRow => ({
  ...row,
  root: null,
  tree: null,
  node_count: null,
  body_bytes: null,
});

export interface TreeRowsInput {
  readonly rows: readonly SnapshotTreeRow[];
  readonly stored: StoredTrees;
  /** The bundle's node bodies by hash. */
  readonly blobs: Readonly<Record<string, string>>;
  /** A stored body's size; undefined when the store has none. */
  readonly size: (hash: string) => Promise<number | undefined>;
}

/** Sizes for a v1 row's refs; undefined when one is nowhere to be found. */
async function sizesFor(
  nodes: readonly NodeRef[],
  input: TreeRowsInput,
  parent: LoadedTree | undefined,
): Promise<Map<string, number> | undefined> {
  const sizes = bytesByHash(parent);
  for (const n of nodes) {
    if (sizes.has(n.hash)) continue;
    const text = Object.hasOwn(input.blobs, n.hash) ? input.blobs[n.hash] : undefined;
    const size = text !== undefined ? utf8Bytes(text) : await input.size(n.hash);
    if (size === undefined) return undefined;
    sizes.set(n.hash, size);
  }
  return sizes;
}

/** A tree for a row without one, on `parent`; undefined when it cannot have one. */
async function buildRow(
  row: SnapshotTreeRow,
  input: TreeRowsInput,
  parent: LoadedTree | undefined,
) {
  if (row.root === INVALID_ROOT) return undefined;
  try {
    const v1 = JSON.parse(row.body) as SnapshotV1;
    if (v1.schemaVersion !== 1 || !Array.isArray(v1.nodes)) return undefined;
    const sizes = await sizesFor(v1.nodes, input, parent);
    return sizes ? await snapshotV1ToV2(v1, sizes, parent) : undefined;
  } catch {
    return undefined;
  }
}

/** The `@2` rows and the records their trees reach, by hash in code-unit order. */
export async function treeSnapshotRows(
  input: TreeRowsInput,
): Promise<{ snapshots: SnapshotTreeRow[]; buckets: Record<string, string> }> {
  const built = new Map<string, string>();
  const text: RecordSource = (h) => built.get(h) ?? input.stored.records.get(h);
  const reached = new Map<string, string>();
  const take = (tree: LoadedTree) => {
    for (const hash of treeRecordHashes(tree)) {
      const t = text(hash);
      if (t === undefined) throw new Error(`snapshot tree record ${hash} is missing`);
      reached.set(hash, t);
    }
  };
  const snapshots: SnapshotTreeRow[] = [];
  let parent: LoadedTree | undefined;
  for (const row of input.rows) {
    const stored = input.stored.treeOf(row);
    if (stored && row.root !== null) {
      take(stored);
      snapshots.push(headerOf(row, stored.manifest, row.root));
      parent = stored;
      continue;
    }
    const fresh = await buildRow(row, input, parent);
    if (!fresh) {
      snapshots.push(v1Row(row));
      continue;
    }
    for (const w of fresh.tree.writes) built.set(w.hash, w.body);
    take(fresh.tree.loaded);
    snapshots.push({
      ...row,
      body: canonicalJson(fresh.snapshot),
      root: fresh.tree.root,
      tree: fresh.tree.tree,
      node_count: fresh.tree.nodeCount,
      body_bytes: fresh.tree.bodyBytes,
    });
    parent = fresh.tree.loaded;
  }
  const buckets: Record<string, string> = {};
  for (const hash of [...reached.keys()].sort()) buckets[hash] = reached.get(hash) as string;
  return { snapshots, buckets };
}
