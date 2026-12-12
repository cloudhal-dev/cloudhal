---
"@cloudhal/core-ts": minor
"@cloudhal/api": minor
"@cloudhal/cli": minor
---

Deleting a site removes all of its own objects (RFC-0059 3a-D, #768).

- **Node bodies:** the site's bodies under `nodes/<siteId>/` are now removed too. Global `nodes/<hash>.json` bodies may be shared with other sites, so they stay.
- **Objects before rows:** `deleteSiteData` deletes objects first, through `listPage`/`deleteMany` where the store has them. It takes `{ maxObjects }`. When the budget runs out, it answers `more: true` before touching any row, and calling it again continues.
- **Admin API:** `DELETE /api/admin/sites/:siteId` deletes at most 5,000 objects per call and answers `202 { more: true }` while objects remain.
- **CLI:** `cloudhal site delete --remote` repeats the call until the site is gone.
