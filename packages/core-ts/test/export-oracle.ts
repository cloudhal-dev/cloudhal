/**
 * `exportSite` as it was before RFC-0063 phase 2 (0.19), for `sync-export.test.ts`: it held every
 * snapshot's refs as objects. The new one must answer the same bundle. Do not change it.
 */
import type { Asset, NodeRef, SnapshotV1 } from "@cloudhal/core-contracts";
import type { SqlDriver } from "@cloudhal/storage";
import { canonicalJson } from "../src/hash.ts";
import { headNodeBody, readNodeBody } from "../src/node-bodies.ts";
import { snapshotV1ToV2 } from "../src/snapshot-migrate.ts";
import {
  type LoadedTree,
  type Manifest,
  TREE_FORMAT,
  toNodeRef,
  treeRefs,
  utf8Bytes,
} from "../src/snapshot-tree.ts";
import { bytesByHash } from "../src/snapshot-tree-write.ts";
import {
  type BundleMedia,
  type ExportSiteOptions,
  isSiteBundleFormat,
  type NodeRow,
  type ProjectRow,
  SITE_BUNDLE_FORMAT,
  SITE_BUNDLE_FORMAT_V2,
  type SiteBundle,
  type SnapshotRow,
  type SnapshotTreeRow,
  type StoragePair,
} from "../src/sync.ts";
import {
  inlineNodes,
  manifestOf,
  manifestRecordHashes,
  type RecordSource,
  treeFromRecords,
  treeRecordHashes,
} from "../src/sync-bundle-trees.ts";
import { readSnapshotRows } from "../src/sync-export-trees.ts";
import { NODE_COLUMNS } from "../src/sync-nodes.ts";
import { blobMedia, siteTakedowns } from "../src/sync-restore.ts";

/** What the backfill marks a row it could not build (`snapshot-backfill.ts`). */
const INVALID_ROOT = "invalid";
/** Records per `IN` read, inside D1's bound-parameter cap (as `snapshot-tree-sql.ts`). */
const RECORDS_PER_READ = 90;

/** The stored trees of a site's rows, and every row's refs. */
interface StoredTrees {
  /** Each row's node refs, by snapshot id: from its tree, or its inline `nodes`. */
  readonly refs: Map<string, NodeRef[]>;
  /** The rows whose stored tree could be read whole, by snapshot id. */
  readonly trees: Map<string, LoadedTree>;
  /** Record texts read from `snapshot_buckets`, by hash. */
  readonly records: Map<string, string>;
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
function storedManifest(row: SnapshotTreeRow): Manifest | undefined {
  if (row.tree === null || row.root === null || row.root === INVALID_ROOT) return undefined;
  try {
    return manifestOf(row.tree);
  } catch {
    return undefined;
  }
}

/** Reads the rows' stored trees: top-level records, then the leaves of split buckets. */
async function storedTrees(
  sql: SqlDriver,
  siteId: string,
  rows: readonly SnapshotTreeRow[],
): Promise<StoredTrees> {
  const manifests = new Map<string, Manifest>();
  for (const row of rows) {
    const m = storedManifest(row);
    if (m) manifests.set(row.id, m);
  }
  const records = new Map<string, string>();
  const source: RecordSource = (h) => records.get(h);
  await readRecords(
    sql,
    siteId,
    [...manifests.values()].flatMap((m) => manifestRecordHashes(m)),
    records,
  );
  await readRecords(
    sql,
    siteId,
    [...manifests.values()].flatMap((m) => manifestRecordHashes(m, source)),
    records,
  );
  const trees = new Map<string, LoadedTree>();
  const refs = new Map<string, NodeRef[]>();
  for (const row of rows) {
    const m = manifests.get(row.id);
    let tree: LoadedTree | undefined;
    try {
      tree = m && treeFromRecords(m, source);
    } catch {
      tree = undefined; // a record missing from the store: the row travels as v1
    }
    if (tree) trees.set(row.id, tree);
    refs.set(row.id, tree ? treeRefs(tree).map(toNodeRef) : inlineNodes(row));
  }
  return { refs, trees, records };
}

/** The Snapshot v2 header of a row with a stored tree, as canonical JSON. */
function headerOf(row: SnapshotTreeRow, tree: LoadedTree, root: string): SnapshotTreeRow {
  const body = JSON.parse(row.body) as Record<string, unknown>;
  const count = tree.manifest.buckets.reduce((n, e) => n + e[2], 0);
  const bytes = tree.manifest.buckets.reduce((n, e) => n + e[3], 0);
  const { nodes: _, ...rest } = body;
  const header =
    rest.schemaVersion === 2
      ? rest
      : { ...rest, schemaVersion: 2, refs: { format: TREE_FORMAT, root, count, bytes } };
  return { ...row, body: canonicalJson(header), root, node_count: count, body_bytes: bytes };
}

/**
 * A stored row as `@1` carries it: its v1 body, with `nodes` rebuilt from `refs` (its tree's) when
 * the row stores the header only (#685), and no tree columns.
 */
function bundleV1Row(row: SnapshotTreeRow, refs: readonly NodeRef[] | undefined): SnapshotRow {
  const { root: _r, tree: _t, node_count: _c, body_bytes: _b, ...v1 } = row;
  const body = JSON.parse(row.body) as Record<string, unknown>;
  if (Array.isArray(body.nodes) || refs === undefined) return v1;
  return { ...v1, body: canonicalJson({ ...body, nodes: refs }) };
}

const v1Row = (row: SnapshotTreeRow): SnapshotTreeRow => ({
  ...row,
  root: null,
  tree: null,
  node_count: null,
  body_bytes: null,
});

interface TreeRowsInput {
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
async function treeSnapshotRows(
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
    const stored = input.stored.trees.get(row.id);
    if (stored && row.root !== null) {
      take(stored);
      snapshots.push(headerOf(row, stored, row.root));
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
/** The node bodies the snapshots reference, by hash, minus the skipped ones. */
async function readBodies(
  from: StoragePair,
  siteId: string,
  refs: ReadonlyMap<string, readonly NodeRef[]>,
  skip: ExportSiteOptions["skipBlobs"],
): Promise<Record<string, string>> {
  const hashes = new Set<string>();
  for (const list of refs.values()) for (const n of list) hashes.add(n.hash);
  const blobs: Record<string, string> = {};
  const decoder = new TextDecoder();
  for (const hash of [...hashes].sort()) {
    if (skip && (await skip(hash))) continue;
    const data = await readNodeBody(from.blobs, siteId, hash);
    if (!data) throw new Error(`source blob nodes/${hash}.json is missing`);
    blobs[hash] = decoder.decode(data);
  }
  return blobs;
}

export async function exportSiteBefore(
  from: StoragePair,
  siteId: string,
  options: ExportSiteOptions = {},
): Promise<SiteBundle> {
  const format = options.format ?? SITE_BUNDLE_FORMAT;
  if (!isSiteBundleFormat(format)) throw new Error(`unsupported bundle format ${String(format)}`);
  const v2 = format === SITE_BUNDLE_FORMAT_V2;
  const nodes = await from.sql.all<NodeRow>(
    `SELECT ${NODE_COLUMNS} FROM nodes WHERE site_id = ? ORDER BY id`,
    [siteId],
  );
  const siteNode = nodes.find((n) => n.kind === "site");
  if (!siteNode) throw new Error(`source has no site ${siteId}`);
  const projectId = (JSON.parse(siteNode.body) as { projectId?: string }).projectId;
  const project = projectId
    ? await from.sql.get<ProjectRow>("SELECT * FROM projects WHERE id = ?", [projectId])
    : undefined;
  const rows = await readSnapshotRows(from.sql, siteId);
  const stored = await storedTrees(from.sql, siteId, rows);
  const refs = stored.refs;
  // `@1` carries each row's v1 body: a header-only row's `nodes` come from its tree (#685).
  const snapshots: SnapshotRow[] = v2 ? rows : rows.map((r) => bundleV1Row(r, refs.get(r.id)));
  const blobs = await readBodies(from, siteId, refs, options.skipBlobs);
  // Media: blob assets of the current nodes and of every snapshot, minus taken-down content.
  const purgedRows = await siteTakedowns(from.sql, siteId);
  const purged = new Set(purgedRows.map((r) => r.sha256));
  // packages/cli/src/commands/archive-bundle.ts bundleMedia rebuilds this from an archive; keep
  // the two in step (export-cli.test.ts compares them). `restoreBundle` shares `blobMedia`.
  const media = new Map<string, BundleMedia>();
  const addAsset = (body: string) => {
    const m = blobMedia(JSON.parse(body) as Asset);
    if (m && !purged.has(m.sha256)) media.set(m.sha256, m);
  };
  for (const n of nodes) if (n.kind === "asset") addAsset(n.body);
  for (const snap of snapshots)
    for (const n of refs.get(snap.id) ?? [])
      if (n.kind === "asset") {
        const text =
          blobs[n.hash] ??
          new TextDecoder().decode((await readNodeBody(from.blobs, siteId, n.hash)) ?? undefined);
        if (text) addAsset(text);
      }
  const rest = {
    ...(media.size > 0
      ? { media: [...media.values()].sort((a, b) => a.sha256.localeCompare(b.sha256)) }
      : {}),
    ...(purgedRows.length > 0 ? { purged: purgedRows } : {}),
  };
  const head = { siteId, ...(project ? { project } : {}), nodes };
  if (!v2) return { format: SITE_BUNDLE_FORMAT, ...head, snapshots, blobs, ...rest };
  const trees = await treeSnapshotRows({
    rows,
    stored,
    blobs,
    size: async (hash) => (await headNodeBody(from.blobs, siteId, hash))?.size,
  });
  return {
    format: SITE_BUNDLE_FORMAT_V2,
    ...head,
    snapshots: trees.snapshots,
    blobs,
    buckets: trees.buckets,
    ...rest,
  };
}
