---
"@cloudhal/storage": minor
"@cloudhal/core-ts": minor
"@cloudhal/api": patch
"@cloudhal/mcp-server": patch
---

Snapshot reads by what the caller needs (RFC-0059 phase 1a, #671). `store.snapshotRefs` (`SnapshotRefs`) has these methods:
- `header(id)` and `headerOf(siteId, id)`: the snapshot without its node refs.
- `headers(siteId, { reason, runId, releaseId, migration, migrationId, limit })`: newest first, filtered on indexed columns.
- `ref(id, nodeId)`: one ref.
- `refs(id, { kinds, ids })`: all refs, or the matching ones.
- `diff(fromId, toId)`: the refs one snapshot adds, removes or changes against another.

SQLite picks the asked part out of the stored snapshot, so the rest is never sent back or parsed. Callers that only checked that a snapshot exists, needed one node, or filtered on metadata now use these methods. This covers the entry writers' live-version check, publish and rollback, the hold checks, the expiry check, broken blocks, and the REST, MCP and form-publish checks.

Migration `0042_snapshot_columns` adds virtual generated columns over the snapshot body, with indexes: `reason`, `run_id`, `release_id`, `migration` and `migration_id`. There is no backfill. Release recovery and the tags, media and field-operation reverts now find their snapshots by index. Before, they scanned every snapshot body or read up to 1,000 whole snapshots. `getSnapshot`, `latestSnapshot` and `listSnapshots` are unchanged.
