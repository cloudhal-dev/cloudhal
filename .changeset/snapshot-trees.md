---
"@cloudhal/storage": minor
"@cloudhal/core-ts": minor
---

Snapshot ref trees, phase 1b-1 of RFC-0059 (#672).

Migration `0043_snapshot_trees` adds the `snapshot_buckets` table and four columns on `snapshots`: `root`, `tree`, `node_count` and `body_bytes`.

**What a tree is.** A snapshot's refs are split into up to 256 buckets. A node's bucket is the first byte of the SHA-256 of its id. Each bucket also records the byte length of every node it holds. A bucket with more than 4,096 refs splits by the second byte. The manifest is stored in the snapshot row, and its SHA-256 is the snapshot's root.

**Who writes trees.** `SnapshotEngine.create` and release apply now write a tree along with the inline `nodes` list. An edit writes only the buckets it changes. Release apply also records `node_history`.

**Which snapshots get one.** A snapshot gets a tree when its parent has one, or when it has no parent. A site whose latest snapshot predates trees keeps writing rows without one until the backfill (1b-2) reaches it.

**Reads.** `snapshotRefs.ref`, `refs` and `diff` read the tree when there is one. A single ref then reads one bucket. The new `snapshotRefs.treeRefs` returns refs with their byte counts.

**Unchanged.** Every row still carries `nodes` in `body`. Readers from the previous release, and a rollback to it, keep working. Snapshot contracts are unchanged.
