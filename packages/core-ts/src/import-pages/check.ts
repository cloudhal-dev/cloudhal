/**
 * The shapes of what an import in pages is sent (RFC-0063 §3, #986), checked before anything looks
 * inside: the requests are untrusted. Refusals name validated ids and hashes only. Worker-safe.
 */
import { isNodeKind } from "../nodes.ts";
import type { TreeRef } from "../snapshot-tree.ts";

const HASH = /^[0-9a-f]{64}$/;
/** The contract's `Id` (`common.schema.json#/$defs/Id`). */
const ID = /^[a-z]+_[A-Za-z0-9]{6,32}$/;
const ID_MAX = 48;

/** Length first: the text may be anything. */
export const isHash = (v: unknown): v is string =>
  typeof v === "string" && v.length === 64 && HASH.test(v);

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

/** Text that SQLite reads out of JSON as a bound parameter would store it. */
export const isPlainText = (v: unknown, max: number): v is string =>
  typeof v === "string" && v.length <= max && v.isWellFormed() && !v.includes("\u0000");

export const isId = (v: unknown): v is string =>
  typeof v === "string" && v.length <= ID_MAX && ID.test(v);

/** `list`, at most `max` items that all pass `is`; an absent one is empty. */
export function listOf<T>(
  list: unknown,
  o: { readonly what: string; readonly max: number; readonly is: (v: unknown) => v is T },
): readonly T[] {
  if (list === undefined) return [];
  if (!Array.isArray(list) || !list.every(o.is)) throw new Error(`${o.what} are malformed`);
  if (list.length > o.max) throw new Error(`at most ${o.max} ${o.what} in one request`);
  return list;
}

export const isBodyRef = (v: unknown): v is TreeRef =>
  Array.isArray(v) &&
  v.length === 5 &&
  isId(v[0]) &&
  typeof v[1] === "string" &&
  isNodeKind(v[1]) &&
  isCount(v[2]) &&
  isHash(v[3]) &&
  isCount(v[4]);

/** Whether each of `items` is there once. */
export const distinct = (items: readonly string[]): boolean => new Set(items).size === items.length;
