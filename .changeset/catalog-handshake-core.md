---
"@cloudhal/core-ts": minor
---

RFC-0051 §3, phase D1 (the catalog handshake's data). `@cloudhal/core-ts/surfaces` gains:
- `buildCatalogManifest({ blockTypes, omit, theme })`: the site Worker's catalog manifest (`CATALOG_VERSION`, the primitives, the theme's omit list and its block types as full data, words as per-locale maps, theme types a built-in shadows left out), with a `hash` that is SHA-256 over its canonical JSON (key order never matters), validated with the precompiled `catalog-manifest` validator; `catalogManifestHash` and `manifestBlock`;
- `manifestBlockTypes(data)`: the admin's arrival check (the contract, then `checkBlockType` per block; a failing or duplicate block is left out and reported);
- `CatalogSupport`, `CATALOG_SUPPORTED` and `CATALOG_BASELINE`, and `siteCatalogOf(store, siteId, { names })` / `catalogOfSite(theme, siteCatalog)`: the catalog of the renderer serving a site, with the store's own registry as the fallback, at the older of the site's version and this release's.

`SiteGraphStoreOptions.catalog` (and `SiteGraphStore.catalog`) carries the capability; `openLocalStore` passes `CATALOG_SUPPORTED`. Without it a site counts as catalog 1.0 with the store's `blocks`. Writes are unchanged: they still validate against `SiteGraphStore.blocks` (phase D2 adds `checkCatalog`).
