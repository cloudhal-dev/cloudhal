---
"@cloudhal/cloudflare": minor
---

RFC-0051 §3: the admin Worker (Cloudflare and self-host workerd) keeps one block registry per site Worker binding, built from that Worker's catalog manifest (`siteCatalogSupport` in `src/catalog.ts`, wired through `siteSupport`, held in isolate memory). It asks `/__cloudhal/features` again when a caller names a block the held manifest lacks, refetches the manifest when the hash moved, and counts a binding as catalog 1.0 with its own bundle after a restart, for an old site Worker or without a binding. `siteFeatures` also reports `catalog`; `SiteConfirmations` gains an optional `catalog`. The playground passes `CATALOG_SUPPORTED`. Reads only in this phase: `get_catalog`, `list_block_types` and `/block-types` now describe an attached site's own theme blocks.
