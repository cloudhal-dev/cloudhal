---
"@cloudhal/api": minor
---

RFC-0051 §4: `GET /api/sites/:siteId/broken-blocks` (`content:read`) and `POST /api/sites/:siteId/broken-blocks/repair` (`content:write`; drafts only, one snapshot, audited as `repair_blocks`), and the deploy audit `POST /api/admin/sites/:siteId/catalog/check` (deploy token, as the operator): it waits briefly for the site Worker to report the deployed catalog hash, then counts the published drops into an audit row `catalog.check`; 409 `catalog_pending` when the hash does not match in time, `catalog_unavailable` when the deployment asks no site Worker.
