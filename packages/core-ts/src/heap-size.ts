/**
 * #762 (A): what a parsed value holds in a V8 heap, estimated by walking it, so the isolate's
 * pack cache can count a parsed view (a locale's entries, a `routes` or `links` pack) at its
 * parsed size rather than the raw bytes it came from: its cap then bounds the heap.
 *
 * The sizes are V8's with compressed pointers, as workerd runs it: a plain object is a 12-byte
 * header and 4 bytes a property (keys parsed from JSON are shared), an array 24 bytes and 4 an
 * element, a string 16 bytes and a byte a Latin-1 character (two otherwise), a number outside
 * the small-integer range 12; a `Map` or `Set` about 12 bytes an entry. The bench
 * (`bench/lazy-cold.test.ts` in astro-renderer) prints the estimate beside the measured heap.
 * Objects reached twice are counted once. Worker-safe; never throws on cycles.
 */

const OBJECT = 12;
const SLOT = 4;
const ARRAY = 24;
const STRING = 16;
const HEAP_NUMBER = 12;
const ENTRY = 12;
const SMI = 2 ** 30;

/** Whether V8 keeps `s` two bytes a character (any code unit past Latin-1). */
function wide(s: string): boolean {
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 0xff) return true;
  return false;
}

/** One value's estimated heap bytes, objects in `seen` left out (and added to it). */
export function heapBytes(value: unknown, seen: Set<object> = new Set()): number {
  const stack: unknown[] = [value];
  let total = 0;
  while (stack.length > 0) {
    const v = stack.pop();
    if (typeof v === "string") total += STRING + (wide(v) ? 2 * v.length : v.length);
    else if (typeof v === "number")
      total += Number.isInteger(v) && Math.abs(v) < SMI ? 0 : HEAP_NUMBER;
    else if (typeof v === "object" && v !== null && !seen.has(v)) {
      seen.add(v);
      total += containerBytes(v, stack);
    }
  }
  return total;
}

function containerBytes(v: object, stack: unknown[]): number {
  if (ArrayBuffer.isView(v)) return OBJECT + v.byteLength;
  if (Array.isArray(v)) {
    for (const item of v) stack.push(item);
    return ARRAY + SLOT * v.length;
  }
  if (v instanceof Map) {
    for (const [k, item] of v) stack.push(k, item);
    return ARRAY + ENTRY * v.size;
  }
  if (v instanceof Set) {
    for (const item of v) stack.push(item);
    return ARRAY + ENTRY * v.size;
  }
  let n = 0;
  for (const key of Object.keys(v)) {
    stack.push((v as Record<string, unknown>)[key]);
    n++;
  }
  return OBJECT + SLOT * n;
}

/**
 * The estimated heap of `items` and what `extra` adds for each (side data kept by object), from
 * one item in `every` (at least `MIN_SAMPLE`), scaled to all of them: a locale's records are alike
 * enough that a sample is close, and walking every one would cost a cold request its time.
 */
export function sampledHeapBytes<T>(
  items: readonly T[],
  extra: (item: T) => unknown = () => undefined,
  every = 8,
): number {
  if (items.length === 0) return ARRAY;
  const step =
    items.length <= MIN_SAMPLE
      ? 1
      : Math.max(1, Math.min(every, Math.floor(items.length / MIN_SAMPLE)));
  const seen = new Set<object>();
  let sampled = 0;
  let total = 0;
  for (let i = 0; i < items.length; i += step) {
    const item = items[i] as T;
    total += heapBytes(item, seen) + heapBytes(extra(item), seen);
    sampled++;
  }
  return ARRAY + SLOT * items.length + Math.ceil((total * items.length) / sampled);
}

const MIN_SAMPLE = 64;
