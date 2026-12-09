---
"@cloudhal/storage": minor
"@cloudhal/core-ts": minor
"@cloudhal/cloudflare": patch
---

Per-node history (#644). Migration `0041_node_history` adds the `node_history` table. Every snapshot now writes one row in that table for each node it adds, changes or removes compared with its parent, in the same batch as the snapshot itself.
- `nodeHistory(sql, siteId, nodeId, { limit, cursor })` reads one node's log, newest first.
- `removedAt(sql, siteId, nodeIds)` says when nodes were removed. The admin Worker's hourly comments job uses it to date deleted entries.

The table starts empty, so readers fall back to the snapshots for anything older. The comments job keeps its old scan for entries the history doesn't cover.
