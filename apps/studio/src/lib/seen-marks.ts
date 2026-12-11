/**
 * "Changed since your last visit" (RFC-0058 phase E4, the decision on #538): what a person last saw
 * of an entry or page, kept in this browser only and compared by content hash, never by time. A
 * person in a live room sees steps before the checkpoint stamps them, so a time baseline would flag
 * blocks they already watched change.
 *
 * - `buildMarker` reads a node into a marker `{rev, updatedAt, parts}`: body block id → the first
 *   12 hex characters of `BodyBlock.hash`; `title`, `summary`, `fields.<key>` → `valueHash`
 *   (`./live-hash.ts`); a page's section id → the first 12 hex characters of the section's
 *   `valueHash`, plus `p:title` and `p:seo`. An entry whose body has no block index has `body`.
 *   A page's marker also has `page` (phase E6, optional; markers written before it have none):
 *   what names each section once it is gone, its rich-text sections' block hashes and its SEO by
 *   key, so the page editor can name removed sections and mark blocks and SEO fields.
 * - `diffMarker` names the parts changed, added and removed since, and who changed a body block
 *   (its `by`) when that is not the person looking.
 * - `seenStore` keeps markers per person, site and node in `localStorage` (or what a test passes):
 *   at most `SEEN_CAP` nodes per site, the least recently written dropped first. Storage is a
 *   convenience: a missing, full or throwing one means no marker, never an error.
 *
 * A body of more than `BIG_BODY` blocks keeps no block hashes: its blocks count as changed when
 * their `at` is after the marker's `updatedAt` (`bodyByTime`).
 */
import type { Actor, BodyBlock, ContentEntry, Page } from "@cloudhal/core-contracts";
import { valueHash } from "./live-hash.ts";
import { type PageDetail, pageDetail, readPageDetail } from "./seen-page.ts";

export type { PageDetail, SeenSectionName } from "./seen-page.ts";

/** The stored format; a marker or index of another `v` is dropped. */
export const SEEN_VERSION = 1;
/** Nodes remembered per person and site. */
export const SEEN_CAP = 300;
/** Above this many blocks a body is compared by time (`bodyByTime`). */
export const BIG_BODY = 1_000;
/** Hex characters kept of a block's or section's hash. */
const SHORT = 12;

export type SeenNode = ContentEntry | Page;
export type SeenKind = "entry" | "page";

export interface SeenMarker {
  rev: number;
  updatedAt: string;
  /** Part → hash (see the module comment). */
  parts: Record<string, string>;
  /** The body was too big for block hashes: its blocks are compared by `at` against `updatedAt`. */
  bodyByTime?: true;
  /** A page's details (phase E6): section names, rich-text block hashes, SEO by key. */
  page?: PageDetail;
}

export interface SeenDiff {
  changed: string[];
  added: string[];
  removed: string[];
  /** Body block id → who last changed it, for changed and added blocks not changed by `self`. */
  by: Record<string, Actor>;
  /** Blocks were judged by time (a big body then or now): `removed` holds no blocks. */
  byTime: boolean;
}

const isPage = (node: SeenNode): node is Page => "sections" in node;

/** Which list or room a node belongs to. */
export const kindOf = (node: SeenNode): SeenKind => (isPage(node) ? "page" : "entry");

const short = async (value: unknown) => (await valueHash(value)).slice(0, SHORT);

function blocksOf(node: SeenNode): readonly BodyBlock[] | undefined {
  return isPage(node) ? undefined : node.body.blocks;
}

async function entryParts(entry: ContentEntry, big: boolean): Promise<Record<string, string>> {
  const parts: Record<string, string> = {
    title: await valueHash(entry.title),
    summary: await valueHash(entry.summary ?? null),
  };
  for (const key of Object.keys(entry.fields).sort()) {
    const value = entry.fields[key];
    if (value !== undefined) parts[`fields.${key}`] = await valueHash(value);
  }
  const blocks = entry.body.blocks;
  if (!blocks) parts.body = await valueHash(entry.body.value);
  else if (!big) for (const b of blocks) parts[b.id] = b.hash.slice(0, SHORT);
  return parts;
}

async function pageParts(page: Page): Promise<Record<string, string>> {
  const parts: Record<string, string> = {
    "p:title": await valueHash(page.title),
    "p:seo": await valueHash(page.seo ?? null),
  };
  for (const section of page.sections) parts[section.id] = await short(section);
  return parts;
}

/** What the person sees of `node` now. */
export async function buildMarker(node: SeenNode): Promise<SeenMarker> {
  const big = (blocksOf(node)?.length ?? 0) > BIG_BODY;
  const parts = isPage(node) ? await pageParts(node) : await entryParts(node, big);
  const marker: SeenMarker = { rev: node.rev, updatedAt: node.updatedAt, parts };
  if (big) marker.bodyByTime = true;
  if (isPage(node)) marker.page = await pageDetail(node, BIG_BODY);
  return marker;
}

/** An entry's parts that are not body blocks (block ids are `blk_…`, RFC-0014). */
const ENTRY_FIELDS = new Set(["title", "summary", "body"]);
const isEntryField = (part: string) => ENTRY_FIELDS.has(part) || part.startsWith("fields.");

/** What changed in `node` since `marker`; `self` is the person looking (their blocks are not "by"). */
export async function diffMarker(
  marker: SeenMarker,
  node: SeenNode,
  self?: string,
): Promise<SeenDiff> {
  const now = await buildMarker(node);
  const byTime = marker.bodyByTime === true || now.bodyByTime === true;
  const diff: SeenDiff = { changed: [], added: [], removed: [], by: {}, byTime };
  // Block parts are left out on both sides when the body is judged by time.
  const counts = (part: string) => !byTime || isEntryField(part);
  for (const [part, hash] of Object.entries(now.parts)) {
    if (!counts(part)) continue;
    if (!Object.hasOwn(marker.parts, part)) diff.added.push(part);
    else if (marker.parts[part] !== hash) diff.changed.push(part);
  }
  for (const part of Object.keys(marker.parts))
    if (!Object.hasOwn(now.parts, part) && counts(part)) diff.removed.push(part);
  const blocks = blocksOf(node) ?? [];
  if (byTime)
    for (const b of blocks)
      if (b.at !== undefined && b.at > marker.updatedAt) diff.changed.push(b.id);
  const touched = new Set([...diff.changed, ...diff.added]);
  for (const b of blocks)
    if (touched.has(b.id) && b.by !== undefined && b.by.id !== self) diff.by[b.id] = b.by;
  return diff;
}

// ---- Storage ----

/** The part of `Storage` the store uses; tests pass their own. */
export type SeenStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** A site's index: node key → its marker's `rev` and when it was last written (ms). */
type Index = Record<string, { r: number; u: number }>;

/** Every key the store writes starts with this (`<prefix><person>.<site>[.<kind>:<id>]`). */
export const SEEN_PREFIX = "cloudhal.studio.seen.";
const nodeKey = (kind: SeenKind, id: string) => `${kind}:${id}`;

/** `window.localStorage`, or none when it is missing or throws (some private modes). */
export function browserStorage(): SeenStorage | undefined {
  try {
    return globalThis.localStorage ?? undefined;
  } catch {
    return undefined;
  }
}

// One parsed index shared by every reader: a list's rows read the same string.
let lastRaw: string | undefined;
let lastIndex: Index = {};

function parseIndex(raw: string | null): Index {
  if (raw === null) return {};
  if (raw === lastRaw) return lastIndex;
  let index: Index = {};
  try {
    const doc = JSON.parse(raw) as { v?: unknown; n?: unknown };
    if (doc.v === SEEN_VERSION && doc.n && typeof doc.n === "object") index = doc.n as Index;
  } catch {
    // A broken index is an empty one; the next write replaces it.
  }
  lastRaw = raw;
  lastIndex = index;
  return index;
}

function isMarker(m: unknown): m is SeenMarker & { v: number } {
  const o = m as Partial<SeenMarker> & { v?: unknown };
  return (
    o !== null &&
    typeof o === "object" &&
    o.v === SEEN_VERSION &&
    typeof o.rev === "number" &&
    typeof o.updatedAt === "string" &&
    o.parts !== null &&
    typeof o.parts === "object"
  );
}

export interface SeenStore {
  /** The `rev` of the node's marker, without reading the marker (the lists). */
  revOf(kind: SeenKind, id: string): number | undefined;
  /** When the node's marker was last written (ms), or undefined (the editors' "since when"). */
  seenAt(kind: SeenKind, id: string): number | undefined;
  /** The node's marker, or undefined. */
  read(kind: SeenKind, id: string): SeenMarker | undefined;
  /** Keeps the marker (and drops the least recently written beyond the cap); false if not kept. */
  write(kind: SeenKind, id: string, marker: SeenMarker): boolean;
  /** Forgets the node. */
  forget(kind: SeenKind, id: string): void;
}

export interface SeenStoreOptions {
  /** Defaults to `SEEN_CAP`. */
  cap?: number;
  /** Defaults to `Date.now`. */
  now?: () => number;
}

const NONE: SeenStore = {
  revOf: () => undefined,
  seenAt: () => undefined,
  read: () => undefined,
  write: () => false,
  forget: () => {},
};

/** Markers of `person` on `siteId` in `storage` (none without a storage). */
export function seenStore(
  storage: SeenStorage | undefined,
  person: string,
  siteId: string,
  options: SeenStoreOptions = {},
): SeenStore {
  if (!storage) return NONE;
  const cap = options.cap ?? SEEN_CAP;
  const now = options.now ?? Date.now;
  const indexKey = `${SEEN_PREFIX}${person}.${siteId}`;
  const markerKey = (key: string) => `${indexKey}.${key}`;
  const get = (key: string): string | null => {
    try {
      return storage.getItem(key);
    } catch {
      return null;
    }
  };
  const remove = (key: string) => {
    try {
      storage.removeItem(key);
    } catch {
      // Nothing more to do.
    }
  };
  const set = (key: string, value: string): boolean => {
    try {
      storage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  };
  const index = () => parseIndex(get(indexKey));
  const saveIndex = (n: Index) => set(indexKey, JSON.stringify({ v: SEEN_VERSION, n }));
  /** Drops the oldest nodes until `keep` remain. */
  const trim = (n: Index, keep: number): Index => {
    const order = Object.entries(n).sort((a, b) => a[1].u - b[1].u);
    const out: Index = { ...n };
    for (const [key] of order.slice(0, Math.max(0, order.length - keep))) {
      delete out[key];
      remove(markerKey(key));
    }
    return out;
  };
  return {
    revOf: (kind, id) => index()[nodeKey(kind, id)]?.r,
    seenAt: (kind, id) => index()[nodeKey(kind, id)]?.u,
    read(kind, id) {
      const raw = get(markerKey(nodeKey(kind, id)));
      if (raw === null) return undefined;
      try {
        const m: unknown = JSON.parse(raw);
        if (!isMarker(m)) return undefined;
        const page = readPageDetail(m.page);
        return {
          rev: m.rev,
          updatedAt: m.updatedAt,
          parts: m.parts,
          ...(m.bodyByTime ? { bodyByTime: true } : {}),
          ...(page ? { page } : {}),
        };
      } catch {
        return undefined;
      }
    },
    write(kind, id, marker) {
      const key = nodeKey(kind, id);
      const text = JSON.stringify({ v: SEEN_VERSION, ...marker });
      let n: Index = { ...index(), [key]: { r: marker.rev, u: now() } };
      if (Object.keys(n).length > cap) n = trim(n, cap);
      // A full storage: make room once by dropping the older half, then give up.
      if (!set(markerKey(key), text)) {
        n = trim(n, Math.floor(Object.keys(n).length / 2));
        if (!set(markerKey(key), text)) {
          remove(markerKey(key));
          const { [key]: _gone, ...rest } = n;
          saveIndex(rest);
          return false;
        }
        n[key] = { r: marker.rev, u: now() };
      }
      if (saveIndex(n)) return true;
      remove(markerKey(key));
      return false;
    },
    forget(kind, id) {
      const key = nodeKey(kind, id);
      remove(markerKey(key));
      const { [key]: _gone, ...rest } = index();
      saveIndex(rest);
    },
  };
}
