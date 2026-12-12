/**
 * Render packs of a snapshot (RFC-0059 §2, phase 2a, #674): which leaves its tree has, reading
 * their packs with the per-bucket fallback, and writing only the packs that are needed. The pack
 * format and blob I/O are `packs.ts`; trees are read with `snapshot-tree-sql.ts`.
 *
 * - **Publish** writes the packs of the leaves the previously published snapshot does not hold
 *   (`since`), from the bodies the snapshot write already read: a one-node edit writes one pack.
 * - **Read** fetches one pack per leaf; with `fill`, a missing leaf's bodies come from
 *   `nodes/<hash>.json` (the leaf stays in `missing`, so the caller can write its pack later).
 * - **Rows without a tree** answer `legacy`: they keep their old bundle, or load node by node.
 */
import type { NodeRef, SnapshotV1 } from "@cloudhal/core-contracts";
import type { BlobStore, SqlDriver } from "@cloudhal/storage";
import { type BundleReadOptions, readSnapshotBundle } from "./bundles.ts";
import { NotFoundError } from "./errors.ts";
import {
  PACK_KINDS,
  type PackLeaf,
  type PackRead,
  type PackSource,
  readPacks,
  writePacks,
} from "./packs.ts";
import { type LoadedTree, type Manifest, toNodeRef } from "./snapshot-tree.ts";
import { loadTree, storedTree } from "./snapshot-tree-sql.ts";

export interface PackContext {
  readonly sql: SqlDriver;
  readonly blobs: BlobStore;
}

/** The snapshot fields packs need. */
export type PackSnapshot = Pick<SnapshotV1, "id" | "siteId">;

export interface PackReadOptions extends BundleReadOptions {
  /**
   * Read the bodies of leaves without a pack from `nodes/<hash>.json`, with the same budgets and
   * `keep` (the leaves stay in `missing`).
   */
  readonly fill?: boolean | undefined;
}

export interface PackWriteOptions {
  /** Stored body text by node hash; other bodies are read from `nodes/<hash>.json`. */
  readonly known?: ReadonlyMap<string, string> | undefined;
  /** The snapshot's tree as just built (`BuiltTree.loaded`), so it is not read back. */
  readonly loaded?: LoadedTree | undefined;
  /** Only the leaves under these keys (a reader's `missing`); default: every leaf. */
  readonly keys?: Iterable<string> | undefined;
  /** Skip the leaves this snapshot also holds (at publish: the previously published one). */
  readonly since?: string | undefined;
}

const byKey = (a: { key: string }, b: { key: string }): number =>
  a.key < b.key ? -1 : a.key > b.key ? 1 : 0;

/** The leaves of `id`'s tree in key order; `legacy` without a tree, undefined if no row. */
export async function snapshotLeaves(
  sql: SqlDriver,
  id: string,
): Promise<PackLeaf[] | "legacy" | undefined> {
  // TODO(#674 follow-up): `SnapshotRefs.leaves(id)` (#755) resolves sub-manifests without
  // reading their leaves' refs; switch to it once it is on main.
  const stored = await storedTree(sql, id);
  if (stored?.kind !== "tree") return stored && "legacy";
  const { manifest } = stored;
  const leaves: PackLeaf[] = manifest.buckets
    .filter((e) => e[4] === 1)
    .map(([key, hash, count]) => ({ key, hash, count }));
  const split = new Set(manifest.buckets.filter((e) => e[4] === 2).map((e) => e[0]));
  if (split.size > 0) {
    const tree = await loadTree(sql, stored.siteId, manifest, (k) => split.has(k));
    for (const [key, hash] of tree.leafHashes)
      leaves.push({ key, hash, count: tree.leaves.get(key)?.length ?? 0 });
  }
  return leaves.sort(byKey);
}

interface Sources {
  readonly manifest: Manifest;
  readonly byKey: Map<string, PackSource>;
}

function sourcesOf(tree: LoadedTree, keys: ReadonlySet<string> | undefined): Sources {
  const out = new Map<string, PackSource>();
  for (const [key, refs] of tree.leaves) {
    const hash = tree.leafHashes.get(key);
    if (hash !== undefined && (!keys || keys.has(key))) out.set(key, { hash, refs });
  }
  return { manifest: tree.manifest, byKey: out };
}

/** The leaves under `keys` (every leaf without), refs included; undefined without a tree. */
async function leafSources(
  sql: SqlDriver,
  id: string,
  keys: ReadonlySet<string> | undefined,
): Promise<Sources | undefined> {
  const stored = await storedTree(sql, id);
  if (stored?.kind !== "tree") return undefined;
  const tops = keys && new Set([...keys].map((k) => k.slice(0, 2)));
  const keep = tops ? (k: string) => tops.has(k) : undefined;
  return sourcesOf(await loadTree(sql, stored.siteId, stored.manifest, keep), keys);
}

/**
 * The snapshot's packs; with `fill`, every loaded kind's body, missing packs read node by node.
 * `legacy` for a row without a tree (or no row). Only a passed budget throws `BundleBudgetError`.
 */
export async function readSnapshotPacks(
  ctx: PackContext,
  snapshot: PackSnapshot,
  options: PackReadOptions = {},
): Promise<PackRead | "legacy"> {
  const leaves = await snapshotLeaves(ctx.sql, snapshot.id);
  if (!Array.isArray(leaves)) return "legacy";
  const spent = options.spent ?? { bytes: 0 };
  const read = await readPacks(ctx.blobs, snapshot.siteId, leaves, { ...options, spent });
  if (!options.fill || read.missing.length === 0) return read;
  const sources = await leafSources(ctx.sql, snapshot.id, new Set(read.missing.map((l) => l.key)));
  const only: NodeRef[] = [...(sources?.byKey.values() ?? [])].flatMap((s) =>
    s.refs.filter((r) => PACK_KINDS.has(r[1])).map(toNodeRef),
  );
  // `only` reads node by node and ignores the snapshot; the node budget was checked above.
  const rest = await readSnapshotBundle(ctx.blobs, snapshot as SnapshotV1, {
    ...options,
    spent,
    maxNodes: undefined,
    only,
  });
  for (const [hash, body] of rest ?? []) read.bodies.set(hash, body);
  return read;
}

/**
 * `SiteGraphStore.readSnapshotBundle`: complete packs on a row with a tree (bodies of the loaded
 * kinds only), else the snapshot's old bundle (RFC-0010), else undefined.
 */
export async function readPacksOrBundle(
  ctx: PackContext,
  snapshot: SnapshotV1,
  options: BundleReadOptions = {},
): Promise<Map<string, unknown> | undefined> {
  if (options.only) return readSnapshotBundle(ctx.blobs, snapshot, options);
  const spent = options.spent ?? { bytes: 0 };
  const before = spent.bytes;
  const packs = await readSnapshotPacks(ctx, snapshot, { ...options, spent });
  if (packs !== "legacy" && packs.missing.length === 0) return packs.bodies;
  spent.bytes = before; // an incomplete read is discarded, so its bytes do not count
  return readSnapshotBundle(ctx.blobs, snapshot, { ...options, spent });
}

/** The hashes of `id`'s top-level manifest entries (leaves and sub-manifests). */
async function topHashes(sql: SqlDriver, id: string): Promise<Set<string>> {
  const stored = await storedTree(sql, id);
  return new Set(stored?.kind === "tree" ? stored.manifest.buckets.map((e) => e[1]) : []);
}

/**
 * Writes the packs `options` selects and returns how many. A leaf is skipped when `since` holds
 * it, or holds its whole sub-manifest. A row without a tree writes nothing.
 */
export async function writeSnapshotPacks(
  ctx: PackContext,
  snapshot: PackSnapshot,
  options: PackWriteOptions = {},
): Promise<number> {
  const keys = options.keys && new Set(options.keys);
  const sources = options.loaded
    ? sourcesOf(options.loaded, keys)
    : await leafSources(ctx.sql, snapshot.id, keys);
  if (!sources) return 0;
  const held = options.since ? await topHashes(ctx.sql, options.since) : new Set<string>();
  const sameTop = new Set(sources.manifest.buckets.filter((e) => held.has(e[1])).map((e) => e[0]));
  const todo = [...sources.byKey]
    .filter(([key, s]) => !held.has(s.hash) && !sameTop.has(key.slice(0, 2)))
    .map(([, s]) => s);
  const decoder = new TextDecoder();
  const known = options.known ?? new Map<string, string>();
  return writePacks(ctx.blobs, snapshot.siteId, todo, async (ref) => {
    const text = known.get(ref.hash);
    if (text !== undefined) return text;
    const bytes = await ctx.blobs.get(`nodes/${ref.hash}.json`);
    if (!bytes) throw new NotFoundError("blob", ref.hash);
    return decoder.decode(bytes);
  });
}

/** `SiteGraphStore.writeSnapshotBundle`'s parameters after the snapshot (deprecated alias). */
export type PackBundleArgs = [
  known?: PackWriteOptions["known"],
  loaded?: PackWriteOptions["loaded"],
];

/**
 * The deprecated `writeSnapshotBundle`: the packs of the leaves the published snapshot `live`
 * lacks (every leaf when `snapshot` is the published one or nothing is).
 */
export function writeBundleAlias(
  ctx: PackContext,
  snapshot: PackSnapshot,
  live: string | undefined,
  [known, loaded]: PackBundleArgs,
): Promise<number> {
  const since = live === snapshot.id ? undefined : live;
  return writeSnapshotPacks(ctx, snapshot, { known, loaded, since });
}
