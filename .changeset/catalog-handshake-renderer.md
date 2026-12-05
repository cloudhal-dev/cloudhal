---
"@cloudhal/astro-renderer": minor
---

RFC-0051 §3: the site Worker's `/__cloudhal/features` adds `catalog: { version, hash }`, and a new `GET /__cloudhal/catalog` on the same purge token answers the catalog manifest (`no-store`). Both live in `src/catalog-route.ts`. The theme's block types come from `virtual:cloudhal/theme-data`'s `blockTypes` (`src/blocks.ts`), which the integration serves with or without kit mode; the manifest is built once per isolate. A theme whose data does not load keeps `features` answering without `catalog` (the admin then counts the Worker as catalog 1.0) and gets a 500 from the catalog route.
