---
"@cloudhal/core-ts": minor
"@cloudhal/cloudflare": patch
"@cloudhal/cli": patch
---

A daily check compares each site's newest snapshot with the site's content (RFC-0059, amendment of 2026-12-28, phase C, #943). When they differ and no recorded edit explains it, it takes a snapshot that is right, named "Daily check", and logs what was wrong. The wrong snapshot stays in the history as it was. This also finds a page that an older version deleted beside a newer one, for example during a rolling upgrade of a self-hosted installation.

- It runs as the system job `snapshots.check`, every hour at :53, on the admin Worker, self-host, `cloudhal studio`, `cloudhal dev` and `cloudhal mcp`. Each site is checked at most once a day, and only when it has a new snapshot. On D1 a check reads about three rows per node.
- On Workers Free, a site of more than 500 nodes, or with more than 20 edits not yet in a snapshot, is compared but not repaired by the check: its next snapshot repairs it. Elsewhere the limits are 20,000 nodes and 500 edits.
- `/api/metrics` has `cloudhal_snapshot_checks_total` by outcome.
- `createSnapshot` takes `onto`, the snapshot it must land on, and throws `SnapshotMovedError` when that is no longer the newest.
