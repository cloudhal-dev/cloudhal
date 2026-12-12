/**
 * The per-isolate cache of snapshot reads (RFC-0059 2a as amended on 2026-12-12, #674; 2b, #675):
 * raw bytes by key, least recently used first out, at most {@link PACK_CACHE_BYTES} in all.
 *
 * - Render packs are keyed by pack id, index packs by `index:<packId>` and entry bodies by
 *   `body:<hash>` ({@link indexCacheKey}, {@link bodyCacheKey}). Every key names immutable
 *   content (a pack id is the hash of its leaves), so a cached value never goes stale.
 * - One cap for all three: two caches of 16 MiB would take the whole 32 MB cold-heap target.
 * - Bodies go first: past the cap the least recent body is dropped, and a pack only when no body
 *   is left, so a busy entry page cannot push a lazy site's index out.
 * - Raw bytes are kept, never parsed values: each load parses its own copy (no object is shared
 *   between two snapshots' views) and the cap is the heap the cache holds.
 */

/** RFC-0059's cold Site Worker heap is at most 32 MB at 10k posts; the cache keeps half of it. */
export const PACK_CACHE_BYTES = 16 * 1024 * 1024;

/** The cache key of an index pack. */
export const indexCacheKey = (packId: string): string => `index:${packId}`;
/** The cache key of a node body. */
export const bodyCacheKey = (hash: string): string => `body:${hash}`;

const isBody = (key: string): boolean => key.startsWith("body:");

export class PackCache {
  readonly #cap: number;
  /** Packs (render and index), least recent first. */
  readonly #packs = new Map<string, Uint8Array>();
  /** Bodies, least recent first; evicted before any pack. */
  readonly #bodies = new Map<string, Uint8Array>();
  #bytes = 0;

  constructor(cap = PACK_CACHE_BYTES) {
    this.#cap = cap;
  }

  #map(key: string): Map<string, Uint8Array> {
    return isBody(key) ? this.#bodies : this.#packs;
  }

  /** The bytes under `key`, marked as just used; undefined on a miss. */
  get(key: string): Uint8Array | undefined {
    const map = this.#map(key);
    const bytes = map.get(key);
    if (bytes === undefined) return undefined;
    map.delete(key);
    map.set(key, bytes);
    return bytes;
  }

  /** Keeps a value (one larger than the whole cap is not kept), dropping bodies first. */
  set(key: string, bytes: Uint8Array): void {
    if (bytes.byteLength > this.#cap) return;
    const map = this.#map(key);
    const old = map.get(key);
    if (old) {
      map.delete(key);
      this.#bytes -= old.byteLength;
    }
    map.set(key, bytes);
    this.#bytes += bytes.byteLength;
    for (const from of [this.#bodies, this.#packs])
      for (const [k, value] of from) {
        if (this.#bytes <= this.#cap) return;
        if (k === key) continue;
        from.delete(k);
        this.#bytes -= value.byteLength;
      }
  }

  /** Bytes held. */
  get bytes(): number {
    return this.#bytes;
  }

  clear(): void {
    this.#packs.clear();
    this.#bodies.clear();
    this.#bytes = 0;
  }
}

/** The isolate's cache, shared by every store and snapshot in it. */
export const packCache = new PackCache();
