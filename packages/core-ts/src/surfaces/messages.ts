/**
 * Refusal wording that names what is valid (#413 P0; after UI SDK's agent errors): a model that
 * reads which names, props or ids exist fixes its call in one more try instead of guessing.
 */
import type { Catalog } from "./catalog/index.ts";
import { distance } from "./shared.ts";

/** At most `n` items of a list, then "…" when there were more. */
export function listSome(items: readonly string[], n = 12): string {
  return items.length > n ? `${items.slice(0, n).join(", ")}, …` : items.join(", ");
}

/** For an unknown prop: the props the component or object takes. */
export const notAProp = (s: { properties: Record<string, unknown> }) =>
  `not a prop; the props are ${listSome(Object.keys(s.properties), 20)}`;

/** The `names` closest to `name` by edit distance (case ignored), nearest first. */
export function closestNames(name: string, names: readonly string[], n = 3): string[] {
  const lower = name.toLowerCase().slice(0, 100);
  return names
    .map((c) => ({ c, d: distance(c.toLowerCase(), lower) }))
    .sort((a, b) => a.d - b.d || a.c.localeCompare(b.c))
    .slice(0, n)
    .map((x) => x.c);
}

/** The catalog's names closest to `name` by edit distance (case ignored), nearest first. */
export function closestComponents(name: string, catalog: Catalog, n = 3): string[] {
  return closestNames(name, catalog.names(), n);
}

/** For a component the catalog lacks: its closest names and where the full list is. */
export function unknownComponent(name: string, catalog: Catalog): string {
  const close = closestComponents(name, catalog);
  return `"${name}" is not in the catalog (${catalog.id}). Closest: ${close.join(", ")}; get_catalog lists all ${catalog.names().length}`;
}
