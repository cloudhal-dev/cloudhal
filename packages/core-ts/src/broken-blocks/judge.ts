/**
 * RFC-0051 §4 "Tools": one node's broken blocks, as `list_broken_blocks` rows. Every place §4
 * lists, judged with the drop rules the renderer uses (`../surfaces/drops.ts`):
 *
 * - a page: component sections, surface sections and markdown rich-text sections
 *   (`sections/<id>`);
 * - an entry: its markdown body (`body`) and its collection's rich-text field values, top level
 *   (`fields/<key>`) and inside repeater items (`fields/<key>/<i>/<sub>`);
 * - the site: the footer region (`footer`).
 *
 * **Against what.** The site's catalog (`siteCatalogOf`): on an admin Worker the site Worker's
 * manifest, on Node this release's. When the admin holds no confirmed manifest for the site's
 * Worker (`unconfirmed`), its own bundle is not the site's theme: a theme block's drop (unknown or
 * props, a lowercase name that is not a built-in) is not reported, since the admin cannot tell;
 * primitives, built-ins and structure still are (owner decision 2026-12-05).
 *
 * **`migratable`**: every read migrates already (RFC-0051 §5), so a drop that is listed is one
 * the read-time migrations alone do not fix. It is true when `repair_blocks` would make the node
 * draw: the migrations, then the deterministic repairs of RFC-0020 §6 (unknown props deleted,
 * required settings filled from the type's example, motion and child lists fixed; `./repair.ts`),
 * never a guessed name. Markdown (bodies, rich text, field values) is never rewritten by a
 * repair, so its drops are never migratable. Pure; Worker-safe.
 */
import type {
  ComponentSection,
  ContentEntry,
  FieldDefinition,
  Page,
  Section,
  Site,
  SurfaceSection,
} from "@cloudhal/core-contracts";
import { isBuiltInBlock } from "../block-names.ts";
import { fieldDefinitions, isRecord } from "../fields/types.ts";
import type { Catalog } from "../surfaces/catalog/index.ts";
import type { CatalogMigrations } from "../surfaces/catalog/removed.ts";
import { keptWhenUnconfirmed } from "../surfaces/catalog/support.ts";
import {
  componentSectionDrop,
  type Dropped,
  type DropReason,
  markdownDrops,
  surfaceDrops,
} from "../surfaces/drops.ts";
import { repairSection } from "./repair.ts";

/** The nodes that hold blocks. */
export type BrokenNodeKind = "site" | "page" | "contentEntry";

/** One `list_broken_blocks` row: a dropped component, block, directive or surface. */
export interface BrokenBlock {
  /** The page, entry or site (the footer region) holding it. */
  readonly nodeId: string;
  readonly nodeKind: BrokenNodeKind;
  /** The node's title (a page's or entry's) or the site's name. */
  readonly title: string;
  /** `sections/<id>`, `footer`, `body`, `fields/<key>` (`Dropped.where`). */
  readonly where: string;
  /** The dropped node, unique in `where` (`Dropped.id`). */
  readonly componentId: string;
  /** The component or block type as stored (absent when a whole surface goes). */
  readonly component?: string;
  readonly reason: DropReason;
  /** What does not check, as `path message` lines. */
  readonly issues: readonly string[];
  /** `repair_blocks` would make it draw (see the module comment). */
  readonly migratable: boolean;
}

/** What a node is judged against: the site's catalog and the migration tables. */
export interface Judge {
  /** The site's catalog (`catalogOfSite`): primitives it draws and its block registry. */
  readonly catalog: Catalog;
  /** The catalog version the site's renderer draws. */
  readonly version: string;
  /** The admin holds no confirmed manifest for the site's Worker. */
  readonly unconfirmed: boolean;
  readonly tables: CatalogMigrations;
}

/** A theme block's drop the admin cannot judge for an unconfirmed site. */
const unjudged = (judge: Judge, d: Dropped): boolean =>
  judge.unconfirmed &&
  d.component !== undefined &&
  keptWhenUnconfirmed(d.component) &&
  !isBuiltInBlock(d.component);

type Versioned = SurfaceSection | ComponentSection;

const isVersioned = (s: Section): s is Versioned => s.kind === "surface" || s.kind === "component";

/** The drops of one section at `where` (a page's section or the footer region). */
export function sectionDrops(s: Section, where: string, judge: Judge): Dropped[] {
  const { catalog, tables } = judge;
  if (s.kind === "component") {
    const d = componentSectionDrop(s, catalog.blocks, where, tables);
    return d ? [d] : [];
  }
  if (s.kind === "surface") return surfaceDrops(s, catalog, where, tables);
  if (s.kind === "richText" && s.format === "markdown")
    return markdownDrops(s.body, catalog.blocks, where, tables);
  return [];
}

/** Rows for a section's drops, `migratable` from what its repair would fix. */
function sectionRows(
  s: Section,
  where: string,
  node: Pick<BrokenBlock, "nodeId" | "nodeKind" | "title">,
  judge: Judge,
): BrokenBlock[] {
  const drops = sectionDrops(s, where, judge).filter((d) => !unjudged(judge, d));
  if (drops.length === 0) return [];
  const fixed = isVersioned(s) ? (repairSection(s, where, judge)?.fixed ?? new Set()) : new Set();
  return drops.map((d) => row(node, d, fixed.has(d.id)));
}

function row(
  node: Pick<BrokenBlock, "nodeId" | "nodeKind" | "title">,
  d: Dropped,
  migratable: boolean,
): BrokenBlock {
  return {
    ...node,
    where: d.where,
    componentId: d.id,
    ...(d.component !== undefined ? { component: d.component } : {}),
    reason: d.reason,
    issues: [...d.issues],
    migratable,
  };
}

/** A page's broken blocks, in section order. */
export function pageBrokenBlocks(page: Page, judge: Judge): BrokenBlock[] {
  const node = { nodeId: page.id, nodeKind: "page" as const, title: page.title };
  return page.sections.flatMap((s) => sectionRows(s, `sections/${s.id}`, node, judge));
}

/** The site's broken blocks: its footer region (RFC-0025 §2). */
export function siteBrokenBlocks(site: Site, judge: Judge): BrokenBlock[] {
  const region = site.chrome?.footer?.region;
  if (!region) return [];
  return sectionRows(
    region,
    "footer",
    { nodeId: site.id, nodeKind: "site", title: site.name },
    judge,
  );
}

/** The rich-text values of an entry's own fields, by value path (`fields/<key>[/<i>/<sub>]`). */
export function markdownFieldValues(
  defs: readonly FieldDefinition[],
  fields: Readonly<Record<string, unknown>> | undefined,
): [path: string, markdown: string][] {
  const out: [string, string][] = [];
  if (!fields) return out;
  for (const def of defs) {
    const value = Object.hasOwn(fields, def.key) ? fields[def.key] : undefined;
    if (def.type === "richText" && typeof value === "string")
      out.push([`fields/${def.key}`, value]);
    if (def.type !== "repeater" || !Array.isArray(value)) continue;
    const subs = def.fields.filter((f) => f.type === "richText").map((f) => f.key);
    value.forEach((item, i) => {
      if (!isRecord(item)) return;
      for (const sub of subs) {
        const v = Object.hasOwn(item, sub) ? item[sub] : undefined;
        if (typeof v === "string") out.push([`fields/${def.key}/${i}/${sub}`, v]);
      }
    });
  }
  return out;
}

/** An entry's broken blocks: its markdown body, then its rich-text field values. */
export function entryBrokenBlocks(
  entry: ContentEntry,
  judge: Judge,
  site: Pick<Site, "collections">,
): BrokenBlock[] {
  const node = { nodeId: entry.id, nodeKind: "contentEntry" as const, title: entry.title };
  const registry = judge.catalog.blocks;
  const drops: Dropped[] =
    entry.body.format === "markdown"
      ? markdownDrops(entry.body.value, registry, "body", judge.tables)
      : [];
  for (const [path, md] of markdownFieldValues(
    fieldDefinitions(site, entry.collection),
    entry.fields,
  ))
    drops.push(...markdownDrops(md, registry, path, judge.tables));
  return drops.filter((d) => !unjudged(judge, d)).map((d) => row(node, d, false));
}

/** Any node's broken blocks (`undefined` kinds hold none). */
export function nodeBrokenBlocks(
  node: { kind: string; body: unknown },
  judge: Judge,
  site: Pick<Site, "collections">,
): BrokenBlock[] {
  if (node.kind === "page") return pageBrokenBlocks(node.body as Page, judge);
  if (node.kind === "contentEntry")
    return entryBrokenBlocks(node.body as ContentEntry, judge, site);
  if (node.kind === "site") return siteBrokenBlocks(node.body as Site, judge);
  return [];
}
