/**
 * RFC-0051 §1 keys of a block type and its props schema, checked by `blocks.ts` (kept here
 * because `blocks.ts` is at the size limit). Data only: a theme declares them, nothing runs.
 *
 * - `stability` on a `BlockType`: `stable` (default), `experimental` (may change in a minor) or
 *   `deprecated` (stays valid; agents are told not to use it). Decision 4.
 * - `deprecated: true` on a prop, with `x-replacement` naming a sibling prop to use instead. JSON
 *   Schema's own `deprecated` keyword is a boolean, so agents read it as written.
 *
 * A CLI older than RFC-0051 phase A refuses theme blocks that use these keys (the props subset
 * lists its keys exactly), which the release notes say. Worker-safe; imports nothing.
 */

export type Stability = "stable" | "experimental" | "deprecated";
export const STABILITIES: readonly Stability[] = ["stable", "experimental", "deprecated"];

/** On a `BlockType`: a theme block's tier (built-ins use the catalog's side table). */
export interface BlockStability {
  stability?: Stability;
}

/** On a prop's schema. */
export interface PropDeprecation {
  deprecated?: boolean;
  /** A prop of the same object to write instead; only with `deprecated: true`. */
  "x-replacement"?: string;
}

/** Keys every prop schema may carry, next to `title` and `description`. */
export const DEPRECATION_KEYS = ["deprecated", "x-replacement"] as const;

interface Issue {
  path: string;
  message: string;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Problems with a block type's `stability` (empty when it is absent or one of the tiers). */
export function checkStability(t: Record<string, unknown>): string[] {
  if (t.stability === undefined || STABILITIES.includes(t.stability as Stability)) return [];
  return ["stability: stable, experimental or deprecated"];
}

/** Checks the props of one object schema (the root, a nested object, or an array's items). */
function checkObject(object: Record<string, unknown>, base: string, out: Issue[]): void {
  const properties = isObj(object.properties) ? object.properties : {};
  const required = Array.isArray(object.required) ? object.required : [];
  for (const [name, s] of Object.entries(properties)) {
    if (!isObj(s)) continue;
    const at = `${base}/properties/${name}`;
    if (s.deprecated !== undefined && typeof s.deprecated !== "boolean")
      out.push({ path: `${at}/deprecated`, message: "true or false" });
    if (s.deprecated === true && required.includes(name))
      out.push({ path: `${at}/deprecated`, message: "a required prop cannot be deprecated" });
    const to = s["x-replacement"];
    if (to !== undefined) {
      if (s.deprecated !== true)
        out.push({ path: `${at}/x-replacement`, message: "only on a prop with deprecated: true" });
      else if (typeof to !== "string" || to === name || !isObj(properties[to]))
        out.push({ path: `${at}/x-replacement`, message: "another prop of the same object" });
      else if (properties[to].deprecated === true)
        out.push({ path: `${at}/x-replacement`, message: "a prop that is not deprecated itself" });
    }
    if (isObj(s.items) && isObj(s.items.properties)) checkObject(s.items, `${at}/items`, out);
    else if (isObj(s.properties)) checkObject(s, at, out);
  }
}

/**
 * Appends problems with the deprecation keys of a props schema (already inside the subset) to
 * `out` and returns it. The root itself is never deprecated: a whole block uses `stability`.
 */
export function checkPropDeprecations(schema: unknown, out: Issue[]): Issue[] {
  if (!isObj(schema)) return out;
  for (const key of DEPRECATION_KEYS)
    if (key in schema) out.push({ path: `/${key}`, message: "deprecate a block with stability" });
  checkObject(schema, "", out);
  return out;
}

/** Whether a prop schema is marked deprecated, and the prop to use instead. */
export function propDeprecation(s: unknown): { replacement?: string } | undefined {
  if (!isObj(s) || s.deprecated !== true) return undefined;
  return typeof s["x-replacement"] === "string" ? { replacement: s["x-replacement"] } : {};
}
