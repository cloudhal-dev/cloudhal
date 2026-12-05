---
"@cloudhal/api": minor
---

`unknown_component` answers 422 and `catalog_unsupported` 409 (RFC-0051 §3). Build chat builds against the site's own catalog and passes the store's catalog refusals to the model as lines naming what fits, without reading the page again. Push (`PUT /api/admin/sites/:siteId/bundle`) checks the bundle against the site Worker's catalog: 409 `catalog_unsupported` for a built-in it cannot draw, other names kept and reported as `unknownBlocks`.
