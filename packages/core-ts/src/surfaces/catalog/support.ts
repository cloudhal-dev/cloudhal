/**
 * RFC-0051 §3: which catalog the renderer serving a site draws, the twin of `GateSupport` and
 * `FieldTypeSupport` (`SiteGraphStoreOptions.catalog`).
 *
 * - The admin Worker (Cloudflare and self-host workerd) asks the site Worker over its binding
 *   (`@cloudhal/cloudflare`'s `siteCatalogSupport`): `/__cloudhal/features` for `{ version, hash }`,
 *   then `GET /__cloudhal/catalog` for the manifest, kept per binding in isolate memory.
 * - Node (`cloudhal studio`, `cloudhal mcp`) and the playground render in the same process as the
 *   store: they pass `CATALOG_SUPPORTED`, this release's catalog with the store's own registry.
 * - Without the option (or a site with no site Worker) the answer is `UNSTAMPED_VERSION` with the
 *   store's own registry: what an old site Worker or a restarted isolate counts as.
 *
 * Reads (`get_catalog`, `list_block_types`, `/block-types`, Studio) and, since phase D2, the
 * writers' `checkCatalog` (`../../store/catalog-check.ts`) and the bundle asserts
 * (`../../sync-catalog.ts`) use it. Worker-safe.
 */
import type { BlockRegistry } from "../../blocks.ts";
import { type Catalog, createCatalog, PRIMITIVES } from "./index.ts";
import { CATALOG_VERSION, compareCatalogVersions, UNSTAMPED_VERSION } from "./version.ts";

/** What the renderer serving one site reported (absent parts: the store's own). */
export interface SiteCatalogAnswer {
  /** Its catalog version (`<major>.<minor>`). */
  readonly version: string;
  /** Its manifest hash, once one was read. */
  readonly hash?: string;
  /** Built from its manifest's blocks; absent: the store's own registry (the admin's bundle). */
  readonly blocks?: BlockRegistry;
  /** The primitives it draws; absent: all of this release's. */
  readonly primitives?: readonly string[];
  /** Primitives its theme omits. */
  readonly omit?: readonly string[];
}

export interface CatalogSupport {
  /**
   * The catalog of the renderer serving `siteId`. `names` are the block or component names the
   * caller is about to use: one the held manifest lacks makes the admin ask the site again.
   */
  catalog(
    siteId: string,
    options?: { readonly names?: readonly string[] },
  ): Promise<SiteCatalogAnswer>;
}

/** Node and the playground: the renderer is this process, at this release's catalog. */
export const CATALOG_SUPPORTED: CatalogSupport = {
  catalog: async () => ({ version: CATALOG_VERSION }),
};

/** What a site counts as before (or without) an answer: catalog 1.0, the store's own blocks. */
export const CATALOG_BASELINE: SiteCatalogAnswer = Object.freeze({ version: UNSTAMPED_VERSION });

/** A site's catalog as the admin describes it: the registry, the version, the omitted primitives. */
export interface SiteCatalog {
  /** The older of the site's version and this release's: the admin describes no newer entries. */
  readonly version: string;
  readonly hash?: string;
  readonly blocks: BlockRegistry;
  /** Primitives not to offer: the theme's `omit` and any the site's renderer does not draw. */
  readonly omit: readonly string[];
  /** Of those, the primitives the site's renderer does not draw (an older release's renderer). */
  readonly unsupported: readonly string[];
  /** `site`: from the site's manifest; `bundle`: the store's own registry. */
  readonly source: "site" | "bundle";
}

/** The store's parts this needs (`SiteGraphStore` has both). */
export interface CatalogHolder {
  readonly blocks: BlockRegistry;
  readonly catalog?: CatalogSupport | undefined;
}

/** The catalog of the renderer serving `siteId`, with the store's own registry as the fallback. */
export async function siteCatalogOf(
  store: CatalogHolder,
  siteId: string,
  options?: { readonly names?: readonly string[] },
): Promise<SiteCatalog> {
  const answer = store.catalog ? await store.catalog.catalog(siteId, options) : CATALOG_BASELINE;
  const drawn = answer.primitives ? new Set(answer.primitives) : undefined;
  const missing = drawn ? PRIMITIVES.filter((p) => !drawn.has(p.name)).map((p) => p.name) : [];
  const newer = compareCatalogVersions(answer.version, CATALOG_VERSION) > 0;
  return {
    version: newer ? CATALOG_VERSION : answer.version,
    ...(answer.hash ? { hash: answer.hash } : {}),
    blocks: answer.blocks ?? store.blocks,
    omit: [...new Set([...(answer.omit ?? []), ...missing])],
    unsupported: missing,
    source: answer.blocks ? "site" : "bundle",
  };
}

/** The surface catalog for a site's theme (`<theme>@<major>`) over its renderer's catalog. */
export function catalogOfSite(theme: string, site: SiteCatalog): Catalog {
  return createCatalog({ name: theme, blocks: site.blocks, omit: site.omit });
}
