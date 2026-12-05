/**
 * Deterministic repairs (RFC-0020 §6, step 2): misspelt components and values, motion. RFC-0051 §5:
 * a renamed prop moves to its new name before unknown props are deleted, and a removed
 * component is never guessed into another one.
 */

import type { SurfaceComponent } from "@cloudhal/core-contracts";
import { isIconNameValue, nearestIcon } from "../icon-names.ts";
import { aliasOf, moveAliasProps } from "./catalog/aliases.ts";
import type { Catalog } from "./catalog/index.ts";
import { CATALOG_MIGRATIONS, type CatalogMigrations, removedEntry } from "./catalog/removed.ts";
import { ICON_PROPS } from "./catalog/traits.ts";
import { migrateUse } from "./migrate.ts";
import { repairMotion } from "./motion.ts";
import { repairRanges } from "./repair-ranges.ts";
import { distance, isObj } from "./shared.ts";

// ── repair (RFC-0020 §6, step 2) ─────────────────────────────────────────────────────────────
/**
 * The catalog name a written one most likely means (RFC-0054 §6's order): the name itself; none
 * for a name the catalog removed (`REMOVED`: its migration or replacement decides, never a guess);
 * the same letters ignoring case (theme blocks included); an alias's target (`Separator` →
 * `Divider`); else a unique name ≤ 2 edits away.
 */
export function nearestComponent(
  name: string,
  catalog: Catalog,
  tables: CatalogMigrations = CATALOG_MIGRATIONS,
): string | undefined {
  if (catalog.get(name)) return name;
  if (removedEntry(name, tables)) return undefined;
  const names = catalog.names();
  const folded = names.find((n) => n.toLowerCase() === name.toLowerCase());
  if (folded) return folded;
  const alias = aliasOf(name);
  if (alias && catalog.get(alias.target)) return alias.target;
  let best: string | undefined;
  let bestD = 3;
  let tie = false;
  for (const n of names) {
    const d = distance(n.toLowerCase(), name.toLowerCase());
    if (d < bestD) {
      best = n;
      bestD = d;
      tie = false;
    } else if (d === bestD) tie = true;
  }
  return tie ? undefined : best;
}

/**
 * `c` under its nearest catalog name, reported. An alias's props move to the target's names
 * before unknown props are dropped (RFC-0054 §6), like `RENAMED_PROPS`.
 */
function renamed(
  c: SurfaceComponent,
  catalog: Catalog,
  tables: CatalogMigrations,
  notes: string[],
): SurfaceComponent {
  const name = nearestComponent(c.component, catalog, tables);
  if (!name || name === c.component) return c;
  const alias = aliasOf(c.component);
  const viaAlias = alias?.target === name && name.toLowerCase() !== c.component.toLowerCase();
  notes.push(`${c.id}: component "${c.component}" → "${name}"${viaAlias ? " (alias)" : ""}`);
  if (!viaAlias || !isObj(c.props)) return { ...c, component: name };
  const m = moveAliasProps(alias, c.props);
  for (const move of m.moved) notes.push(`${c.id}: prop ${move} (alias ${alias.alias})`);
  return { ...c, component: name, props: m.props };
}

export const isComponentLike = (v: unknown): v is SurfaceComponent =>
  isObj(v) && typeof v.id === "string" && typeof v.component === "string";

/**
 * RFC-0051 §5: migrations before repairs (a removed component's `migrate`, every renamed prop),
 * so an old name's value moves instead of being deleted as an unknown prop.
 */
function migrateWritten(
  c: SurfaceComponent,
  tables: CatalogMigrations,
  notes: string[],
): SurfaceComponent {
  if (c.props !== undefined && !isObj(c.props)) return c;
  const m = migrateUse(c.component, c.props ?? {}, "0.0", tables);
  if (!m) return c;
  notes.push(...m.notes.map((n) => `${c.id}: ${n}`));
  return { ...c, component: m.name, props: m.props };
}

/**
 * Deterministic repairs of one component a model wrote: the nearest catalog name, unknown props
 * dropped, missing required settings from the type's example. Every repair is reported. Only a
 * setting is filled (a number, a true/false, one of an enum): text, lists and bindings are what
 * the page says, and an example's words must never reach a page (#413 P0), so a missing one
 * stays missing and the check names it.
 */
export function repairComponent(
  c: SurfaceComponent,
  catalog: Catalog,
  tables: CatalogMigrations = CATALOG_MIGRATIONS,
): { component: SurfaceComponent; notes: string[] } {
  const notes: string[] = [];
  let next: SurfaceComponent = c;
  // One child written as its id instead of a list of one.
  if (typeof (c.children as unknown) === "string") {
    next = { ...next, children: [c.children as unknown as string] };
    notes.push(`${c.id}: children "${c.children}" made a list`);
  }
  if (c.motion !== undefined) {
    const m = repairMotion(c.motion, c.id);
    if (m.notes.length) {
      next = { ...next, motion: m.motion as Record<string, unknown> };
      notes.push(...m.notes);
    }
  }
  next = migrateWritten(next, tables, notes);
  next = renamed(next, catalog, tables, notes);
  const entry = catalog.get(next.component);
  if (!entry || (next.props !== undefined && !isObj(next.props))) return { component: next, notes };
  const props: Record<string, unknown> = { ...(next.props ?? {}) };
  let changed = false;
  // RFC-0026: icon names as models write them (`envelope`, `ArrowForward`) in the set's spelling.
  const iconKey = ICON_PROPS[next.component];
  const raw = iconKey ? props[iconKey] : undefined;
  const valid = (v: string) =>
    isIconNameValue(v) || (iconKey === "marker" && (v === "bullet" || v === "none"));
  if (iconKey && typeof raw === "string" && !valid(raw)) {
    const named = nearestIcon(raw);
    if (named) {
      props[iconKey] = named;
      notes.push(`${c.id}: icon "${raw}" → "${named}"`);
    } else if (iconKey !== "name") {
      delete props[iconKey];
      notes.push(`${c.id}: dropped icon "${raw}" (not in the set)`);
    }
    changed = changed || named !== undefined || iconKey !== "name";
  }
  for (const key of Object.keys(props))
    if (!(key in entry.schema.properties)) {
      delete props[key];
      changed = true;
      notes.push(`${c.id} (${next.component}): dropped unknown prop "${key}"`);
    }
  if (repairRanges(c.id, next.component, props, notes)) changed = true;
  const example = entry.type.example.props as Record<string, unknown>;
  const setting = (key: string, v: unknown) =>
    typeof v === "number" ||
    typeof v === "boolean" ||
    (typeof v === "string" &&
      isObj(entry.schema.properties[key]) &&
      "enum" in (entry.schema.properties[key] ?? {}));
  for (const key of entry.schema.required ?? [])
    if (props[key] === undefined && setting(key, example[key])) {
      props[key] = example[key];
      changed = true;
      notes.push(`${c.id}: filled required prop "${key}" from the example`);
    }
  if (changed) next = { ...next, props };
  return { component: next, notes };
}

/** Repairs every component inside a value an operation carries (a component, a list, a surface). */
export function repairValue(
  value: unknown,
  catalog: Catalog,
  tables: CatalogMigrations = CATALOG_MIGRATIONS,
): { value: unknown; notes: string[] } {
  if (isComponentLike(value)) {
    const r = repairComponent(value, catalog, tables);
    return { value: r.component, notes: r.notes };
  }
  if (Array.isArray(value)) {
    const notes: string[] = [];
    const out = value.map((v) => {
      const r = repairValue(v, catalog, tables);
      notes.push(...r.notes);
      return r.value;
    });
    return { value: out, notes };
  }
  if (isObj(value) && value.kind === "surface" && Array.isArray(value.components)) {
    const r = repairValue(value.components, catalog, tables);
    return { value: { ...value, components: r.value }, notes: r.notes };
  }
  return { value, notes: [] };
}
