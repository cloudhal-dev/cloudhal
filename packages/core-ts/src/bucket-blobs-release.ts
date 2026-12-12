/**
 * Release apply's `bucket_blobs` rows (RFC-0059 §1.4, §4.2; #763). A new leaf's asset ref is one
 * of:
 * - a pinned target: its `blobSha` (unknown without one, as for a pin from before `blobSha`);
 * - the base snapshot's ref at the same hash: its row is copied by asset id from the base leaf,
 *   when that leaf is recorded.
 * Anything else leaves the leaf for the backfill. The base leaves are read once, in SQL; no body.
 */
import type { SqlDriver } from "@cloudhal/storage";
import { type BucketBlobs, leavesByHash, newBucketBlobs } from "./bucket-blobs.ts";
import type { BuiltTree, LoadedTree, TreeRef } from "./snapshot-tree.ts";

/** A release item as release apply holds it: an asset target's hash and pinned blob. */
export interface PinnedAsset {
  readonly item: {
    readonly kind: string;
    readonly nodeKind?: string;
    readonly target?: { readonly hash: string };
  };
  readonly blobSha?: string | undefined;
}

/** The distinct media blobs the pinned items name. */
export function itemBlobShas(items: readonly Pick<PinnedAsset, "blobSha">[]): string[] {
  return [
    ...new Set(items.map((i) => i.blobSha).filter((s): s is string => typeof s === "string")),
  ];
}

/** Pinned asset targets' blobs by target hash. */
function pinnedTargets(items: readonly PinnedAsset[]): Map<string, string | undefined> {
  const targets = new Map<string, string | undefined>();
  for (const p of items)
    if (p.item.kind === "set" && p.item.nodeKind === "asset" && p.item.target)
      targets.set(p.item.target.hash, p.blobSha);
  return targets;
}

type BaseAsset = { readonly hash: string; readonly leaf: string };

/** The base tree's asset refs by id, with the leaf that holds each. */
function baseAssets(base: LoadedTree | undefined): Map<string, BaseAsset> {
  const out = new Map<string, BaseAsset>();
  for (const [key, refs] of base?.leaves ?? []) {
    const leaf = base?.leafHashes.get(key) as string;
    for (const r of refs) if (r[1] === "asset") out.set(r[0], { hash: r[3], leaf });
  }
  return out;
}

/** The recorded leaves among `leaves` and their rows, keyed `<leaf>\n<asset id>`. */
async function readBaseRows(sql: SqlDriver, siteId: string, leaves: ReadonlySet<string>) {
  const recorded = new Set<string>();
  const shas = new Map<string, string>();
  if (leaves.size === 0) return { recorded, shas };
  const rows = await sql.all<{
    hash: string;
    blobs: number | null;
    asset_id: string | null;
    sha256: string | null;
  }>(
    `SELECT b.hash, b.blobs, bb.asset_id, bb.sha256 FROM snapshot_buckets b
     LEFT JOIN bucket_blobs bb ON bb.site_id = b.site_id AND bb.bucket_hash = b.hash
     WHERE b.site_id = ? AND b.hash IN (SELECT value FROM json_each(?))`,
    [siteId, JSON.stringify([...leaves])],
  );
  for (const row of rows) {
    if (row.blobs === 1) recorded.add(row.hash);
    if (row.asset_id !== null && row.sha256 !== null)
      shas.set(`${row.hash}\n${row.asset_id}`, row.sha256);
  }
  return { recorded, shas };
}

/** The `bucket_blobs` rows of release apply's new records (`built`, patched from `base`). */
export async function releaseBucketBlobs(input: {
  readonly sql: SqlDriver;
  readonly siteId: string;
  readonly built: Pick<BuiltTree, "writes" | "loaded">;
  readonly base: LoadedTree | undefined;
  readonly items: readonly PinnedAsset[];
}): Promise<BucketBlobs> {
  const targets = pinnedTargets(input.items);
  const base = baseAssets(input.base);
  /** The base ref `ref` carries over unchanged, if any. */
  const carried = (ref: TreeRef): BaseAsset | undefined => {
    const from = base.get(ref[0]);
    return from?.hash === ref[3] && !targets.has(ref[3]) ? from : undefined;
  };
  const leaves = leavesByHash(input.built.loaded);
  const wanted = new Set<string>();
  for (const w of input.built.writes)
    for (const r of leaves.get(w.hash) ?? []) {
      const from = r[1] === "asset" ? carried(r) : undefined;
      if (from) wanted.add(from.leaf);
    }
  const read = await readBaseRows(input.sql, input.siteId, wanted);
  return newBucketBlobs(input.built, (ref) => {
    if (targets.has(ref[3])) return targets.get(ref[3]);
    const from = carried(ref);
    if (!from || !read.recorded.has(from.leaf)) return undefined;
    return read.shas.get(`${from.leaf}\n${ref[0]}`) ?? null;
  });
}
