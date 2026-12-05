/**
 * RFC-0051 §3 "Write rules": the catalog names a write uses, and which of them it writes fresh.
 *
 * - **Changed sections.** A section is changed when the write adds it or its content differs from
 *   the stored section with the same id (both sides migrated, the store's stamp left out; a rich
 *   text section by its format and body). Only changed sections are checked (invariant 3).
 * - **Fresh names.** A surface component is written fresh when the stored section had no
 *   component with its id, or one of another name; a component section when the stored section
 *   with its id was of another type. A stored name kept in place is never fresh, even when its
 *   props change, so a person can still edit a block the site no longer knows (RFC-0015 §6).
 *
 * Paths are JSON Pointers into the node. Pure and Worker-safe.
 */
import type { Section, SurfaceSection } from "@cloudhal/core-contracts";
import { canonicalJson } from "../../hash.ts";
import { bodySurfaces } from "../body.ts";
import { migrateSurface } from "../migrate.ts";
import { CATALOG_MIGRATIONS, type CatalogMigrations } from "./removed.ts";

/** Where a name is used: a surface component, a component section's type or a `::` directive. */
export type UseKind = "component" | "section" | "directive";

export interface CatalogUse {
  readonly name: string;
  readonly kind: UseKind;
  /** JSON Pointer into the node (`/sections/2/components/4/component`, `/sections/1/type`, …). */
  readonly path: string;
  /** Written by this write, not kept from the stored node (see the module comment). */
  readonly fresh: boolean;
}

export interface SectionUses {
  readonly uses: CatalogUse[];
  /** Ids of the sections this write adds or changes. */
  readonly changed: ReadonlySet<string>;
}

/** What a section's content is compared by: no store stamp, a rich text by its words. */
function contentOf(s: Section): string {
  if (s.kind === "richText") return canonicalJson({ kind: s.kind, format: s.format, body: s.body });
  if (!("catalogVersion" in s)) return canonicalJson(s);
  const { catalogVersion: _stamp, ...rest } = s;
  return canonicalJson(rest);
}

/** Surface and component sections migrated from their stamps (what the write's side is). */
export function migratedSections(
  sections: readonly Section[],
  tables: CatalogMigrations = CATALOG_MIGRATIONS,
): Section[] {
  return sections.map((s) =>
    s.kind === "surface" || s.kind === "component"
      ? (migrateSurface(s, undefined, tables).section as Section)
      : s,
  );
}

/**
 * The names `next` uses in surface and component sections, and the ids of the sections it adds or
 * changes compared with `stored` (both migrated by the caller). `at` is a section's pointer.
 */
export function sectionUses(
  next: readonly Section[],
  stored: readonly Section[] | undefined,
  at: (i: number) => string = (i) => `/sections/${i}`,
): SectionUses {
  const before = new Map((stored ?? []).map((s) => [s.id, s]));
  const uses: CatalogUse[] = [];
  const changed = new Set<string>();
  next.forEach((s, i) => {
    const old = before.get(s.id);
    if (!old || old.kind !== s.kind || contentOf(old) !== contentOf(s)) changed.add(s.id);
    const path = at(i);
    if (s.kind === "component") {
      const fresh = old?.kind !== "component" || old.type !== s.type;
      uses.push({ name: s.type, kind: "section", path: `${path}/type`, fresh });
    } else if (s.kind === "surface") {
      uses.push(...componentUses(s, old?.kind === "surface" ? old : undefined, path));
    }
  });
  return { uses, changed };
}

/** A surface's component names, fresh where the stored surface had no such component there. */
export function componentUses(
  next: Pick<SurfaceSection, "components">,
  stored: Pick<SurfaceSection, "components"> | undefined,
  at: string,
): CatalogUse[] {
  const was = new Map((stored?.components ?? []).map((c) => [c.id, c.component]));
  return (next.components ?? []).map((c, j) => ({
    name: c.component,
    kind: "component",
    path: `${at}/components/${j}/component`,
    fresh: was.get(c.id) !== c.component,
  }));
}

/**
 * The component names of a body's ```surface fences, fresh when the stored body's fence with the
 * same id had no component of that id and name. Paths point at the body (`path`).
 */
export function fenceUses(
  markdown: string,
  stored: string | undefined,
  path: string,
): CatalogUse[] {
  if (!markdown.includes("surface")) return [];
  const before = new Map(
    (stored === undefined ? [] : bodySurfaces(stored)).map((f) => [f.id, f.section]),
  );
  return bodySurfaces(markdown).flatMap((f) =>
    componentUses(f.section, before.get(f.id), path).map((u) => ({ ...u, path })),
  );
}
