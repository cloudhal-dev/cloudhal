/** Write-time checks the store runs that are not JSON Schema: paths, theme config, body blocks. */
import type { NodeRef, Section } from "@cloudhal/core-contracts";
import { BLOCK_LIMITS, type PropsSchema, sectionSchema, validateProps } from "../blocks.ts";
import { bodyDirectives } from "../body-blocks.ts";
import { checkDirective } from "../directives.ts";
import { InvariantError } from "../errors.ts";
import { isReservedMediaPath } from "../media/types.ts";
import { SEARCH_PATH } from "../search.ts";
import { surfaceIssuesWithAllowed, withAllowed } from "../surfaces/alternatives.ts";
import type { Catalog } from "../surfaces/catalog/index.ts";
import { checkBodySurfaces, checkPageSurfaces } from "../surfaces.ts";

import type { SnapshotDiff } from "./types.ts";

/**
 * Invariant 12 (RFC-0004): `/media/<16 hex>/…` belongs to the media route; RFC-0019 §3: `/search`
 * to the site's search page.
 */
export function checkReservedPath(path: string | undefined, current?: string): void {
  if (path && isReservedMediaPath(path))
    throw new InvariantError(
      "reserved_path",
      `${path} is reserved for media URLs (/media/<16 hex>/…); choose another path`,
    );
  // A page that already had the path (before search existed) keeps it; it wins over search.
  if (path === SEARCH_PATH && current !== SEARCH_PATH)
    throw new InvariantError(
      "reserved_path",
      `${path} is the site's search page; choose another path`,
    );
}

/** Set difference of node refs by id; a node is "changed" when its hash differs. */
export function diffNodeRefs(before: readonly NodeRef[], after: readonly NodeRef[]): SnapshotDiff {
  const b = new Map(before.map((n) => [n.id, n]));
  const a = new Map(after.map((n) => [n.id, n]));
  const added: NodeRef[] = [];
  const removed: NodeRef[] = [];
  const changed: Array<{ before: NodeRef; after: NodeRef }> = [];
  for (const [id, node] of a) {
    const prev = b.get(id);
    if (!prev) added.push(node);
    else if (prev.hash !== node.hash) changed.push({ before: prev, after: node });
  }
  for (const [id, node] of b) if (!a.has(id)) removed.push(node);
  return { added, removed, changed };
}

/** A site's design settings must fit the theme's schema when they change (RFC-0017 §1). */
export function checkThemeConfig(
  schema: PropsSchema | undefined,
  config: Record<string, unknown> | undefined,
  stored: Record<string, unknown> | undefined,
): void {
  if (!schema || config === undefined) return;
  if (stored !== undefined && JSON.stringify(stored) === JSON.stringify(config)) return;
  const issues = validateProps(schema, config);
  if (issues.length)
    throw new InvariantError(
      "invalid_props",
      `theme settings: ${issues.map((i) => `${i.path || "settings"} ${i.message}`).join("; ")}`,
      { type: "theme", issues },
    );
}

/** RFC-0020 §5: a body's ```surface fences follow the same rules as page surfaces. */
export function checkBodyFences(catalog: Catalog, markdown: string, where: string): void {
  if (!markdown.includes("surface")) return;
  const issues = checkBodySurfaces(markdown, catalog);
  if (issues.length)
    throw new InvariantError(
      "invalid_surface",
      `${where}: ${issues.map((i) => `${i.path} ${i.message}`).join("; ")}`,
      { issues },
    );
}

/**
 * Body directives of known types must fit them (RFC-0015 §7); unknown names are judged by
 * `checkCatalog` (kept when stored). Issues name what fits at their pointers (RFC-0051 §3).
 */
export function checkBodyDirectives(catalog: Catalog, markdown: string, where: string): void {
  checkBodyFences(catalog, markdown, where);
  if (!markdown.includes("::")) return;
  for (const d of bodyDirectives(markdown)) {
    const issues = checkDirective(catalog.blocks, d);
    if (issues?.length) {
      const type = catalog.blocks.get(d.name);
      throw new InvariantError(
        "invalid_props",
        `${where}: ${d.name}: ${issues.map((i) => `${i.path || "props"} ${i.message}`).join("; ")}`,
        { type: d.name, issues: withAllowed(type && sectionSchema(type), issues) },
      );
    }
  }
}

/**
 * RFC-0015 §7 and RFC-0020 §1 over a page's (or a region's) sections, against the site's catalog:
 * surfaces hold together, component sections of known types follow their props schema (unknown
 * types are capped at the prop limit; whether their names may be written is `checkCatalog`'s),
 * markdown sections' directives fit. With `changed` (RFC-0051 §3) only those sections are checked,
 * so a write never fails on what is stored and left alone. `where` opens the message.
 */
export function checkComponentSections(
  catalog: Catalog,
  sections: readonly Section[],
  where: string,
  changed?: ReadonlySet<string>,
): void {
  const { blocks } = catalog;
  const surfaceIssues = sections.some((s) => s.kind === "surface")
    ? checkPageSurfaces(sections, catalog, changed)
    : [];
  if (surfaceIssues.length)
    throw new InvariantError(
      "invalid_surface",
      `${where}: ${surfaceIssues.map((i) => `${i.path} ${i.message}`).join("; ")}`,
      { issues: surfaceIssuesWithAllowed(sections, catalog, surfaceIssues) },
    );
  for (const section of sections) {
    if (changed && !changed.has(section.id)) continue;
    if (section.kind === "richText" && section.format === "markdown")
      checkBodyDirectives(catalog, section.body, `section ${section.id}`);
    if (section.kind !== "component") continue;
    const issues =
      Object.keys(section.props).length > BLOCK_LIMITS.props
        ? [{ path: "", message: `at most ${BLOCK_LIMITS.props} props` }]
        : (blocks.checkSection(section.type, section.props) ?? []);
    if (issues.length) {
      const type = blocks.get(section.type);
      throw new InvariantError(
        "invalid_props",
        `section ${section.id} (${section.type}): ${issues.map((i) => `${i.path || "props"} ${i.message}`).join("; ")}`,
        {
          sectionId: section.id,
          type: section.type,
          issues: withAllowed(type && sectionSchema(type), issues),
        },
      );
    }
  }
}
