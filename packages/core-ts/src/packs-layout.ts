/**
 * How a site's render packs are cut (RFC-0059 2a as amended on 2026-12-12, ADR-0060, #674): G
 * pack groups, a power of two in 1…256, each holding a fixed key range of leaf buckets.
 *
 * - G is picked from the tree's total body bytes so that a group averages about
 *   {@link PACK_TARGET_BYTES}: `clamp(nextPow2(ceil(bytes / TARGET)), 1, 256)`.
 * - A bucket's group is the top log2(G) bits of its key's first byte.
 * - A group's pack id is the SHA-256 of its leaf hashes in key order, so packs stay
 *   content-addressed and every snapshot holding the same leaves in a group shares the pack.
 * - Hysteresis: G changes only when the bytes leave [0.5×, 2×] of the size it was picked at. A new
 *   G means every pack is written again.
 * - G and the size it was picked at live in a small pointer, `packs/<siteId>/groups.json`, which a
 *   reader fetches beside its D1 read of the tree (no extra D1 read, no extra round).
 * - RFC-0059 2b (#675): the same pointer holds the index packs' own count Gᵢ and the size it was
 *   picked at, as `index: {g, bytes}` (`packs-index.ts`); still `v: 1`, and readers without it
 *   ignore it.
 * - #762: `index` also holds a cut per index scope, `base`, `routes`, `links` and `locales: {<locale>: …}`
 *   (`index-scopes.ts`), each with the same hysteresis. A pointer whose `index` has `locales` is
 *   read in scopes; one without is read as 2b's `v: 1` packs.
 */
import type { BlobStore } from "@cloudhal/storage";
import { sha256Hex } from "./hash.ts";

/**
 * Body bytes a pack group averages. Measured on workerd at 161, 3,000 and 10,000 nodes against
 * 256 KiB (#674): 512 KiB keeps a 3,000-node site's cold load at three rounds of six reads.
 */
export const PACK_TARGET_BYTES = 512 * 1024;
/** At most this many groups (one per top-level bucket). */
export const MAX_PACK_GROUPS = 256;

/** A leaf bucket of a snapshot's tree: key, hash, refs (every kind) and body bytes. */
export interface PackLeaf {
  readonly key: string;
  readonly hash: string;
  readonly count: number;
  readonly bytes: number;
}

/** A group of leaves and its pack id. */
export interface PackGroup {
  readonly id: string;
  readonly leaves: readonly PackLeaf[];
}

/** A count of groups and the bytes it was picked at. */
export interface GroupCut {
  readonly g: number;
  readonly bytes: number;
}

/** 2b's index cut, and #762's cut per scope (present once the site's index is written in scopes). */
export interface IndexCut extends GroupCut {
  readonly base?: GroupCut | undefined;
  readonly routes?: GroupCut | undefined;
  /** The `links` scope's cut (a multi-locale site only). */
  readonly links?: GroupCut | undefined;
  readonly locales?: Readonly<Record<string, GroupCut>> | undefined;
}

/** The site's cut: G, the total body bytes G was picked at, and the index packs' cut (2b). */
export interface PackLayout extends GroupCut {
  readonly index?: IndexCut | undefined;
}

const ID = /^[a-z]+_[A-Za-z0-9]{6,32}$/;

/** The number of groups for `bytes` of bodies. */
export function groupCount(bytes: number, target = PACK_TARGET_BYTES): number {
  const want = Math.max(1, Math.ceil(bytes / target));
  let g = 1;
  while (g < want && g < MAX_PACK_GROUPS) g *= 2;
  return g;
}

/** The group of the bucket under `key` (2 or 4 hex characters) when there are `g` groups. */
export function groupOf(key: string, g: number): number {
  const bits = Math.log2(g);
  return bits === 0 ? 0 : Number.parseInt(key.slice(0, 2), 16) >> (8 - bits);
}

/** `leaves` (in key order) cut into `g` groups; empty groups are left out. */
export async function packGroups(leaves: readonly PackLeaf[], g: number): Promise<PackGroup[]> {
  const byGroup = new Map<number, PackLeaf[]>();
  for (const leaf of leaves) {
    const n = groupOf(leaf.key, g);
    const list = byGroup.get(n) ?? [];
    list.push(leaf);
    byGroup.set(n, list);
  }
  return Promise.all(
    [...byGroup.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(async ([, list]) => ({
        id: await sha256Hex(list.map((l) => l.hash).join("\n")),
        leaves: list,
      })),
  );
}

/** Whether `bytes` stays within [0.5×, 2×] of the size `cut` was picked at. */
const holds = (cut: GroupCut, bytes: number): boolean =>
  bytes >= cut.bytes / 2 && bytes <= cut.bytes * 2;

/**
 * The layout a publish keeps or moves to for `bytes`; `moved` when the pointer must be written.
 * The index cut is kept as it is (`nextIndexCut` moves it).
 */
export function nextLayout(
  current: PackLayout | undefined,
  bytes: number,
): { layout: PackLayout; moved: boolean } {
  if (current && holds(current, bytes)) return { layout: current, moved: false };
  const index = current?.index;
  return { layout: { g: groupCount(bytes), bytes, ...(index ? { index } : {}) }, moved: true };
}

/** The index cut a publish keeps or moves to for `bytes` of index (the same hysteresis). */
export function nextIndexCut(
  current: GroupCut | undefined,
  bytes: number,
): { cut: GroupCut; moved: boolean } {
  if (current && holds(current, bytes)) return { cut: current, moved: false };
  return { cut: { g: groupCount(bytes), bytes }, moved: true };
}

/** Where the site's layout pointer lives. */
export function layoutKey(siteId: string): string {
  if (!ID.test(siteId)) throw new Error(`invalid site id ${siteId}`);
  return `packs/${siteId}/groups.json`;
}

const isGroupCount = (g: unknown): g is number =>
  typeof g === "number" &&
  Number.isInteger(g) &&
  g >= 1 &&
  g <= MAX_PACK_GROUPS &&
  (g & (g - 1)) === 0;

const isCut = (c: unknown): c is GroupCut =>
  typeof c === "object" &&
  c !== null &&
  isGroupCount((c as GroupCut).g) &&
  typeof (c as GroupCut).bytes === "number";

/** A locale as a scope name: a BCP 47 tag's characters, short (linear: anchored, no overlap). */
export const SCOPE_LOCALE = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8}){0,4}$/;

const cutOf = (c: GroupCut): GroupCut => ({ g: c.g, bytes: c.bytes });

/** The scope cuts of a parsed `index`, dropping any that do not read as a cut. */
function scopeCuts(index: Record<string, unknown>): Omit<IndexCut, "g" | "bytes"> {
  const raw = index.locales;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const locales: Record<string, GroupCut> = {};
  for (const [locale, cut] of Object.entries(raw))
    if (SCOPE_LOCALE.test(locale) && isCut(cut)) locales[locale] = cutOf(cut);
  return {
    locales,
    ...(isCut(index.base) ? { base: cutOf(index.base) } : {}),
    ...(isCut(index.routes) ? { routes: cutOf(index.routes) } : {}),
    ...(isCut(index.links) ? { links: cutOf(index.links) } : {}),
  };
}

/** `index` as the pointer stores it. */
function indexJson(index: IndexCut): Record<string, unknown> {
  return {
    g: index.g,
    bytes: index.bytes,
    ...(index.base ? { base: cutOf(index.base) } : {}),
    ...(index.routes ? { routes: cutOf(index.routes) } : {}),
    ...(index.links ? { links: cutOf(index.links) } : {}),
    ...(index.locales
      ? {
          locales: Object.fromEntries(
            Object.entries(index.locales).map(([l, c]) => [l, cutOf(c)] as const),
          ),
        }
      : {}),
  };
}

/** The site's layout pointer; undefined when absent or unreadable (a bad `index` is dropped). */
export async function readLayout(
  blobs: BlobStore,
  siteId: string,
): Promise<PackLayout | undefined> {
  try {
    const bytes = await blobs.get(layoutKey(siteId));
    if (!bytes) return undefined;
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
    if (parsed.v !== 1 || !isCut(parsed)) return undefined;
    const index = isCut(parsed.index)
      ? { ...cutOf(parsed.index), ...scopeCuts(parsed.index as unknown as Record<string, unknown>) }
      : undefined;
    return { g: parsed.g, bytes: parsed.bytes, ...(index ? { index } : {}) };
  } catch {
    return undefined;
  }
}

export async function writeLayout(
  blobs: BlobStore,
  siteId: string,
  layout: PackLayout,
): Promise<void> {
  const index = layout.index && indexJson(layout.index);
  const text = JSON.stringify({
    v: 1,
    g: layout.g,
    bytes: layout.bytes,
    ...(index ? { index } : {}),
  });
  await blobs.put(layoutKey(siteId), new TextEncoder().encode(text), {
    contentType: "application/json",
  });
}
