/**
 * RFC-0051 §5: migrations at read time. `migrateSurface` brings a stored surface or component
 * section from the catalog version it was stamped with (`UNSTAMPED_VERSION` without a stamp) to
 * this one: every `REMOVED` entry with a `migrate`, and every renamed prop, of a version after the
 * section's own, oldest first. Pure and eval-free: the stored value is never changed, and an
 * unchanged section comes back as the same object. It runs where a surface or block is read (the
 * renderer's tree, the store's writers, `patch_draft`); only an explicit repair writes its result.
 */
import type { ComponentSection, SurfaceComponent, SurfaceSection } from "@cloudhal/core-contracts";
import type { Directive } from "../directives.ts";
import {
  CATALOG_MIGRATIONS,
  type CatalogMigrations,
  type RemovedEntry,
  type RenamedProp,
} from "./catalog/removed.ts";
import {
  compareCatalogVersions,
  parseCatalogVersion,
  UNSTAMPED_VERSION,
} from "./catalog/version.ts";

/** What a section or fence counts as: its `catalogVersion`, else `UNSTAMPED_VERSION`. */
export function catalogVersionOf(node: { readonly catalogVersion?: unknown }): string {
  const v = node.catalogVersion;
  return typeof v === "string" && parseCatalogVersion(v) ? v : UNSTAMPED_VERSION;
}

type Step = { at: string; removed: RemovedEntry } | { at: string; renamed: RenamedProp };

/** The table's steps after `from`, oldest first (removals before renames of the same version). */
function stepsAfter(from: string, tables: CatalogMigrations): Step[] {
  const base = parseCatalogVersion(from) ? from : UNSTAMPED_VERSION;
  const newer = (v: string) =>
    parseCatalogVersion(v) !== undefined && compareCatalogVersions(v, base) > 0;
  const steps: Step[] = [
    ...tables.removed
      .filter((r) => newer(r.removedIn))
      .map((r) => ({ at: r.removedIn, removed: r })),
    ...tables.renamed
      .filter((r) => newer(r.renamedIn))
      .map((r) => ({ at: r.renamedIn, renamed: r })),
  ];
  return steps.sort((a, b) => compareCatalogVersions(a.at, b.at));
}

/** One component or block use after migration, with what changed (`undefined`: nothing did). */
export interface MigratedUse {
  readonly name: string;
  readonly props: Record<string, unknown>;
  readonly notes: readonly string[];
}

/**
 * One stored use of a component or block type (`name` with `props`) migrated from `from`. A
 * `migrate` that throws leaves the use as it is (it then draws as dropped, reason `removed`).
 */
export function migrateUse(
  name: string,
  props: Readonly<Record<string, unknown>>,
  from: string,
  tables: CatalogMigrations = CATALOG_MIGRATIONS,
): MigratedUse | undefined {
  const steps = stepsAfter(from, tables);
  if (steps.length === 0) return undefined;
  let current = name;
  let next: Record<string, unknown> = { ...props };
  const notes: string[] = [];
  for (const step of steps) {
    if ("renamed" in step) {
      const r = step.renamed;
      if (current !== r.component || !Object.hasOwn(next, r.from) || Object.hasOwn(next, r.to))
        continue;
      const { [r.from]: value, ...rest } = next;
      next = { ...rest, [r.to]: value };
      notes.push(`prop "${r.from}" → "${r.to}" (renamed in ${r.renamedIn})`);
    } else {
      const r = step.removed;
      if (current !== r.name || !r.migrate) continue;
      try {
        const m = r.migrate(next);
        notes.push(`component "${current}" → "${m.component}" (removed in ${r.removedIn})`);
        current = m.component;
        next = { ...m.props };
      } catch {
        // A broken migration must not break the read; the use stays as stored.
      }
    }
  }
  return notes.length ? { name: current, props: next, notes } : undefined;
}

export interface Migrated<T> {
  readonly section: T;
  /** What changed, as `<id>: …` lines (empty when nothing did). */
  readonly notes: readonly string[];
}

/**
 * A surface or component section migrated from `fromVersion` (default: its own stamp). The stamp
 * is not touched: the store stamps a section only when a write changes it (`stampSections`).
 */
export function migrateSurface<T extends SurfaceSection | ComponentSection>(
  section: T,
  fromVersion: string = catalogVersionOf(section),
  tables: CatalogMigrations = CATALOG_MIGRATIONS,
): Migrated<T> {
  if (tables.removed.length === 0 && tables.renamed.length === 0) return { section, notes: [] };
  if (section.kind === "component") {
    const c = section as ComponentSection;
    const m = migrateUse(c.type, c.props ?? {}, fromVersion, tables);
    if (!m) return { section, notes: [] };
    return {
      section: { ...c, type: m.name, props: m.props } as T,
      notes: m.notes.map((n) => `${c.id}: ${n}`),
    };
  }
  const s = section as SurfaceSection;
  const notes: string[] = [];
  let changed = false;
  const components = (s.components ?? []).map((c): SurfaceComponent => {
    const m = migrateUse(c.component, c.props ?? {}, fromVersion, tables);
    if (!m) return c;
    changed = true;
    notes.push(...m.notes.map((n) => `${c.id}: ${n}`));
    return { ...c, component: m.name, props: m.props };
  });
  return changed ? { section: { ...s, components } as T, notes } : { section, notes: [] };
}

/**
 * A `::` directive migrated like a component section. Directives carry no stamp, so they count as
 * `UNSTAMPED_VERSION`; migrated props stand in for its attributes.
 */
export function migrateDirective(
  d: Directive,
  from: string = UNSTAMPED_VERSION,
  tables: CatalogMigrations = CATALOG_MIGRATIONS,
): Directive {
  if (tables.removed.length === 0 && tables.renamed.length === 0) return d;
  const m = migrateUse(d.name, d.attrs, from, tables);
  return m ? { ...d, name: m.name, attrs: m.props as Directive["attrs"] } : d;
}
