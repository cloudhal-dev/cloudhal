/**
 * Media roots from snapshot buckets (RFC-0059 §4.2, phase 3a-A, #763): the `bucket_blobs` rows of
 * the records a writer adds to `snapshot_buckets`, written in the writer's own batch.
 *
 * A leaf bucket's rows are the media SHA-256 of each blob asset it refers to, by asset id. A writer
 * records a new record (`snapshot_buckets.blobs = 1`) only when it knows every asset ref's SHA from
 * what it already holds:
 * - `SnapshotEngine.create`: the asset bodies it reads anyway (`snapshot_blobs`' source);
 * - release apply: the pinned items' `blobSha` and the base bucket's rows for unchanged assets.
 * The rows go first in the batch, then the records, inserted with `blobs = 1` (a record that
 * already existed keeps its value: a NULL one is the backfill's). Any other record stays
 * `blobs IS NULL` for the `snapshots.blobs` backfill (`bucket-blobs-backfill.ts`). Rows go as one bound JSON string per statement read with
 * `json_each`, like `bucketStatements`, so no statement nears D1's 100 bound parameters.
 */
import type { SqlStatement } from "@cloudhal/storage";
import type { BuiltTree, LoadedTree, TreeRef } from "./snapshot-tree.ts";

/** `[bucket hash, asset id, media sha256]`. */
export type BucketBlobRow = readonly [bucketHash: string, assetId: string, sha256: string];

/**
 * What a writer knows of an asset ref: its media SHA-256, `null` when it has no blob (external
 * storage, or a body the backfill found missing), `undefined` when unknown without a read.
 */
export type AssetShaOf = (ref: TreeRef) => string | null | undefined;

/** Rows to insert and the records they complete (`blobs = 1`). */
export interface BucketBlobs {
  readonly rows: readonly BucketBlobRow[];
  readonly recorded: ReadonlySet<string>;
}

/** The media SHA-256 an asset body names: `null` unless its bytes are in the blob store. */
export function assetBlobSha(body: string): string | null {
  const a = JSON.parse(body) as { storage?: { kind?: string }; sha256?: unknown };
  return a.storage?.kind === "blob" && typeof a.sha256 === "string" ? a.sha256 : null;
}

/** `shaOf` over asset bodies at hand, by node hash. */
export function shaByHash(bodies: ReadonlyMap<string, string>): AssetShaOf {
  const shas = new Map<string, string | null>();
  for (const [hash, body] of bodies) shas.set(hash, assetBlobSha(body));
  return (ref) => shas.get(ref[3]);
}

/** Leaf refs by record hash. */
export function leavesByHash(loaded: LoadedTree): Map<string, readonly TreeRef[]> {
  const out = new Map<string, readonly TreeRef[]>();
  for (const [key, hash] of loaded.leafHashes) {
    const refs = loaded.leaves.get(key);
    if (refs) out.set(hash, refs);
  }
  return out;
}

/** The rows of one leaf, or undefined when an asset's SHA is unknown. */
export function leafRows(
  hash: string,
  refs: readonly TreeRef[],
  shaOf: AssetShaOf,
): BucketBlobRow[] | undefined {
  const rows: BucketBlobRow[] = [];
  for (const ref of refs) {
    if (ref[1] !== "asset") continue;
    const sha = shaOf(ref);
    if (sha === undefined) return undefined;
    if (sha !== null) rows.push([hash, ref[0], sha]);
  }
  return rows;
}

/**
 * The rows of `built`'s new records. Sub-manifests are recorded with no rows; a leaf with an asset
 * `shaOf` does not know is left for the backfill.
 */
export function newBucketBlobs(
  built: Pick<BuiltTree, "writes" | "loaded">,
  shaOf: AssetShaOf,
): BucketBlobs {
  const leaves = leavesByHash(built.loaded);
  const rows: BucketBlobRow[] = [];
  const recorded = new Set<string>();
  for (const w of built.writes) {
    const refs = leaves.get(w.hash);
    const leaf = refs === undefined ? [] : leafRows(w.hash, refs, shaOf);
    if (leaf === undefined) continue;
    rows.push(...leaf);
    recorded.add(w.hash);
  }
  return { rows, recorded };
}

/** JSON bytes per statement, as `bucketStatements` chunks records. */
const ROWS_BYTES = 512 * 1024;

function chunks(items: readonly unknown[]): string[] {
  const out: string[] = [];
  let chunk: string[] = [];
  let bytes = 2;
  for (const item of items) {
    const text = JSON.stringify(item);
    if (chunk.length > 0 && bytes + text.length + 1 > ROWS_BYTES) {
      out.push(`[${chunk.join(",")}]`);
      chunk = [];
      bytes = 2;
    }
    chunk.push(text);
    bytes += text.length + 1;
  }
  if (chunk.length > 0) out.push(`[${chunk.join(",")}]`);
  return out;
}

const INSERT_ROWS = `INSERT OR IGNORE INTO bucket_blobs (site_id, bucket_hash, asset_id, sha256)
SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]')
FROM json_each(?)`;

const MARK_RECORDED = `UPDATE snapshot_buckets SET blobs = 1
WHERE site_id = ? AND blobs IS NULL AND hash IN (SELECT value FROM json_each(?))`;

/**
 * The statements that insert `rows` (`INSERT OR IGNORE`: a record that already exists has them
 * already, or gets the same ones), each guarded like the snapshot row when `guard` is given. A
 * writer puts them before the records' own insert, which marks the records it adds `blobs = 1`
 * (`bucketStatements`' `recorded`): no record is ever marked without its rows.
 */
export function bucketBlobStatements(
  siteId: string,
  rows: readonly BucketBlobRow[],
  guard?: SqlStatement,
): SqlStatement[] {
  return chunks(rows).map((json) => ({
    sql: guard ? `${INSERT_ROWS} WHERE ${guard.sql}` : INSERT_ROWS,
    params: [siteId, json, ...(guard?.params ?? [])],
  }));
}

/** Marks records that already exist `blobs = 1` where they were NULL (the backfill's step). */
export function markRecordedStatements(siteId: string, hashes: Iterable<string>): SqlStatement[] {
  return chunks([...hashes]).map((json) => ({ sql: MARK_RECORDED, params: [siteId, json] }));
}
