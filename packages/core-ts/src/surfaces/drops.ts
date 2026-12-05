/**
 * RFC-0051 §4: visible drops. Stored content that stops fitting the catalog is kept, never drawn
 * as written; each such node is a `Dropped` so a preview can draw a placeholder in its place, the
 * live site a reason-only marker and a log line, and (phase E) `list_broken_blocks` a row. This
 * module says what is dropped and why; the renderer decides how it looks. Every place §4 lists:
 * surface components and whole surfaces (`surfaceDrops`), component sections
 * (`componentSectionDrop`), `::` directives (`directiveDrop`), and the surface fences and
 * directives of a markdown body or field value (`markdownDrops`). The footer region is a section,
 * so it goes through the first two with `where: "footer"`. Data only, Worker-safe.
 */
import type { ComponentSection, SurfaceSection } from "@cloudhal/core-contracts";
import type { BlockRegistry, PropsIssue } from "../blocks.ts";
import { bodyDirectives } from "../body-blocks.ts";
import { checkDirective, type Directive } from "../directives.ts";
import { bodySurfaces } from "./body.ts";
import { type Catalog, createCatalog } from "./catalog/index.ts";
import { CATALOG_MIGRATIONS, type CatalogMigrations, removedEntry } from "./catalog/removed.ts";
import { checkSurface, type SurfaceCheck } from "./checks/index.ts";
import { catalogVersionOf, migrateDirective, migrateSurface } from "./migrate.ts";

/**
 * Why a node is not drawn: its name is in no catalog this site knows (`unknown`), its props or
 * visibility do not check (`props`), the surface around it does not hold together (`structure`,
 * the whole surface goes), or the catalog removed it without a migration (`removed`).
 */
export type DropReason = "unknown" | "props" | "structure" | "removed";

export const DROP_REASONS: readonly DropReason[] = ["unknown", "props", "structure", "removed"];

export interface Dropped {
  /**
   * The content holding it: `sections/<sectionId>` (a page section, or a rich-text section's
   * body), `footer` (the site's footer region), `body` (an entry body), `fields/<key>` (a
   * markdown field value).
   */
  readonly where: string;
  /**
   * The dropped node, unique in `where`: `<surfaceId>/<componentId>` for a surface component
   * (the surface's id alone when the whole surface goes), the section id for a component section,
   * `::<name>#<n>` for the n-th directive of that name.
   */
  readonly id: string;
  readonly reason: DropReason;
  /** The component or block type as stored (absent when a whole surface goes). */
  readonly component?: string;
  /** What did not check, as `path message` lines (at most `DROP_ISSUES`). Never shown live. */
  readonly issues: readonly string[];
}

/** Issue lines kept per drop. */
export const DROP_ISSUES = 5;

const lines = (issues: readonly PropsIssue[]): string[] =>
  issues.slice(0, DROP_ISSUES).map((i) => `${i.path || "/"} ${i.message}`.trim());

/** `removed` when the catalog dropped `name`, else `unknown`. */
export function missingReason(
  name: string,
  tables: CatalogMigrations = CATALOG_MIGRATIONS,
): "unknown" | "removed" {
  return removedEntry(name, tables) ? "removed" : "unknown";
}

/** Why each component of a surface would not draw, and whether the whole surface goes. */
export interface SurfaceDropIndex {
  /** Set when the surface does not hold together: nothing of it draws. */
  readonly structure?: Dropped;
  /** By component id: the components that draw nothing (with their children). */
  readonly byId: ReadonlyMap<string, Dropped>;
}

const COMPONENT_AT = /^\/components\/(\d+)\//;

/**
 * The drops of a (migrated) surface, as the renderer's tree decides them: a structural issue
 * drops the surface, an unknown name or an issue under a component's props or visibility drops
 * that component. Motion that does not check only loses the motion, so it is no drop.
 */
export function surfaceDropIndex(
  section: SurfaceSection,
  catalog: Catalog,
  where: string,
  options: { check?: SurfaceCheck; tables?: CatalogMigrations } = {},
): SurfaceDropIndex {
  const check = options.check ?? checkSurface(section, catalog);
  const issues = check.issues.filter((i) => !i.path.includes("/motion"));
  const structural = issues.filter(
    (i) => !i.path.includes("/props/") && !i.path.includes("/visible"),
  );
  if (structural.length)
    return {
      structure: { where, id: section.id, reason: "structure", issues: lines(structural) },
      byId: new Map(),
    };
  const components = section.components ?? [];
  const byIndex = new Map<number, PropsIssue[]>();
  for (const i of issues) {
    const at = COMPONENT_AT.exec(i.path)?.[1];
    if (at === undefined) continue;
    const list = byIndex.get(Number(at)) ?? [];
    list.push(i);
    byIndex.set(Number(at), list);
  }
  const byId = new Map<string, Dropped>();
  const unknown = new Set(check.unknown);
  components.forEach((c, n) => {
    const id = `${section.id}/${c.id}`;
    if (unknown.has(c.id))
      byId.set(c.id, {
        where,
        id,
        reason: missingReason(c.component, options.tables),
        component: c.component,
        issues: [`/components/${n}/component "${c.component}" is not in the catalog`],
      });
    else if (byIndex.has(n))
      byId.set(c.id, {
        where,
        id,
        reason: "props",
        component: c.component,
        issues: lines(byIndex.get(n) ?? []),
      });
  });
  return { byId };
}

/**
 * A surface's drops in reading order: the surface itself when it does not hold together, else
 * each dropped component reachable from `root` (its children go with it and are not listed).
 * Migrates first (RFC-0051 §5), as every read does.
 */
export function surfaceDrops(
  stored: SurfaceSection,
  catalog: Catalog,
  where: string,
  tables: CatalogMigrations = CATALOG_MIGRATIONS,
): Dropped[] {
  const section = migrateSurface(stored, catalogVersionOf(stored), tables).section;
  const index = surfaceDropIndex(section, catalog, where, { tables });
  if (index.structure) return [index.structure];
  const byId = new Map((section.components ?? []).map((c) => [c.id, c]));
  const out: Dropped[] = [];
  const seen = new Set<string>();
  const walk = (id: string, depth: number) => {
    if (seen.has(id) || depth > 8) return;
    seen.add(id);
    const dropped = index.byId.get(id);
    if (dropped) {
      out.push(dropped);
      return;
    }
    for (const k of byId.get(id)?.children ?? []) walk(k, depth + 1);
  };
  walk("root", 1);
  return out;
}

/**
 * A component section that draws nothing: its type is unknown (or removed), or its props do not
 * fit. Migrates first. `undefined` when it draws.
 */
export function componentSectionDrop(
  stored: ComponentSection,
  registry: BlockRegistry,
  where: string,
  tables: CatalogMigrations = CATALOG_MIGRATIONS,
): Dropped | undefined {
  const section = migrateSurface(stored, catalogVersionOf(stored), tables).section;
  const issues = registry.checkSection(section.type, section.props);
  if (issues === undefined)
    return {
      where,
      id: section.id,
      reason: missingReason(section.type, tables),
      component: section.type,
      issues: [`/type "${section.type}" is not a block type of this site`],
    };
  if (issues.length === 0) return undefined;
  return {
    where,
    id: section.id,
    reason: "props",
    component: section.type,
    issues: lines(issues.map((i) => ({ ...i, path: `/props/${i.path}` }))),
  };
}

/** The id of the n-th (1-based) directive named `name` in its body. */
export const directiveDropId = (name: string, n: number) => `::${name}#${n}`;

/** A fence's id in drops: its own, else `surface#<n>` for the n-th (1-based) fence of the body. */
export const fenceDropId = (id: string, n: number) => id || `surface#${n}`;

/**
 * A ```surface fence whose info string or lines do not parse (RFC-0020 §5): `structure`, for the
 * fence as a whole. What does parse still draws, and its own drops follow.
 */
export function fenceDrop(
  fence: { readonly id: string; readonly issues: readonly PropsIssue[] },
  where: string,
  n: number,
): Dropped | undefined {
  if (fence.issues.length === 0) return undefined;
  return { where, id: fenceDropId(fence.id, n), reason: "structure", issues: lines(fence.issues) };
}

/**
 * A `::` directive that draws nothing (unknown type or props that do not fit), else `undefined`.
 * Migrates first.
 */
export function directiveDrop(
  stored: Directive,
  registry: BlockRegistry,
  at: { where: string; n: number; tables?: CatalogMigrations },
): Dropped | undefined {
  const { where, n, tables = CATALOG_MIGRATIONS } = at;
  const d = migrateDirective(stored, undefined, tables);
  const issues = checkDirective(registry, d);
  if (issues !== undefined && issues.length === 0) return undefined;
  return {
    where,
    id: directiveDropId(d.name, n),
    component: d.name,
    ...(issues === undefined
      ? {
          reason: missingReason(d.name, tables),
          issues: [`"${d.name}" is not a block type of this site`],
        }
      : { reason: "props" as const, issues: lines(issues) }),
  };
}

/**
 * The drops of a markdown body or field value: each ```surface fence (its info string's
 * `catalogVersion` migrates it; problems with the fence itself are one `structure` drop, then the
 * drops of what parsed) and each `::` directive, in order.
 */
export function markdownDrops(
  markdown: string,
  registry: BlockRegistry,
  where: string,
  tables: CatalogMigrations = CATALOG_MIGRATIONS,
): Dropped[] {
  const out: Dropped[] = [];
  if (markdown.includes("surface")) {
    const catalog = createCatalog({ blocks: registry });
    bodySurfaces(markdown).forEach((f, i) => {
      if (!f.complete) return;
      const whole = fenceDrop(f, where, i + 1);
      if (whole) out.push(whole);
      out.push(...surfaceDrops(f.section, catalog, where, tables));
    });
  }
  if (markdown.includes("::")) {
    const counts = new Map<string, number>();
    for (const d of bodyDirectives(markdown)) {
      const n = (counts.get(d.name) ?? 0) + 1;
      counts.set(d.name, n);
      const dropped = directiveDrop(d, registry, { where, n, tables });
      if (dropped) out.push(dropped);
    }
  }
  return out;
}
