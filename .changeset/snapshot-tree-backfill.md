---
"@cloudhal/storage": minor
"@cloudhal/core-ts": minor
"@cloudhal/cloudflare": minor
"@cloudhal/cli": patch
---

The snapshot tree backfill, phase 1b-2 of RFC-0059 (#684).

`backfillSnapshotTrees` gives a tree to every snapshot written before trees. Within a site it works newest first. The first row it converts switches that site's new writes to trees. Each later row reuses the tree done just before it.

Every node ref in a tree records the size of the body it points to. The backfill gets that size from:
- the base tree;
- the working copy;
- the stored body's size, read with a blob `head` call.

`head` calls are budgeted, since each one is a subrequest. When a run stops part-way, the sizes it learned are kept in `snapshot_hash_bytes` (migration `0044_snapshot_hash_bytes`). That table is emptied once a site is done.

Rows whose body has no node list are set aside, so the backfill never picks them again.

Where it runs:
- **Cloudflare:** the admin Worker's `snapshots.trees` system job, every five minutes. On Workers Free it does about two rows per run within 20 statements; on Paid, up to 200 rows.
- **Self-host:** the same job, on workerd's cron.
- **`cloudhal studio`:** in the background at start, with no limit.
- **Bundle import:** it builds the added snapshots' trees, using the bundle's own bodies for the sizes. Import also records the added snapshots' `node_history` against their parents.
