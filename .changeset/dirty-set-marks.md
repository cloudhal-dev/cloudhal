---
"@cloudhal/storage": minor
"@cloudhal/core-ts": minor
"@cloudhal/api": patch
"@cloudhal/mcp-server": patch
"@cloudhal/cli": patch
---

Every write of a node now leaves a mark in the new table `site_dirty`, in the same atomic batch: which version was written, who wrote it and when (RFC-0059, amendment of 2026-12-28, phase A, #941). Nothing reads the marks yet and snapshots are taken as before; later versions build a site's history from them. Migration `0054_site_dirty`; an older version keeps working on the migrated database, and its writes stay recognisable. A save writes one or two rows more, and the table holds at most one row per node, also for deleted ones.

`SiteGraphStore.as(actor)` answers the same store writing as that person or agent, and `openLocalStore` and `importSite` take an `actor`. The REST API, the MCP server and the CLI use it. `RELEASE_EXECUTOR_COST` is 27 (it was 26): a release's pointer move has a mark too.
