/** Schemas and helpers shared by the site, page, surface, entry and publish tool families. */

import type { Actor, Asset, ContentEntry, Page, Site } from "@cloudhal/core-contracts";
import {
  ContentEntrySchema,
  PageSchema,
  SectionSchema,
  SiteSchema,
  SnapshotSchema,
} from "@cloudhal/core-contracts";
import type { BlockWriter } from "@cloudhal/core-ts";
import { unknownBlockTypes } from "@cloudhal/core-ts";
import type { BlockRegistry } from "@cloudhal/core-ts/blocks";
import { assetRefsOf } from "@cloudhal/core-ts/media";
import {
  type Catalog,
  type CatalogHolder,
  catalogOfSite,
  createCatalog,
  siteCatalogOf,
} from "@cloudhal/core-ts/surfaces";
import { id, type JsonSchema, str, strip, type ToolContext, ToolError } from "./common.ts";

/**
 * RFC-0051 §3: the catalog of the renderer serving this site — on an admin Worker the site
 * Worker's manifest for that binding (an attached site's own theme blocks), on Node this release's
 * catalog — and its version (never newer than this release's). For reads: `get_catalog`.
 */
export async function siteCatalog(
  site: Site,
  ctx: { store: CatalogHolder },
): Promise<{ catalog: Catalog; version: string }> {
  const resolved = await siteCatalogOf(ctx.store, site.id);
  return { catalog: catalogOfSite(site.theme.name, resolved), version: resolved.version };
}

/**
 * The catalog writes are checked against: the installation's bundled registry, as the store's
 * own validation uses. D2: `checkCatalog` moves patch_draft and import_surface (and the store)
 * to the site registry (`siteCatalog`); until then an attached site's theme blocks stay
 * unchecked here and are kept, as before.
 */
export function bundledCatalog(site: Site, ctx: { store: { blocks: BlockRegistry } }): Catalog {
  return createCatalog({ name: site.theme.name, blocks: ctx.store.blocks });
}

/**
 * RFC-0051 §5: the store stamps `catalogVersion` and ignores a writer's, so the section input does
 * not offer it. A section read back from `get_page` still carries it; it is accepted (and ignored)
 * so a round trip is never refused.
 */
function withoutStoreStamps(schema: JsonSchema): JsonSchema {
  const variants = (schema.oneOf as JsonSchema[] | undefined)?.map((v) => {
    const props = v.properties as Record<string, unknown> | undefined;
    if (!props || !("catalogVersion" in props)) return v;
    const { catalogVersion: _stamp, ...rest } = props;
    return { ...v, properties: rest, patternProperties: { "^catalogVersion$": {} } };
  });
  return variants ? { ...schema, oneOf: variants } : schema;
}

/** Body blocks an agent changes carry it and the MCP channel (RFC-0014 §3). */
export function mcpWriter(ctx: { principal: { actor: Actor } }): BlockWriter {
  return { actor: ctx.principal.actor, via: "mcp" };
}

export const SITE = strip(SiteSchema);
export const PAGE = strip(PageSchema);
export const ENTRY = strip(ContentEntrySchema);
export const SNAPSHOT = strip(SnapshotSchema);
export const SECTION = withoutStoreStamps(strip(SectionSchema));
export type Seo = NonNullable<Page["seo"]>;

/** An article's cover image by asset (RFC-0004): `{ assetId, alt? }`; the store fills in the rest. */
export const COVER_INPUT: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["assetId"],
  description:
    "Cover image from the media library (list_assets, upload_asset). alt overrides the file's own alt text for this article.",
  properties: { assetId: id, alt: str("Alt text for this use", { maxLength: 500 }) },
};

/** The tool input for a page's sections. */
export const sectionInput = {
  type: "array",
  items: SECTION,
  description:
    'Ordered sections; keep existing ids when editing. Typed blocks (a callout, a button, an FAQ, the theme\'s own) are sections with kind "component", a type and its props: list_block_types.',
};

/** The media-library assets a page or article refers to, by id, so previews render them (RFC-0004). */
export async function assetsOf(
  ctx: ToolContext,
  kind: "page" | "contentEntry",
  node: Page | ContentEntry,
): Promise<Map<string, Asset>> {
  const ids = [...new Set(assetRefsOf(kind, node).map((r) => r.assetId))];
  const found = await Promise.all(ids.map((id) => ctx.store.getAsset(id)));
  return new Map(
    found
      .filter((a): a is Asset => a !== undefined && a.siteId === node.siteId)
      .map((a) => [a.id, a]),
  );
}

export function coverImage(input: unknown): NonNullable<ContentEntry["coverImage"]> {
  const c = input as { assetId: string; alt?: string };
  // `src` is written by the store from the asset (invariant 8).
  return { assetId: c.assetId, alt: c.alt ?? "", src: `asset:${c.assetId}` };
}

/** Reported when a write keeps blocks of types this deployment does not know (RFC-0015 §7). */
export const unknownBlocks = {
  type: "array",
  items: { type: "string" },
  description:
    "Block types used here that this site does not know (another theme's?): kept as written, not shown on the site. list_block_types shows the known ones.",
};

export function unknownBlocksOf(
  ctx: ToolContext,
  content: Parameters<typeof unknownBlockTypes>[1],
): { unknownBlocks?: string[] } {
  // D2: report against the site registry once the writers check against it (`checkCatalog`); a
  // name the bundle lacks is still kept unchecked, so it is still reported as unknown here.
  const names = unknownBlockTypes(ctx.store.blocks, content);
  return names.length ? { unknownBlocks: names } : {};
}

export const entryMarkdown = (entry: ContentEntry) =>
  entry.body.format === "markdown" ? entry.body.value : undefined;

/** Agents write markdown only; raw HTML sections are for people in Studio (security review H3). */
export function assertNoHtmlSections(sections: unknown): void {
  if (!Array.isArray(sections)) return;
  for (const s of sections as { kind?: string; format?: string; id?: string }[])
    if (s?.kind === "richText" && s.format !== "markdown")
      throw new ToolError(
        "invalid",
        `section ${s.id ?? ""} uses format "${s.format}"; agents may only write markdown sections`,
      );
}
