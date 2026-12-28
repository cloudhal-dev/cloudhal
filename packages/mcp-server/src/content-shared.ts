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
import { assetRefsOf } from "@cloudhal/core-ts/media";
import {
  type Catalog,
  type CatalogHolder,
  catalogOfSite,
  siteCatalogOf,
} from "@cloudhal/core-ts/surfaces";
import { id, type JsonSchema, obj, str, strip, type ToolContext, ToolError } from "./common.ts";
import { defsClosure } from "./schema-transforms.ts";

/**
 * RFC-0051 §3: the catalog of the renderer serving this site — on an admin Worker the site
 * Worker's manifest for that binding (an attached site's own theme blocks), on Node this release's
 * catalog — and its version (never newer than this release's). For `get_catalog` and the surface
 * importer's catalog id; the writers check against the same catalog (`checkCatalog`).
 */
export async function siteCatalog(
  site: Site,
  ctx: { store: CatalogHolder },
): Promise<{ catalog: Catalog; version: string }> {
  const resolved = await siteCatalogOf(ctx.store, site.id);
  return { catalog: catalogOfSite(site.theme.name, resolved), version: resolved.version };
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

/**
 * #645: the Snapshot contract without `nodes` (`snapshotSummary`'s shape), derived so it follows
 * the contract; only the `$defs` the rest still reaches are kept. The contract is a `oneOf` on
 * `schemaVersion` (RFC-0059 §5.1): the summary is the version 1 header plus version 2's `refs`
 * (phase 1c-2, #689), present once the snapshot has a tree.
 */
function withoutNodes(schema: JsonSchema): JsonSchema {
  const variants = (schema.oneOf as JsonSchema[] | undefined) ?? [];
  const has = (key: string) => variants.find((v) => key in ((v.properties ?? {}) as object));
  const v1 = has("nodes");
  const v2 = has("refs");
  if (!v1 || !v2) throw new Error("the Snapshot contract has no version with nodes or refs");
  const { properties: all, required: req, title: _t, description: _d, ...rest } = v1;
  const { nodes: _nodes, ...properties } = all as Record<string, JsonSchema>;
  const { refs, squashedInto } = v2.properties as Record<string, JsonSchema>;
  const summary: JsonSchema = {
    ...rest,
    title: "SnapshotSummary",
    description:
      "A snapshot (the site's node set at one instant) without its node refs: `summary` counts the nodes it added, changed and removed; `refs` names its tree (root, count, bytes) once it has one; diff_snapshots and diff_node compare two snapshots node by node; `squashedInto` names the later snapshot this one was folded into, which gave up its content.",
    properties: { ...properties, refs, squashedInto } as JsonSchema,
    required: (req as string[]).filter((k) => k !== "nodes"),
  };
  return { ...summary, $defs: defsClosure(schema, summary) };
}

/** Body blocks an agent changes carry it and the MCP channel (RFC-0014 §3). */
export function mcpWriter(ctx: { principal: { actor: Actor } }): BlockWriter {
  return { actor: ctx.principal.actor, via: "mcp" };
}

export const SITE = strip(SiteSchema);
export const PAGE = strip(PageSchema);
export const ENTRY = strip(ContentEntrySchema);
export const SNAPSHOT_SUMMARY = withoutNodes(strip(SnapshotSchema));
/** A write's result: the node it wrote under `key`, and the snapshot after it (summarized). */
export const withSnapshot = (key: string, schema: JsonSchema): JsonSchema =>
  obj({ [key]: schema, snapshot: SNAPSHOT_SUMMARY }, [key, "snapshot"]);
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
