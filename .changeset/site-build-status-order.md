---
"@cloudhal/api": patch
"@cloudhal/cli": patch
---

`GET /api/sites/:id/site-build` reads the rebuild queue's state before the last `site.build` row (#338). Read after, a build that ended during the request answered `idle` beside the previous build's row, so Studio could show the earlier build as the latest. `cloudhal studio`'s handle has `siteBuild.idle()` when `CLOUDHAL_SITE_BUILD` is on: it resolves once nothing is queued or running, with every finished build recorded.
