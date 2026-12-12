---
"@cloudhal/core-ts": minor
"@cloudhal/storage": minor
"@cloudhal/api": minor
---

Snapshot rows with a tree store only their header (RFC-0059 1b-3, #685). The three row writers (`createSnapshot`, release apply, bundle import) write `body` without `nodes` when they write the tree; a site whose latest snapshot predates trees keeps writing full rows until the backfill reaches it. `getSnapshot`, `latestSnapshot`, `listSnapshots`, the `@1` export and the built-in automations rebuild the refs from the tree (`snapshotRefs.many` reads several snapshots with their shared records once). The `snapshots.trees` backfill now also strips `nodes` from the rows it converts and, within its row budget, from rows written by 0.14–0.16 that have a tree; migration 0049 adds the partial indexes that find them (`snapshots_inline_nodes`, `snapshots_invalid`). `GET /api/admin/features?siteId=` adds `snapshots: "tree/1"` once that site has no row left without a tree, invalid, or with inline `nodes` (`snapshotFormat`). An agent edit's row is now a header of about 1 KB at any site size.

**Upgrading:** once the backfill has stripped a site's rows, a deployment running 0.16 or older can no longer read them in full (`getSnapshot` there expects inline `nodes`). After this release has run its backfill, roll back only to 0.17 or newer.
