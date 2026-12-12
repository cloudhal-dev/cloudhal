---
"@cloudhal/core-ts": minor
"@cloudhal/api": minor
"@cloudhal/mcp-server": minor
---

Snapshots are served as version 2 headers (RFC-0059 §5.2, phase 1c-2, #689).

- **What changes in the answers.** `GET …/snapshots` and `GET …/snapshots/:id` answer a Snapshot v2 header: no `nodes`, and a `refs` that names the snapshot's tree by root, count and bytes. So do the write routes that answer a snapshot: snapshots, rollback, menus, taxonomies, terms, redirects and page-proposal accept. A snapshot the tree backfill has not reached yet is still answered as the v1 snapshot it was written as.
- **Reading the refs.** `GET …/snapshots/:id/refs` (`site:read`) pages through a snapshot's refs a few buckets at a time. It takes an opaque `?cursor=` and `?kind=` (repeated or comma-separated).
- **The v1 shape for one minor.** `?include=nodes` on the list and on the get answers v1 with every ref inline, for one minor.
- **MCP.** The snapshot summaries of write tools, `create_snapshot`, `list_snapshots`, `publish` and `rollback` gain `refs`. `list_snapshots` now reads headers only.
- **core-ts.** `SnapshotRefs` gains `served`/`servedList`, `summary`/`summaries`, `v1`/`v1List` and `page`; `NODE_REF_KINDS` and `decodeRefCursor` are exported.
