---
"@cloudhal/storage": minor
"@cloudhal/core-ts": patch
---

RFC-0059 3a-E2 (#792): migration `0050_drop_snapshot_blobs` drops the `snapshot_blobs` table and its index. Nothing has written or read the table since 0.18.0 (#769); snapshot buckets (`bucket_blobs`) are the only media root. Site deletion no longer lists it.

**Rollback:** once this migration has run, never roll back below 0.18.0. Releases before 0.18.0 write `snapshot_blobs` on every snapshot and release publish, and fail without the table. Rolling back to 0.18.x stays safe.
