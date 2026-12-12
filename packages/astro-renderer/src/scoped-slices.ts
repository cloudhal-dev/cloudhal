/**
 * #762: a value built per snapshot from a locale scope's packs (a locale's view, the default
 * locale's link table), kept in the isolate's cache per pack. A new snapshot of the same site
 * shares most of its packs with the one before (an edit rewrites one group of one locale), so the
 * value is rebuilt from the previous one's slices and only the packs it does not share are read;
 * the previous value then leaves the cache, so a pack's items are counted once.
 */
import { packCache } from "@cloudhal/core-ts";

/** The items one pack gave, and their size on the heap (#762 A: `sampledHeapBytes`). */
export interface Slice<T> {
  readonly items: readonly T[];
  readonly bytes: number;
}

/** A value's slices by pack id, in the scope's group order. */
export interface Sliced<T> {
  readonly slices: ReadonlyMap<string, Slice<T>>;
  readonly bytes: number;
}

/** The cache key of the latest value built per family (site and kind). */
const latest = new Map<string, string>();

/**
 * The slices of `ids`: the previous value of `family` gives those it has, `read` the rest. The
 * caller caches the value it builds under `key` (`remember`).
 */
export async function slicesOf<T>(
  family: string,
  key: string,
  ids: readonly string[],
  read: (missing: readonly string[]) => Promise<ReadonlyMap<string, Slice<T>>>,
): Promise<Sliced<T>> {
  const prevKey = latest.get(family);
  const prev = prevKey && prevKey !== key ? packCache.getValue<Sliced<T>>(prevKey) : undefined;
  const missing = ids.filter((id) => !prev?.slices.has(id));
  const fresh = missing.length > 0 ? await read(missing) : new Map<string, Slice<T>>();
  const slices = new Map<string, Slice<T>>();
  let bytes = 0;
  for (const id of ids) {
    const slice = prev?.slices.get(id) ?? fresh.get(id);
    if (!slice) throw new Error(`index pack ${id} was not read`);
    slices.set(id, slice);
    bytes += slice.bytes;
  }
  return { slices, bytes };
}

/** Caches `value` under `key` as `family`'s latest, dropping the value it was built from. */
export function remember(family: string, key: string, value: Sliced<unknown>): void {
  const prevKey = latest.get(family);
  if (prevKey && prevKey !== key) packCache.delete(prevKey);
  latest.set(family, key);
  packCache.setValue(key, value, value.bytes);
}

/** Every item of a value, in order. */
export function itemsOf<T>(value: Sliced<T>): T[] {
  const out: T[] = [];
  for (const slice of value.slices.values()) for (const item of slice.items) out.push(item);
  return out;
}
