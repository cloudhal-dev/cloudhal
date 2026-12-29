/**
 * Render packs of a snapshot (RFC-0059 §2, phase 2a, #674; pack groups as amended on 2026-12-12):
 * which leaves its tree has, how they are grouped, reading the groups' packs with a fallback per
 * group, and writing only the packs that are needed. The pack format and blob I/O are `packs.ts`,
 * the grouping `packs-layout.ts`; trees are read with `snapshot-tree-sql.ts`.
 *
 * - **Publish** keeps or moves the site's layout (`nextLayout`'s hysteresis) and writes the packs
 *   of the groups the previously published snapshot (`since`) does not hold, from the bodies the
 *   snapshot write already read; a new G writes every group, then moves the pointer.
 * - **Read** fetches the layout pointer beside the tree, then one pack per group through the
 *   isolate's cache; with `fill`, a missing group's bodies come from `nodes/<hash>.json` (its
 *   leaves stay in `missing`, so the caller can write its pack later).
 * - **Rows without a tree** answer `legacy`: they keep their old bundle, or load node by node.
 */
import type { NodeRef, SnapshotV1 } from "@cloudhal/core-contracts";
import type { BlobStore, SqlDriver } from "@cloudhal/storage";
import { type BundleReadOptions, readSnapshotBundle } from "./bundles.ts";
import { NotFoundError } from "./errors.ts";
import { readNodeBody } from "./node-bodies.ts";
import {
  PACK_KINDS,
  type PackCache,
  type PackRead,
  type PackSource,
  readPacks,
  writePacks,
} from "./packs.ts";
import {
  groupCount,
  nextLayout,
  type PackGroup,
  type PackLayout,
  type PackLeaf,
  packGroups,
  readLayout,
  writeLayout,
} from "./packs-layout.ts";
import { SnapshotRefs } from "./snapshot-refs.ts";
import { type LoadedTree, type Manifest, type TreeRef, toNodeRef } from "./snapshot-tree.ts";
import { loadTree, storedTree } from "./snapshot-tree-sql.ts";

export interface PackContext {
  readonly sql: SqlDriver;
  readonly blobs: BlobStore;
}

/** The snapshot fields packs need. */
export type PackSnapshot = Pick<SnapshotV1, "id" | "siteId">;

export interface PackReadOptions extends BundleReadOptions {
  /**
   * Read the bodies of groups without a pack from `nodes/<hash>.json`, with the same budgets and
   * `keep` (their leaves stay in `missing`).
   */
  readonly fill?: boolean | undefined;
  /** The snapshot's leaves and layout pointer, when the caller read them already (2b, #675). */
  readonly leaves?: readonly PackLeaf[] | undefined;
  readonly layout?: PackLayout | undefined;
  /** The isolate's cache by default; a rebuild passes one that keeps nothing. */
  readonly cache?: PackCache | undefined;
}

export interface PackWriteOptions {
  /** Stored body text by node hash; other bodies are read from `nodes/<hash>.json`. */
  readonly known?: ReadonlyMap<string, string> | undefined;
  /** The snapshot's tree as just built (`BuiltTree.loaded`), so it is not read back. */
  readonly loaded?: LoadedTree | undefined;
  /** Only the groups of the leaves under these keys (a reader's `missing`); default: every one. */
  readonly keys?: Iterable<string> | undefined;
  /** Skip the groups this snapshot also holds (at publish: the previously published one). */
  readonly since?: string | undefined;
  /** A publish: keep or move the site's layout by its hysteresis (else the pointer is followed). */
  readonly relayout?: boolean | undefined;
}

const byKey = (a: { key: string }, b: { key: string }): number =>
  a.key < b.key ? -1 : a.key > b.key ? 1 : 0;

const sumBytes = (refs: readonly TreeRef[]): number => refs.reduce((n, r) => n + r[4], 0);

/**
 * The leaves of `id`'s tree in key order (`SnapshotRefs.leaves`, sub-manifests resolved);
 * `legacy` without a tree, undefined if no row.
 */
export async function snapshotLeaves(
  sql: SqlDriver,
  id: string,
): Promise<PackLeaf[] | "legacy" | undefined> {
  const leaves = await new SnapshotRefs(sql).leaves(id);
  if (!Array.isArray(leaves)) return leaves;
  return leaves.map(([key, hash, count, bytes]) => ({ key, hash, count, bytes }));
}

export const leafBytes = (leaves: readonly PackLeaf[]): number =>
  leaves.reduce((n, l) => n + l.bytes, 0);

export interface PackSources {
  readonly manifest: Manifest;
  /** Leaves in key order, with their refs. */
  readonly leaves: readonly (PackLeaf & { readonly refs: readonly TreeRef[] })[];
}

export function packSourcesOf(
  tree: LoadedTree,
  keys: ReadonlySet<string> | undefined,
): PackSources {
  const leaves: (PackLeaf & { refs: readonly TreeRef[] })[] = [];
  for (const [key, refs] of tree.leaves) {
    const hash = tree.leafHashes.get(key);
    if (hash !== undefined && (!keys || keys.has(key)))
      leaves.push({ key, hash, count: refs.length, bytes: sumBytes(refs), refs });
  }
  return { manifest: tree.manifest, leaves: leaves.sort(byKey) };
}

/** The leaves under `keys` (every leaf without), refs included; undefined without a tree. */
export async function snapshotLeafSources(
  sql: SqlDriver,
  id: string,
  keys: ReadonlySet<string> | undefined,
): Promise<PackSources | undefined> {
  const stored = await storedTree(sql, id);
  if (stored?.kind !== "tree") return undefined;
  const tops = keys && new Set([...keys].map((k) => k.slice(0, 2)));
  const keep = tops ? (k: string) => tops.has(k) : undefined;
  return packSourcesOf(await loadTree(sql, stored.siteId, stored.manifest, { keep }), keys);
}

/** The bodies of `leaves`' loaded kinds, node by node (`readSnapshotBundle`'s `only`), and their refs. */
export async function fillPackLeaves(
  ctx: PackContext,
  snapshot: PackSnapshot,
  leaves: readonly PackLeaf[],
  options: BundleReadOptions,
): Promise<{ bodies: Map<string, unknown>; refs: NodeRef[] }> {
  const sources = await snapshotLeafSources(
    ctx.sql,
    snapshot.id,
    new Set(leaves.map((l) => l.key)),
  );
  const only: NodeRef[] = (sources?.leaves ?? []).flatMap((s) =>
    s.refs.filter((r) => PACK_KINDS.has(r[1])).map(toNodeRef),
  );
  // `only` reads node by node, under the snapshot's site; the node budget was checked already.
  const bodies = await readSnapshotBundle(ctx.blobs, snapshot as SnapshotV1, {
    ...options,
    maxNodes: undefined,
    only,
  });
  return { bodies: bodies ?? new Map(), refs: only };
}

/**
 * The snapshot's packs; with `fill`, every loaded kind's body, missing groups read node by node.
 * `legacy` for a row without a tree (or no row). Only a passed budget throws `BundleBudgetError`.
 */
export async function readSnapshotPacks(
  ctx: PackContext,
  snapshot: PackSnapshot,
  options: PackReadOptions = {},
): Promise<PackRead | "legacy"> {
  // The pointer is read beside the tree, so it costs no round of its own.
  const [leaves, layout] = options.leaves
    ? [options.leaves, options.layout]
    : await Promise.all([
        snapshotLeaves(ctx.sql, snapshot.id),
        readLayout(ctx.blobs, snapshot.siteId),
      ]);
  if (!Array.isArray(leaves)) return "legacy";
  const g = layout?.g ?? groupCount(leafBytes(leaves));
  const spent = options.spent ?? { bytes: 0 };
  const groups = await packGroups(leaves, g);
  const read = await readPacks(ctx.blobs, snapshot.siteId, groups, { ...options, spent });
  if (!options.fill || read.missing.length === 0) return read;
  const rest = await fillPackLeaves(ctx, snapshot, read.missing, { ...options, spent });
  for (const [hash, body] of rest.bodies) read.bodies.set(hash, body);
  read.refs.push(...rest.refs);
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

/** The layout to write with, and whether the pointer moves (a new G rewrites every group). */
async function layoutFor(
  ctx: PackContext,
  siteId: string,
  bytes: number,
  relayout: boolean,
): Promise<{ layout: PackLayout; moved: boolean; regrouped: boolean }> {
  const current = await readLayout(ctx.blobs, siteId);
  if (!relayout && current) return { layout: current, moved: false, regrouped: false };
  const next = relayout
    ? nextLayout(current, bytes)
    : { layout: { g: groupCount(bytes), bytes }, moved: true };
  return { ...next, regrouped: next.layout.g !== current?.g };
}

/** The pack ids of snapshot `id` under `g` groups (none for a row without a tree). */
export async function snapshotGroupIds(
  sql: SqlDriver,
  id: string,
  g: number,
): Promise<Set<string>> {
  const leaves = await snapshotLeaves(sql, id);
  if (!Array.isArray(leaves)) return new Set();
  return new Set((await packGroups(leaves, g)).map((group) => group.id));
}

/** A node's stored body text: from `known` (the bodies a publish has at hand), else its blob. */
export function storedText(
  ctx: PackContext,
  siteId: string,
  known: ReadonlyMap<string, string> | undefined,
): (ref: NodeRef) => Promise<string> {
  const decoder = new TextDecoder();
  return async (ref) => {
    const text = known?.get(ref.hash);
    if (text !== undefined) return text;
    const blob = await readNodeBody(ctx.blobs, siteId, ref.hash);
    if (!blob) throw new NotFoundError("blob", ref.hash);
    return decoder.decode(blob);
  };
}

/** Pack groups as `PackSource`s, each leaf with its refs from `sources`. */
export function groupSources(sources: PackSources, groups: readonly PackGroup[]): PackSource[] {
  const refsOf = new Map(sources.leaves.map((l) => [l.hash, l.refs]));
  return groups.map((group) => ({
    id: group.id,
    leaves: group.leaves.map((l) => ({ hash: l.hash, refs: refsOf.get(l.hash) ?? [] })),
  }));
}

/**
 * Writes the packs `options` selects and returns how many. A group is skipped when `since` holds
 * the same leaves under the same G. A row without a tree writes nothing. The layout pointer is
 * written after the packs, so a reader that follows it finds them.
 */
export async function writeSnapshotPacks(
  ctx: PackContext,
  snapshot: PackSnapshot,
  options: PackWriteOptions = {},
): Promise<number> {
  const keys = options.keys && new Set(options.keys);
  const sources = options.loaded
    ? packSourcesOf(options.loaded, keys)
    : await snapshotLeafSources(ctx.sql, snapshot.id, keys);
  if (!sources) return 0;
  const bytes = sources.manifest.buckets.reduce((n, e) => n + e[3], 0);
  const plan = await layoutFor(ctx, snapshot.siteId, bytes, options.relayout === true);
  const held =
    options.since && !plan.regrouped
      ? await snapshotGroupIds(ctx.sql, options.since, plan.layout.g)
      : new Set<string>();
  const groups = await packGroups(sources.leaves, plan.layout.g);
  const todo = groupSources(
    sources,
    groups.filter((group) => !held.has(group.id)),
  );
  const written = await writePacks(
    ctx.blobs,
    snapshot.siteId,
    todo,
    storedText(ctx, snapshot.siteId, options.known),
  );
  if (plan.moved) await writeLayout(ctx.blobs, snapshot.siteId, plan.layout);
  return written;
}

/** `SiteGraphStore.writeSnapshotBundle`'s parameters after the snapshot (deprecated alias). */
export type PackBundleArgs = [
  known?: PackWriteOptions["known"],
  loaded?: PackWriteOptions["loaded"],
];

/**
 * The deprecated `writeSnapshotBundle`, the publish path: keeps or moves the layout, then writes
 * the groups the published snapshot `live` lacks (every group when `snapshot` is the published
 * one or nothing is).
 */
export function writeBundleAlias(
  ctx: PackContext,
  snapshot: PackSnapshot,
  live: string | undefined,
  [known, loaded]: PackBundleArgs,
): Promise<number> {
  const since = live === snapshot.id ? undefined : live;
  return writeSnapshotPacks(ctx, snapshot, { known, loaded, since, relayout: true });
}
