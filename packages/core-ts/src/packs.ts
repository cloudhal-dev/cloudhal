/**
 * Render packs (RFC-0059 §2, phase 2a, #674; ADR-0060 decision 4 as amended on 2026-12-12): the
 * bodies a renderer loads, one object per pack group of a snapshot's leaf buckets
 * (`packs-layout.ts`), so a small site loads in one read and a one-node publish writes one group.
 *
 * `packs/<siteId>/<packId>.json` is
 * `{"v":2,"id":…,"leaves":[leafHash,…],"kinds":[…],"refs":[[id,kind,rev,hash],…],"bodies":[…]}`:
 * the group's refs of the {@link PACK_KINDS} kinds. The pack id is the hash of its leaf hashes,
 * so every snapshot holding the same leaves shares the pack. A pack is a cache: `nodes/<hash>.json`
 * stays the source of truth, and a pack whose `v`, `id`, `leaves` or `kinds` does not match, or
 * that is unreadable, counts as missing. Reads go through the isolate's `packCache`.
 *
 * Which leaves a snapshot has, the fallback for a missing group and the publish-time skip are
 * `packs-snapshot.ts`. Old position-cut bundles (`bundles.ts`) are still read for rows without a
 * tree, never written.
 */
import type { NodeRef } from "@cloudhal/core-contracts";
import type { BlobStore } from "@cloudhal/storage";
import { BundleBudgetError, type BundleReadOptions } from "./bundles.ts";
import { BLOB_CONCURRENCY, eachLimited } from "./concurrency.ts";
import { type PackCache, packCache } from "./packs-cache.ts";
import { MAX_PACK_GROUPS, type PackGroup, type PackLeaf } from "./packs-layout.ts";
import type { TreeRef } from "./snapshot-tree.ts";

export {
  bodyCacheKey,
  indexCacheKey,
  PACK_CACHE_BYTES,
  PackCache,
  packCache,
  parsedCacheKey,
  viewCacheKey,
} from "./packs-cache.ts";
export * from "./packs-layout.ts";

/** Where packs live; the sweep (RFC-0059 §4, phase 3a) collects them, not a lifecycle rule. */
export const PACK_PREFIX = "packs/";
/** The pack format; a reader ignores packs of another version. */
export const PACK_VERSION = 2;
/** The node kinds a snapshot renderer loads, and so the kinds a pack holds (#642). */
export const PACK_KINDS: ReadonlySet<NodeRef["kind"]> = new Set<NodeRef["kind"]>([
  "site",
  "page",
  "contentEntry",
  "taxonomy",
  "term",
  "redirect",
  "menu",
  "asset",
]);
/** `kinds` as a pack records it: a pack written for another kind set counts as missing. */
export const PACK_KINDS_TEXT = JSON.stringify([...PACK_KINDS].sort());

const ID = /^[a-z]+_[A-Za-z0-9]{6,32}$/;
const HASH = /^[0-9a-f]{64}$/;

/** The key of pack `packId`; only validated parts reach it. */
export function packKey(siteId: string, packId: string): string {
  if (!ID.test(siteId) || !HASH.test(packId))
    throw new Error(`invalid pack key parts: ${siteId} ${packId}`);
  return `${PACK_PREFIX}${siteId}/${packId}.json`;
}

/** At most this many pack reads for a snapshot of `nodes` refs (one per group, ≤ 256). */
export const packReads = (nodes: number): number => Math.min(MAX_PACK_GROUPS, nodes);

/** Leaves in key order. */
export const byLeafKey = (a: { key: string }, b: { key: string }): number =>
  a.key < b.key ? -1 : a.key > b.key ? 1 : 0;

/** A group with its leaves' refs, to write its pack. */
export interface PackSource {
  readonly id: string;
  readonly leaves: readonly { readonly hash: string; readonly refs: readonly TreeRef[] }[];
}

export interface PackRead {
  /** Bodies by node hash (or what `keep` kept of them). */
  readonly bodies: Map<string, unknown>;
  /** The refs of every pack read (bodies `keep` dropped included), in no set order. */
  readonly refs: NodeRef[];
  /** The leaves of every group whose pack is absent or does not match, in key order. */
  readonly missing: readonly PackLeaf[];
}

export const toRef = (r: readonly unknown[]): NodeRef =>
  ({ id: r[0], kind: r[1], rev: r[2], hash: r[3] }) as NodeRef;

const isPackRef = (r: unknown): r is readonly [string, NodeRef["kind"], number, string] =>
  Array.isArray(r) &&
  r.length === 4 &&
  typeof r[0] === "string" &&
  PACK_KINDS.has(r[1]) &&
  typeof r[2] === "number" &&
  typeof r[3] === "string" &&
  HASH.test(r[3]);

const sameLeaves = (a: unknown, group: PackGroup): boolean =>
  Array.isArray(a) &&
  a.length === group.leaves.length &&
  group.leaves.every((l, i) => a[i] === l.hash);

/** What a pack of one format must carry: its `v` and its `kinds` as written. */
export interface PackFormat {
  readonly v: number;
  readonly kinds: string;
}

const RENDER_FORMAT: PackFormat = { v: PACK_VERSION, kinds: PACK_KINDS_TEXT };

/** Where a kind of pack lives, its key in the isolate's cache and its format. */
export interface PackPlace {
  readonly key: (siteId: string, packId: string) => string;
  readonly cacheKey: (packId: string) => string;
  readonly format: PackFormat;
}

const RENDER_PLACE: PackPlace = { key: packKey, cacheKey: (id) => id, format: RENDER_FORMAT };

/** Options of `readPacks`. */
export type PackGroupReadOptions = BundleReadOptions & {
  readonly cache?: PackCache | undefined;
  /** Index packs (`packs-index.ts`); default: render packs. */
  readonly place?: PackPlace | undefined;
};

/**
 * The pack's refs and bodies, or undefined unless it is a well-formed pack of `group` in `format`
 * (render packs by default; index packs pass their own, `packs-index.ts`).
 */
export function parsePack(
  bytes: Uint8Array,
  group: PackGroup,
  format: PackFormat = RENDER_FORMAT,
): { refs: NodeRef[]; bodies: unknown[] } | undefined {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  const { refs, bodies } = parsed;
  if (
    parsed.v !== format.v ||
    parsed.id !== group.id ||
    !sameLeaves(parsed.leaves, group) ||
    JSON.stringify(parsed.kinds) !== format.kinds ||
    !Array.isArray(refs) ||
    !Array.isArray(bodies) ||
    refs.length !== bodies.length ||
    !refs.every(isPackRef)
  )
    return undefined;
  return { refs: refs.map(toRef), bodies };
}

/** A pack's bytes from the cache (under `id`), else the blob store (undefined: absent or unreadable). */
export async function packBytes(
  blobs: BlobStore,
  key: string,
  id: string,
  cache: PackCache,
): Promise<{ bytes: Uint8Array; cached: boolean } | undefined> {
  const hit = cache.get(id);
  if (hit) return { bytes: hit, cached: true };
  const bytes = await blobs.get(key).catch(() => undefined);
  return bytes ? { bytes, cached: false } : undefined;
}

/**
 * Reads the packs of `groups`, `BLOB_CONCURRENCY` at a time, through `cache`. `maxNodes` is
 * checked against the leaves' ref counts before any read, `maxBytes` (with `spent`, cached packs
 * included) before each pack is parsed; both throw `BundleBudgetError`. The leaves of a missing,
 * unreadable or mismatching pack are reported in `missing`.
 */
export async function readPacks(
  blobs: BlobStore,
  siteId: string,
  groups: readonly PackGroup[],
  options: PackGroupReadOptions = {},
): Promise<PackRead> {
  const { maxBytes, maxNodes, keep } = options;
  const place = options.place ?? RENDER_PLACE;
  const cache = options.cache ?? packCache;
  const spent = options.spent ?? { bytes: 0 };
  const total = groups.reduce((n, g) => n + g.leaves.reduce((m, l) => m + l.count, 0), 0);
  if (maxNodes !== undefined && total > maxNodes)
    throw new BundleBudgetError(`${total} nodes (more than ${maxNodes})`);
  const bodies = new Map<string, unknown>();
  const refs: NodeRef[] = [];
  const missing: PackLeaf[] = [];
  await eachLimited(groups, BLOB_CONCURRENCY, async (group) => {
    const cacheKey = place.cacheKey(group.id);
    const got = await packBytes(blobs, place.key(siteId, group.id), cacheKey, cache);
    spent.bytes += got?.bytes.byteLength ?? 0;
    if (maxBytes !== undefined && spent.bytes > maxBytes)
      throw new BundleBudgetError(`more than ${maxBytes} bytes of bodies`);
    const pack = got && parsePack(got.bytes, group, place.format);
    if (!got || !pack) {
      missing.push(...group.leaves);
      return;
    }
    if (!got.cached) cache.set(cacheKey, got.bytes);
    refs.push(...pack.refs);
    for (const [i, ref] of pack.refs.entries()) {
      const kept = keep ? keep(pack.bodies[i], ref) : pack.bodies[i];
      if (kept !== undefined) bodies.set(ref.hash, kept);
    }
  });
  missing.sort(byLeafKey);
  return { bodies, refs, missing };
}

/** A pack's bytes in `format`: the group's id and leaf hashes, then `refs` and their body texts. */
export function encodePack(
  format: PackFormat,
  source: { readonly id: string; readonly leaves: readonly { readonly hash: string }[] },
  refs: readonly NodeRef[],
  texts: readonly string[],
): Uint8Array {
  const head = `{"v":${format.v},"id":${JSON.stringify(source.id)},"leaves":${JSON.stringify(source.leaves.map((l) => l.hash))},"kinds":${format.kinds}`;
  const refsText = JSON.stringify(refs.map((r) => [r.id, r.kind, r.rev, r.hash]));
  return new TextEncoder().encode(`${head},"refs":${refsText},"bodies":[${texts.join(",")}]}`);
}

/** A source's refs of the loaded kinds, in leaf order. */
export const packRefs = (source: PackSource): NodeRef[] =>
  source.leaves
    .flatMap((l) => l.refs)
    .filter((r) => PACK_KINDS.has(r[1]))
    .map((r) => toRef(r));

/**
 * Writes one pack per source, `BLOB_CONCURRENCY` at a time. `body` returns a node's stored body as
 * JSON text (what `nodes/<hash>.json` holds), spliced in as it is. Returns the number written.
 */
export async function writePacks(
  blobs: BlobStore,
  siteId: string,
  sources: readonly PackSource[],
  body: (ref: NodeRef) => Promise<string>,
): Promise<number> {
  await eachLimited(sources, BLOB_CONCURRENCY, async (source) => {
    const refs = packRefs(source);
    const texts: string[] = [];
    for (const ref of refs) texts.push(await body(ref));
    await blobs.put(packKey(siteId, source.id), encodePack(RENDER_FORMAT, source, refs, texts), {
      contentType: "application/json",
    });
  });
  return sources.length;
}
