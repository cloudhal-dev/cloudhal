/**
 * RFC-0051 §5: version stamps on sections. A writer's `catalogVersion` is ignored; the store
 * decides it, section by section, against the stored node (as `#indexSections` does for rich text):
 *
 * - a surface or component section whose content this write changes (compared after both sides
 *   are migrated from the stored stamp) is stored migrated and stamped `CATALOG_VERSION`; a
 *   component section of a theme type carries no stamp (its compatibility is the theme's);
 * - a section the write leaves unchanged is stored exactly as before, with its old stamp (or
 *   none), so its read-time migrations keep running and no write rewrites it behind the author.
 *
 * Push, pull, import and restore write rows directly and keep the stamps they carry. Pure.
 */
import type { Section } from "@cloudhal/core-contracts";
import { BUILT_IN_BLOCK_TYPES } from "../blocks.ts";
import { canonicalJson } from "../hash.ts";
import { CATALOG_MIGRATIONS, type CatalogMigrations } from "../surfaces/catalog/removed.ts";
import { CATALOG_VERSION, UNSTAMPED_VERSION } from "../surfaces/catalog/version.ts";
import { catalogVersionOf, migrateSurface } from "../surfaces/migrate.ts";

const BUILT_IN = new Set(BUILT_IN_BLOCK_TYPES.map((t) => t.name));

type Versioned = Extract<Section, { kind: "surface" | "component" }>;

const isVersioned = (s: Section | undefined): s is Versioned =>
  s?.kind === "surface" || s?.kind === "component";

function bare<T extends Versioned>(s: T): T {
  if (!("catalogVersion" in s)) return s;
  const { catalogVersion: _ignored, ...rest } = s;
  return rest as T;
}

export interface StampedSections {
  /** What to store: changed sections migrated and stamped, unchanged ones as stored. */
  readonly sections: Section[];
  /** Every section in its migrated form, for the write's checks. */
  readonly migrated: Section[];
}

/** One write's sections stamped against the stored ones (see the module comment). */
export function stampSections(
  sections: readonly Section[],
  stored: readonly Section[] | undefined,
  tables: CatalogMigrations = CATALOG_MIGRATIONS,
): StampedSections {
  const before = new Map((stored ?? []).map((s) => [s.id, s]));
  const out: Section[] = [];
  const migrated: Section[] = [];
  for (const section of sections) {
    if (!isVersioned(section)) {
      out.push(section);
      migrated.push(section);
      continue;
    }
    const prior = before.get(section.id);
    const old = isVersioned(prior) && prior.kind === section.kind ? prior : undefined;
    const from = old ? catalogVersionOf(old) : UNSTAMPED_VERSION;
    const next = migrateSurface(bare(section), from, tables).section;
    if (old) {
      const was = migrateSurface(bare(old), from, tables).section;
      if (canonicalJson(was) === canonicalJson(next)) {
        out.push(old);
        migrated.push(was);
        continue;
      }
    }
    const themeType = next.kind === "component" && !BUILT_IN.has(next.type);
    out.push(themeType ? next : ({ ...next, catalogVersion: CATALOG_VERSION } as Section));
    migrated.push(next);
  }
  return { sections: out, migrated };
}

/** The site's footer region (RFC-0025 §2) stamped against the stored one. */
export function stampRegion<T extends Section | undefined>(
  region: T,
  stored: Section | undefined,
  tables: CatalogMigrations = CATALOG_MIGRATIONS,
): T {
  if (!region) return region;
  return stampSections([region], stored ? [stored] : [], tables).sections[0] as T;
}
