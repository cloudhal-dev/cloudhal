/**
 * Index packs of a snapshot (RFC-0059 §3, phase 2b, #675; ADR-0060's 2b amendment): reading a lazy
 * snapshot's index groups, rebuilding a missing group from the render packs under it, and writing
 * the groups a publish changes. The format is `packs-index.ts`; render packs are
 * `packs-snapshot.ts`.
 *
 * - **Gᵢ** comes from the layout pointer's `index` cut; without one it follows the leaves'
 *   {@link indexBytes} (no body is read), and the pointer gets it once a rebuilt group is written.
 * - **Read**: one index pack per group through the isolate's cache (`index:<packId>`). A missing,
 *   foreign or unreadable group is rebuilt in memory from the render packs whose key ranges
 *   overlap it (groups nest across powers of two), read through a cache that keeps nothing, with
 *   `nodes/<hash>.json` for what they lack; its bytes go to the cache and to `rebuilt`, which the
 *   caller writes after the response (`persistIndex`, from `waitUntil`).
 * - **Publish** (`writePublishPacks`): the render groups as 2a writes them, then, once the site is
 *   past {@link INDEX_WRITE_BYTES}, the index in scopes (#762, `index-scopes-publish.ts`): the
 *   packs the published snapshot lacks, from the bodies the publish has at hand. Index packs
 *   therefore exist before a site crosses {@link LAZY_BODY_BYTES}. `writeSnapshotIndex` still writes
 *   2b's `v: 1` groups, which a pointer without scope cuts is read with.
 */
import type { NodeRef, SnapshotV1 } from "@cloudhal/core-contracts";
import { type BundleReadOptions, readSnapshotBundle } from "./bundles.ts";
import { BLOB_CONCURRENCY, eachLimited } from "./concurrency.ts";
import { writeScopedIndex } from "./index-scopes-publish.ts";
import { packRefs, parsePack, readPacks } from "./packs.ts";
import { indexCacheKey, PackCache, packCache } from "./packs-cache.ts";
import {
  encodeIndexPack,
  INDEX_PLACE,
  INDEX_WRITE_BYTES,
  indexBody,
  indexBytes,
  putIndexPack,
  writeIndexPacks,
} from "./packs-index.ts";
import {
  type GroupCut,
  groupCount,
  nextIndexCut,
  type PackGroup,
  type PackLayout,
  type PackLeaf,
  packGroups,
  readLayout,
  writeLayout,
} from "./packs-layout.ts";
import {
  groupSources,
  leafBytes,
  type PackBundleArgs,
  type PackContext,
  type PackSnapshot,
  packSourcesOf,
  snapshotGroupIds,
  snapshotLeafSources,
  snapshotLeaves,
  storedText,
  writeBundleAlias,
} from "./packs-snapshot.ts";

export interface IndexReadOptions extends BundleReadOptions {
  /** The snapshot's leaves (`snapshotLeaves`) and layout pointer, read by the caller. */
  readonly leaves: readonly PackLeaf[];
  readonly layout?: PackLayout | undefined;
  /** The isolate's cache by default. */
  readonly cache?: PackCache | undefined;
}

export interface IndexRead {
  /** Full bodies of the small kinds and each entry's record (`EntryRecord`), by node hash. */
  readonly bodies: Map<string, unknown>;
  /** The refs of every group, in no set order. */
  readonly refs: NodeRef[];
  /** Groups rebuilt from render packs, by pack id: written after the response (`persistIndex`). */
  readonly rebuilt: Map<string, Uint8Array>;
  /** The index cut read with, and the pointer it goes into when it lacks one. */
  readonly cut: GroupCut;
  readonly layout: PackLayout;
}

/** A cache that keeps nothing: a rebuild reads render packs without pushing the index out. */
const passThrough = new PackCache(0);

/**
 * The bodies the rebuilt groups `todo` need in index form: their render groups' packs under G,
 * then `nodes/<hash>.json` for refs those lack.
 */
async function indexBodiesFor(
  ctx: PackContext,
  snapshot: PackSnapshot,
  todo: { readonly keys: ReadonlySet<string>; readonly refs: readonly NodeRef[] },
  options: IndexReadOptions & { readonly g: number },
): Promise<Map<string, unknown>> {
  const groups = (await packGroups(options.leaves, options.g)).filter((group) =>
    group.leaves.some((l) => todo.keys.has(l.key)),
  );
  const read = await readPacks(ctx.blobs, snapshot.siteId, groups, {
    ...options,
    cache: passThrough,
    keep: indexBody,
  });
  const only = todo.refs.filter((r) => !read.bodies.has(r.hash));
  if (only.length === 0) return read.bodies;
  const rest = await readSnapshotBundle(ctx.blobs, snapshot as SnapshotV1, {
    ...options,
    maxNodes: undefined,
    only,
    keep: indexBody,
  });
  for (const [hash, body] of rest ?? []) read.bodies.set(hash, body);
  return read.bodies;
}

/** The index packs of `groups`, rebuilt from the render packs (or node bodies) under them. */
async function rebuildGroups(
  ctx: PackContext,
  snapshot: PackSnapshot,
  groups: readonly PackGroup[],
  options: IndexReadOptions & { readonly g: number },
): Promise<Map<string, Uint8Array>> {
  const keys = new Set(groups.flatMap((g) => g.leaves.map((l) => l.key)));
  const sources = await snapshotLeafSources(ctx.sql, snapshot.id, keys);
  const out = new Map<string, Uint8Array>();
  if (!sources) return out;
  const todo = groupSources(sources, groups);
  const refs = todo.flatMap(packRefs);
  const bodies = await indexBodiesFor(ctx, snapshot, { keys, refs }, options);
  for (const source of todo) {
    const texts = packRefs(source).map((ref) => {
      const body = bodies.get(ref.hash);
      if (body === undefined) throw new Error(`node body ${ref.hash} not found`);
      return JSON.stringify(body);
    });
    out.set(source.id, encodeIndexPack(source, packRefs(source), texts));
  }
  return out;
}

/**
 * A snapshot's index: one index pack per group under Gᵢ, through the cache; a missing group is
 * rebuilt from the render packs under it (see the module comment). Only a passed budget throws
 * `BundleBudgetError`.
 */
export async function readSnapshotIndex(
  ctx: PackContext,
  snapshot: PackSnapshot,
  options: IndexReadOptions,
): Promise<IndexRead> {
  const { leaves } = options;
  const layout = options.layout ?? { g: groupCount(leafBytes(leaves)), bytes: leafBytes(leaves) };
  const bytes = indexBytes(leaves);
  const cut = layout.index ?? { g: groupCount(bytes), bytes };
  const spent = options.spent ?? { bytes: 0 };
  const cache = options.cache ?? packCache;
  const groups = await packGroups(leaves, cut.g);
  const read = await readPacks(ctx.blobs, snapshot.siteId, groups, {
    ...options,
    spent,
    cache,
    place: INDEX_PLACE,
  });
  const rebuilt = new Map<string, Uint8Array>();
  if (read.missing.length > 0) {
    const missing = new Set(read.missing.map((l) => l.key));
    const todo = groups.filter((g) => g.leaves.some((l) => missing.has(l.key)));
    const built = await rebuildGroups(ctx, snapshot, todo, { ...options, spent, g: layout.g });
    for (const group of todo) {
      const bytes = built.get(group.id);
      const pack = bytes && parsePack(bytes, group, INDEX_PLACE.format);
      if (!bytes || !pack) continue;
      cache.set(indexCacheKey(group.id), bytes);
      rebuilt.set(group.id, bytes);
      read.refs.push(...pack.refs);
      for (const [i, ref] of pack.refs.entries()) read.bodies.set(ref.hash, pack.bodies[i]);
    }
  }
  return { bodies: read.bodies, refs: read.refs, rebuilt, cut, layout: { ...layout, index: cut } };
}

/**
 * Writes the groups an index read rebuilt, then the pointer's `index` cut when it had none. Never
 * throws for a pack (a failed write is rebuilt by the next cold read).
 */
export async function persistIndex(
  ctx: PackContext,
  snapshot: PackSnapshot,
  read: Pick<IndexRead, "rebuilt" | "cut" | "layout">,
): Promise<number> {
  const written = [...read.rebuilt];
  await eachLimited(written, BLOB_CONCURRENCY, ([id, bytes]) =>
    putIndexPack(ctx.blobs, snapshot.siteId, id, bytes),
  );
  const current = await readLayout(ctx.blobs, snapshot.siteId);
  if (!current?.index)
    await writeLayout(ctx.blobs, snapshot.siteId, { ...read.layout, ...current });
  return written.length;
}

/** What `writeSnapshotIndex` writes from. */
export interface IndexWriteOptions {
  readonly known?: ReadonlyMap<string, string> | undefined;
  readonly loaded?: PackBundleArgs[1];
  /** Skip the groups this snapshot also holds under the same Gᵢ (the published one). */
  readonly since?: string | undefined;
}

/**
 * Writes the index groups of `snapshot` that `since` does not hold under the same Gᵢ (every group
 * when Gᵢ moves or the pointer had none), then the pointer's `index` cut when it moved. Returns
 * how many were written.
 */
export async function writeSnapshotIndex(
  ctx: PackContext,
  snapshot: PackSnapshot,
  options: IndexWriteOptions = {},
): Promise<number> {
  const sources = options.loaded
    ? packSourcesOf(options.loaded, undefined)
    : await snapshotLeafSources(ctx.sql, snapshot.id, undefined);
  if (!sources) return 0;
  const before = await readLayout(ctx.blobs, snapshot.siteId);
  const { cut, moved } = nextIndexCut(before?.index, indexBytes(sources.leaves));
  const held =
    options.since && !moved
      ? await snapshotGroupIds(ctx.sql, options.since, cut.g)
      : new Set<string>();
  const groups = (await packGroups(sources.leaves, cut.g)).filter((g) => !held.has(g.id));
  const written = await writeIndexPacks(
    ctx.blobs,
    snapshot.siteId,
    groupSources(sources, groups),
    storedText(ctx, snapshot.siteId, options.known),
  );
  if (moved) {
    const bytes = leafBytes(sources.leaves);
    const layout = (await readLayout(ctx.blobs, snapshot.siteId)) ?? {
      g: groupCount(bytes),
      bytes,
    };
    await writeLayout(ctx.blobs, snapshot.siteId, { ...layout, index: cut });
  }
  return written;
}

/**
 * The publish path (`SiteGraphStore.writeSnapshotBundle`): the render groups `live` lacks
 * (`writeBundleAlias`), then, past {@link INDEX_WRITE_BYTES}, the index scopes' packs it lacks
 * (#762). Returns the render packs written.
 */
export async function writePublishPacks(
  ctx: PackContext,
  snapshot: PackSnapshot,
  live: string | undefined,
  args: PackBundleArgs,
): Promise<number> {
  const written = await writeBundleAlias(ctx, snapshot, live, args);
  const [known, loaded] = args;
  const leaves = loaded
    ? packSourcesOf(loaded, undefined).leaves
    : await snapshotLeaves(ctx.sql, snapshot.id);
  if (!Array.isArray(leaves) || leafBytes(leaves) < INDEX_WRITE_BYTES) return written;
  const since = live === snapshot.id ? undefined : live;
  await writeScopedIndex(ctx, snapshot, { known, loaded, since });
  return written;
}
