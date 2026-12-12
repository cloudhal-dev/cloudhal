/**
 * The per-isolate cache of snapshot reads (RFC-0059 2a as amended on 2026-12-12, #674; 2b, #675;
 * #762): raw bytes by key, least recently used first out, at most {@link PACK_CACHE_BYTES} in all.
 *
 * - Render packs are keyed by pack id, index packs by `index:<packId>` and entry bodies by
 *   `body:<hash>` ({@link indexCacheKey}, {@link bodyCacheKey}). Every key names immutable
 *   content (a pack id is the hash of its leaves or of its items), so a cached value never goes
 *   stale.
 * - One cap for all of them: two caches of 16 MiB would take the whole 32 MB cold-heap target.
 * - Bodies go first: past the cap the least recent body is dropped, and a pack only when no body
 *   is left, so a busy entry page cannot push a lazy site's index out.
 * - Packs are kept as raw bytes, never parsed values: each load parses its own copy (no object is
 *   shared between two snapshots' views).
 * - #762: one parsed value per snapshot and locale (a locale's view, `view:<snapshot>:<locale>`)
 *   is an entry too, counted by the raw bytes it was parsed from and evicted with the packs, so an
 *   isolate that serves every locale of a large site stays within the cap.
 */

/** RFC-0059's cold Site Worker heap is at most 32 MB at 10k posts; the cache keeps half of it. */
export const PACK_CACHE_BYTES = 16 * 1024 * 1024;

/** The cache key of an index pack. */
export const indexCacheKey = (packId: string): string => `index:${packId}`;
/** The cache key of a node body. */
export const bodyCacheKey = (hash: string): string => `body:${hash}`;
/** The cache key of a parsed view of one snapshot in one locale (#762). */
/** #762: a scope pack parsed (`routes`, `links`, one locale pack), counted at its parsed size. */
export const parsedCacheKey = (packId: string): string => `parsed:${packId}`;

export const viewCacheKey = (snapshotId: string, locale: string): string =>
  `view:${snapshotId}:${locale}`;

const isBody = (key: string): boolean => key.startsWith("body:");

/** A parsed value and the bytes it counts as. */
interface Parsed {
  readonly value: unknown;
  readonly bytes: number;
}

type Held = Uint8Array | Parsed;

const sizeOf = (held: Held): number => (held instanceof Uint8Array ? held.byteLength : held.bytes);

export class PackCache {
  readonly #cap: number;
  /** Packs (render and index) and parsed views, least recent first. */
  readonly #packs = new Map<string, Held>();
  /** Bodies, least recent first; evicted before any pack. */
  readonly #bodies = new Map<string, Held>();
  #bytes = 0;

  constructor(cap = PACK_CACHE_BYTES) {
    this.#cap = cap;
  }

  #map(key: string): Map<string, Held> {
    return isBody(key) ? this.#bodies : this.#packs;
  }

  #take(key: string): Held | undefined {
    const map = this.#map(key);
    const held = map.get(key);
    if (held === undefined) return undefined;
    map.delete(key);
    map.set(key, held);
    return held;
  }

  /** The bytes under `key`, marked as just used; undefined on a miss. */
  get(key: string): Uint8Array | undefined {
    const held = this.#take(key);
    return held instanceof Uint8Array ? held : undefined;
  }

  /** The parsed value under `key` (`setValue`), marked as just used; undefined on a miss. */
  getValue<T>(key: string): T | undefined {
    const held = this.#take(key);
    return held === undefined || held instanceof Uint8Array ? undefined : (held.value as T);
  }

  /** Keeps a value (one larger than the whole cap is not kept), dropping bodies first. */
  set(key: string, bytes: Uint8Array): void {
    this.#keep(key, bytes);
  }

  /** Keeps a parsed value counted as `bytes` (#762's locale views), evicted like a pack. */
  setValue(key: string, value: unknown, bytes: number): void {
    this.#keep(key, { value, bytes });
  }

  #keep(key: string, held: Held): void {
    const size = sizeOf(held);
    if (size > this.#cap) return;
    const map = this.#map(key);
    const old = map.get(key);
    if (old) {
      map.delete(key);
      this.#bytes -= sizeOf(old);
    }
    map.set(key, held);
    this.#bytes += size;
    for (const from of [this.#bodies, this.#packs])
      for (const [k, value] of from) {
        if (this.#bytes <= this.#cap) return;
        if (k === key) continue;
        from.delete(k);
        this.#bytes -= sizeOf(value);
      }
  }

  /** Forgets `key` (a view a newer one was built from, #762). */
  delete(key: string): void {
    const map = this.#map(key);
    const held = map.get(key);
    if (held === undefined) return;
    map.delete(key);
    this.#bytes -= sizeOf(held);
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
