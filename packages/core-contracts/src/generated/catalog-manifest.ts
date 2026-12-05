/* eslint-disable */
/* biome-ignore-all lint: generated */
/**
 * GENERATED FILE — DO NOT EDIT.
 * Source: packages/core-contracts/schemas/*.schema.json  (run `pnpm gen`)
 */

/**
 * RFC-0051 §1: a catalog version, `<major>.<minor>`, compared numerically (1.10 > 1.7). Content without one counts as 1.0.
 *
 * This interface was referenced by `CatalogManifest`'s JSON-Schema
 * via the `definition` "CatalogVersion".
 */
export type CatalogVersion = string;

/**
 * RFC-0051 §3: the catalog a site Worker renders, served by `GET /__cloudhal/catalog`: the catalog version, the primitives it draws and those its theme omits, and the theme's own block types as data. The admin checks each block with `checkBlockType` when it arrives and builds the binding's block registry from them. Not a graph node: no `rev`.
 */
export interface CatalogManifest {
  schemaVersion: 1;
  catalogVersion: CatalogVersion;
  /**
   * Lower-case hex SHA-256 of the manifest's canonical JSON without `hash`; `/__cloudhal/features` reports it as `catalog.hash`.
   */
  hash: string;
  theme?: {
    name: string;
  };
  /**
   * The built-in primitives this renderer draws, by name (PascalCase).
   */
  primitives?: string[];
  /**
   * Primitives the theme does not render (RFC-0018 `catalog`).
   */
  omit?: string[];
  /**
   * The theme's block types (RFC-0015 §6), each as full `BlockType` data. Built-ins are not listed: every renderer of this catalog version has them.
   */
  blocks?: CatalogManifestBlock[];
}
export interface CatalogManifestBlock {
  name: string;
  title: CatalogText;
  description?: CatalogText;
  icon?: string;
  category?: "text" | "media" | "layout" | "data";
  /**
   * @minItems 1
   */
  where: ["section" | "body", ...("section" | "body")[]];
  stability: "stable" | "experimental" | "deprecated";
  content?: "markdown" | "none";
  /**
   * The RFC-0015 props schema (a JSON Schema subset), checked by `checkBlockType`, not by this contract.
   */
  props: {
    [k: string]: unknown | undefined;
  };
  /**
   * `{ props, markdown? }`, checked against `props` by `checkBlockType`.
   */
  example?: {
    [k: string]: unknown | undefined;
  };
  /**
   * RFC-0050 §7: the hero surface a section block paints under a transparent header.
   */
  overlaysHeader?: "inverse" | "brand" | "accent" | "gradient";
}
/**
 * A block's words, one per UI locale (`en` required, which `checkBlockType` checks). A block type's plain string arrives as `{ "en": … }`.
 *
 * This interface was referenced by `CatalogManifest`'s JSON-Schema
 * via the `definition` "CatalogText".
 */
export interface CatalogText {
  [k: string]: string | undefined;
}
