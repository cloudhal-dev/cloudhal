---
"@cloudhal/mcp-server": patch
"@cloudhal/api": patch
---

RFC-0051 §3: `get_catalog`, `list_block_types` and `GET /api/sites/:siteId/block-types` read the registry of the renderer serving the site (`siteCatalogOf`): on an admin Worker an attached site's own theme blocks, without the installation's; `get_catalog`'s `catalogVersion` is the site's. `patch_draft`, `import_surface` and the `unknownBlocks` reports still use the installation's bundle, as the store's validation does, until phase D2.
