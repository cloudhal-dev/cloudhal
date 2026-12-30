/**
 * Snapshot ref trees in SQL (RFC-0059 §1.2–§1.3, phase 1b, #672): reading a snapshot's tree from
 * `snapshot_buckets` and the statements that store a built one. The format is `snapshot-tree.ts`.
 */
import type { SnapshotV1 } from "@cloudhal/core-contracts";
import type { SqlDriver, SqlStatement } from "@cloudhal/storage";
import { eachLimited } from "./concurrency.ts";
import { SnapshotSquashedError } from "./errors.ts";
import { canonicalJson } from "./hash.ts";
import {
  type BuiltTree,
  isLeaf,
  type LoadedTree,
  type Manifest,
  parseManifest,
  type TreeEntry,
  type TreeRecord,
  type TreeRef,
} from "./snapshot-tree.ts";

/** A snapshot row's tree, or `legacy` for a row written before trees (inline `nodes` only). */
export type StoredTree =
  | { readonly kind: "tree"; readonly siteId: string; readonly manifest: Manifest }
  | { readonly kind: "legacy"; readonly siteId: string };

/** Records per `IN` read, inside D1's bound-parameter cap. */
const RECORDS_PER_READ = 90;
/** Those reads in flight at once (D1 runs one at a time; the others wait there, not here). */
const RECORD_READS = 4;

/**
 * The tree of snapshot `id`; undefined when there is no such snapshot. Throws
 * `SnapshotSquashedError` for one the squash folded (RFC-0059 §4.4): every reader of refs comes
 * through here (or `v1Snapshots`), so none takes a folded snapshot for an empty site.
 */
export async function storedTree(sql: SqlDriver, id: string): Promise<StoredTree | undefined> {
  const row = await sql.get<{ site_id: string; tree: string | null; squashed_into: string | null }>(
    "SELECT site_id, tree, squashed_into FROM snapshots WHERE id = ?",
    [id],
  );
  if (!row) return undefined;
  if (row.tree === null && row.squashed_into !== null)
    throw new SnapshotSquashedError(id, row.squashed_into);
  return row.tree === null
    ? { kind: "legacy", siteId: row.site_id }
    : { kind: "tree", siteId: row.site_id, manifest: parseManifest(row.tree) };
}

/** A record a tree names is not there. */
export class MissingRecordError extends Error {
  override readonly name = "MissingRecordError";
}

async function readRecords(
  sql: SqlDriver,
  siteId: string,
  hashes: readonly string[],
  out: Map<string, TreeRecord> = new Map(),
): Promise<Map<string, TreeRecord>> {
  const unique = [...new Set(hashes)];
  const missing = unique.filter((h) => !out.has(h));
  const chunks: string[][] = [];
  for (let i = 0; i < missing.length; i += RECORDS_PER_READ)
    chunks.push(missing.slice(i, i + RECORDS_PER_READ));
  await eachLimited(chunks, RECORD_READS, async (chunk) => {
    const rows = await sql.all<{ hash: string; body: string }>(
      `SELECT hash, body FROM snapshot_buckets WHERE site_id = ? AND hash IN (${chunk.map(() => "?").join(", ")})`,
      [siteId, ...chunk],
    );
    for (const r of rows) out.set(r.hash, JSON.parse(r.body) as TreeRecord);
  });
  for (const hash of unique)
    if (!out.has(hash))
      throw new MissingRecordError(`snapshot tree record ${hash} of ${siteId} is missing`);
  return out;
}

/**
 * The leaf entries of `manifest`, in key order: top-level buckets as they are, sub-manifests
 * replaced by the leaves they list. Only sub-manifest records are read, never a leaf's refs
 * (RFC-0059 2a: render packs are keyed by leaf hash).
 */
export async function leafEntries(
  sql: SqlDriver,
  siteId: string,
  manifest: Manifest,
): Promise<TreeEntry[]> {
  const subs = await readRecords(
    sql,
    siteId,
    manifest.buckets.filter((e) => e[4] === 2).map((e) => e[1]),
  );
  const out: TreeEntry[] = [];
  for (const e of manifest.buckets) {
    if (e[4] === 1) {
      out.push(e);
      continue;
    }
    const record = subs.get(e[1]) as TreeRecord;
    if (isLeaf(record)) throw new Error(`snapshot tree record ${e[1]} is not a sub-manifest`);
    out.push(...record.buckets);
  }
  return out.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/**
 * Loads the leaves of `manifest` whose top-level key passes `keep` (all of them by default):
 * sub-manifests first, then their leaves. Each step is one read per 90 records. `records` holds
 * what earlier loads of the site read, and takes what this one reads (they never change).
 */
export async function loadTree(
  sql: SqlDriver,
  siteId: string,
  manifest: Manifest,
  options: {
    readonly keep?: ((topKey: string) => boolean) | undefined;
    readonly records?: Map<string, TreeRecord> | undefined;
  } = {},
): Promise<LoadedTree> {
  const { keep = () => true, records: known = new Map() } = options;
  const top = manifest.buckets.filter((e) => keep(e[0]));
  const subs = await readRecords(
    sql,
    siteId,
    top.filter((e) => e[4] === 2).map((e) => e[1]),
    known,
  );
  const leafEntries: TreeEntry[] = top.filter((e) => e[4] === 1);
  for (const e of top.filter((x) => x[4] === 2)) {
    const record = subs.get(e[1]) as TreeRecord;
    if (isLeaf(record)) throw new Error(`snapshot tree record ${e[1]} is not a sub-manifest`);
    leafEntries.push(...record.buckets);
  }
  const records = await readRecords(
    sql,
    siteId,
    leafEntries.map((e) => e[1]),
    known,
  );
  const leaves = new Map<string, readonly TreeRef[]>();
  const leafHashes = new Map<string, string>();
  for (const e of leafEntries) {
    const record = records.get(e[1]) as TreeRecord;
    if (!isLeaf(record)) throw new Error(`snapshot tree record ${e[1]} is not a bucket`);
    leaves.set(e[0], record.refs);
    leafHashes.set(e[0], e[1]);
  }
  return { manifest, leaves, leafHashes };
}

/**
 * JSON bytes of records per statement. Records travel as one bound string read with `json_each`, so
 * a site's first tree (up to 256 buckets) is a few statements, not one per bucket. They share a
 * batch with the snapshot's other rows, and D1 gives a whole batch 30 s; a tick counts each
 * statement (`TICK_BUDGETS`). A row or a bound string is at most 2 MB.
 */
const RECORDS_BYTES = 1024 * 1024;

const INSERT_RECORDS = `INSERT INTO snapshot_buckets (site_id, hash, body, refs, bytes, created_at, blobs)
SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'),
  json_extract(value, '$[3]'), ?, json_extract(value, '$[4]')
FROM json_each(?)`;

/**
 * RFC-0059 3a-C (#767): a record written again refreshes its `created_at`, so the sweep's bucket
 * phase, which deletes only rows older than its grace, never takes a record a writer has just
 * reused. The `SELECT` of an upsert needs a `WHERE` (SQLite's parsing rule), so the unguarded form
 * says `WHERE true`.
 */
const UPSERT_RECORDS = "ON CONFLICT(site_id, hash) DO UPDATE SET created_at = excluded.created_at";

/**
 * The statements that store `built`'s new records, each guarded like the snapshot row when `guard`
 * is given (they must not land without it; an orphan is harmless but the sweep's to collect).
 * Records in `recorded` are inserted with `blobs = 1`: their `bucket_blobs` rows went before them
 * in the batch (RFC-0059 §4.2, `bucket-blobs.ts`); the others with NULL, for the backfill.
 */
export function bucketStatements(
  siteId: string,
  built: Pick<BuiltTree, "writes"> & { readonly recorded?: ReadonlySet<string> | undefined },
  createdAt: string,
  guard?: SqlStatement,
): SqlStatement[] {
  const statements: SqlStatement[] = [];
  let chunk: string[] = [];
  let bytes = 2;
  const flush = () => {
    if (chunk.length === 0) return;
    statements.push({
      sql: `${INSERT_RECORDS} WHERE ${guard ? guard.sql : "true"} ${UPSERT_RECORDS}`,
      params: [siteId, createdAt, `[${chunk.join(",")}]`, ...(guard?.params ?? [])],
    });
    chunk = [];
    bytes = 2;
  };
  for (const w of built.writes) {
    const text = JSON.stringify([
      w.hash,
      w.body,
      w.refs,
      w.bytes,
      ...(built.recorded?.has(w.hash) ? [1] : []),
    ]);
    if (bytes + text.length + 1 > RECORDS_BYTES) flush();
    chunk.push(text);
    bytes += text.length + 1;
  }
  flush();
  return statements;
}

/** What a snapshot row holds of its tree. */
export type TreeColumns = Pick<BuiltTree, "root" | "tree" | "nodeCount" | "bodyBytes">;

/** The snapshot row's tree columns, in the order `TREE_COLUMNS` names them. */
export const TREE_COLUMNS = "root, tree, node_count, body_bytes";

export function treeParams(built: TreeColumns | undefined): (string | number | null)[] {
  return built
    ? [built.root, built.tree, built.nodeCount, built.bodyBytes]
    : [null, null, null, null];
}

/**
 * The snapshot row's `body` (RFC-0059 1b-3, #685): with a tree, the header only (everything but
 * `nodes`, which the tree holds); without one (a parent written before trees), the whole v1
 * snapshot, as rows have always been written.
 */
export function snapshotBody(
  snapshot: Omit<SnapshotV1, "nodes"> & Partial<Pick<SnapshotV1, "nodes">>,
  built: TreeColumns | undefined,
): string {
  if (!built) {
    if (!snapshot.nodes) throw new Error(`snapshot ${snapshot.id} has neither a tree nor its refs`);
    return canonicalJson(snapshot);
  }
  const { nodes: _, ...header } = snapshot;
  return canonicalJson(header);
}
