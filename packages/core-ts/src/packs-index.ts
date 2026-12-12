/**
 * Index packs (RFC-0059 §3, phase 2b, #675; ADR-0060's 2b amendment): what a Site Worker loads for
 * a snapshot past {@link LAZY_BODY_BYTES} of bodies instead of its render packs.
 *
 * - One index pack per index group, `index/<siteId>/<packId>.json`, cut like render packs
 *   (`packs-layout.ts`) but with its own count Gᵢ, sized from {@link indexBytes} and kept in the
 *   layout pointer as `index: {g, bytes}` under the same hysteresis. One pack per bucket would
 *   repeat the read count 2a rejected.
 * - The pack is `{"v":1,"id":…,"leaves":[…],"kinds":[…],"refs":[…],"bodies":[…]}` like a render
 *   pack (its id is the hash of its leaf hashes): the small kinds (site, pages, taxonomies,
 *   terms, redirects, menus, assets) as full bodies, each content entry as its record
 *   (`entry-record.ts`). A pack of another `v` or `kinds`, or that does not parse, is missing.
 * - Reads go through the isolate's cache under `index:<packId>`; entry bodies are read by hash
 *   (`packs-bodies.ts`). Which groups a snapshot has, the rebuild of a missing group from the
 *   render packs and the publish-time write are `packs-index-snapshot.ts`.
 */
import type { NodeRef } from "@cloudhal/core-contracts";
import type { BlobStore } from "@cloudhal/storage";
import { BLOB_CONCURRENCY, eachLimited } from "./concurrency.ts";
import { type EntryRecord, entryRecord } from "./entry-record.ts";
import {
  encodePack,
  PACK_KINDS_TEXT,
  type PackFormat,
  type PackPlace,
  type PackSource,
  packRefs,
} from "./packs.ts";
import { indexCacheKey } from "./packs-cache.ts";
import type { PackLeaf } from "./packs-layout.ts";

/** RFC-0059 decision 5: past this many bytes of bodies (the manifest's), entries load lazily. */
export const LAZY_BODY_BYTES = 8 * 1024 * 1024;
/** A publish writes index packs once the site is past this, so they exist before it is lazy. */
export const INDEX_WRITE_BYTES = LAZY_BODY_BYTES * 0.75;
/** Where index packs live; the sweep (phase 3a) collects them, as it does packs. */
export const INDEX_PREFIX = "index/";
/** The index pack format (and so the record rule's version); a reader ignores other versions. */
export const INDEX_VERSION = 1;
/**
 * What a node is counted at when Gᵢ is sized from a tree's leaves (no body is read): its own bytes
 * up to this, about a record and a half.
 */
export const RECORD_ESTIMATE_BYTES = 512;

const ID = /^[a-z]+_[A-Za-z0-9]{6,32}$/;
const HASH = /^[0-9a-f]{64}$/;

/** The key of index pack `packId`; only validated parts reach it. */
export function indexKey(siteId: string, packId: string): string {
  if (!ID.test(siteId) || !HASH.test(packId))
    throw new Error(`invalid index key parts: ${siteId} ${packId}`);
  return `${INDEX_PREFIX}${siteId}/${packId}.json`;
}

const INDEX_FORMAT: PackFormat = { v: INDEX_VERSION, kinds: PACK_KINDS_TEXT };

/** Index packs for `readPacks` (`place`). */
export const INDEX_PLACE: PackPlace = {
  key: indexKey,
  cacheKey: indexCacheKey,
  format: INDEX_FORMAT,
};

/** The index bytes Gᵢ is sized from: every leaf's bytes, at most `RECORD_ESTIMATE_BYTES` a node. */
export const indexBytes = (leaves: readonly Pick<PackLeaf, "count" | "bytes">[]): number =>
  leaves.reduce((n, l) => n + Math.min(l.bytes, l.count * RECORD_ESTIMATE_BYTES), 0);

/** A loaded body as an index pack holds it: an entry's record, any other kind as it is. */
export function indexBody(body: unknown, ref: Pick<NodeRef, "kind">): unknown {
  return ref.kind === "contentEntry"
    ? entryRecord(body as Parameters<typeof entryRecord>[0])
    : body;
}

/** A stored body's text as an index pack holds it (other kinds are spliced in as they are). */
export const indexText = (text: string, ref: Pick<NodeRef, "kind">): string =>
  ref.kind === "contentEntry" ? JSON.stringify(indexBody(JSON.parse(text), ref)) : text;

/** An index pack's bytes from its refs and their bodies' texts as `indexText` gives them. */
export const encodeIndexPack = (
  source: { readonly id: string; readonly leaves: readonly { readonly hash: string }[] },
  refs: readonly NodeRef[],
  texts: readonly string[],
): Uint8Array => encodePack(INDEX_FORMAT, source, refs, texts);

/**
 * Writes one index pack per source, `BLOB_CONCURRENCY` at a time. `body` returns a node's stored
 * body as JSON text (what `nodes/<hash>.json` holds). Returns the number written.
 */
export async function writeIndexPacks(
  blobs: BlobStore,
  siteId: string,
  sources: readonly PackSource[],
  body: (ref: NodeRef) => Promise<string>,
): Promise<number> {
  await eachLimited(sources, BLOB_CONCURRENCY, async (source) => {
    const refs = packRefs(source);
    const texts: string[] = [];
    for (const ref of refs) texts.push(indexText(await body(ref), ref));
    await putIndexPack(blobs, siteId, source.id, encodeIndexPack(source, refs, texts));
  });
  return sources.length;
}

/** Writes one index pack's bytes (a rebuilt group, written after the response). */
export function putIndexPack(
  blobs: BlobStore,
  siteId: string,
  packId: string,
  bytes: Uint8Array,
): Promise<void> {
  return blobs.put(indexKey(siteId, packId), bytes, { contentType: "application/json" });
}

export type { EntryRecord };
