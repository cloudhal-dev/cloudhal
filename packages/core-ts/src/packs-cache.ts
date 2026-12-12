/**
 * The per-isolate cache of render packs (RFC-0059 2a as amended on 2026-12-12, #674): a pack's
 * bytes by pack id, least recently used first out, at most {@link PACK_CACHE_BYTES}. A pack id is
 * the hash of its leaves, so a cached pack never goes stale; a render after one edit fetches only
 * the groups that changed. Raw bytes are kept, never parsed bodies: each load parses its own copy
 * (no object is shared between two snapshots' views) and the cap is the heap the cache holds.
 */

/** RFC-0059's cold Site Worker heap is at most 32 MB at 10k posts; the cache keeps half of it. */
export const PACK_CACHE_BYTES = 16 * 1024 * 1024;

export class PackCache {
  readonly #cap: number;
  readonly #packs = new Map<string, Uint8Array>();
  #bytes = 0;

  constructor(cap = PACK_CACHE_BYTES) {
    this.#cap = cap;
  }

  /** The pack's bytes, marked as just used; undefined on a miss. */
  get(id: string): Uint8Array | undefined {
    const bytes = this.#packs.get(id);
    if (bytes === undefined) return undefined;
    this.#packs.delete(id);
    this.#packs.set(id, bytes);
    return bytes;
  }

  /** Keeps a pack (one larger than the whole cap is not kept), dropping the least recent first. */
  set(id: string, bytes: Uint8Array): void {
    if (bytes.byteLength > this.#cap) return;
    const old = this.#packs.get(id);
    if (old) {
      this.#packs.delete(id);
      this.#bytes -= old.byteLength;
    }
    this.#packs.set(id, bytes);
    this.#bytes += bytes.byteLength;
    for (const [key, value] of this.#packs) {
      if (this.#bytes <= this.#cap) break;
      this.#packs.delete(key);
      this.#bytes -= value.byteLength;
    }
  }

  /** Bytes held. */
  get bytes(): number {
    return this.#bytes;
  }

  clear(): void {
    this.#packs.clear();
    this.#bytes = 0;
  }
}

/** The isolate's cache, shared by every store and snapshot in it. */
export const packCache = new PackCache();
