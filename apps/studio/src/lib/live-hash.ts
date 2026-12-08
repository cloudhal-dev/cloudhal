/**
 * RFC-0058 §4's value hash as the room computes it (`@cloudhal/core-ts/live`'s `valueHash`): the
 * SHA-256, in lower-case hex, of a value's canonical JSON (object keys sorted, `undefined` dropped,
 * an absent value as `null`). A `fieldSet` names the value its sender last saw by this hash.
 * Studio keeps its own few lines rather than load the room core; `test/live-hash.test.ts` pins
 * them to the server's.
 */

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

function sorted(v: Json): Json {
  if (Array.isArray(v)) return v.map(sorted);
  if (v !== null && typeof v === "object") {
    const out: { [k: string]: Json } = {};
    for (const k of Object.keys(v).sort()) {
      const val = (v as { [k: string]: Json | undefined })[k];
      if (val !== undefined) out[k] = sorted(val);
    }
    return out;
  }
  return v;
}

/** Deterministic JSON: keys sorted at every level, no whitespace, `undefined` values dropped. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sorted(value as Json));
}

/** Two values are the same field value (an absent one is `null`). */
export const sameValue = (a: unknown, b: unknown): boolean =>
  canonicalJson(a ?? null) === canonicalJson(b ?? null);

/** The value's hash, as a `fieldSet`'s `baseHash` and a `fieldDelta`'s `hash` carry it. */
export async function valueHash(value: unknown): Promise<string> {
  const text = canonicalJson(value === undefined ? null : value);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
