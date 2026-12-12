---
"@cloudhal/api": patch
---

A push (`PUT /api/admin/sites/:siteId/bundle`) that the retention sweep's guard refuses now answers `409 conflict` with `details.code: "gc_in_progress"`, which callers retry, instead of `400 bad_request` with the raw constraint text.
