---
"@cloudhal/storage": minor
"@cloudhal/core-ts": minor
"@cloudhal/cloudflare": minor
"@cloudhal/cli": minor
---

Media roots from snapshot buckets (RFC-0059 §4.2, phase 3a-A, #763).

- **Storage:** migration `0046_bucket_blobs` adds `bucket_blobs (site_id, bucket_hash, asset_id, sha256)`, `snapshot_buckets.blobs` (NULL until a record's rows are recorded) and two partial indexes, on SQLite, D1 and Durable Object SQLite.
- **Core:** every snapshot writes the `bucket_blobs` rows of the bucket records it adds, in its own batch, from the asset bodies it already reads. Release apply takes them from the pinned items' blobs and copies unchanged assets' rows from the base bucket by asset id. `backfillBucketBlobs` records the rest (buckets from before the migration, imports, the tree backfill), budgeted and resumable. `collectMediaGarbage` moves to `media-gc.ts` (same API) and also keeps blobs named by `bucket_blobs` or pinned by a release that can still publish: a draft or scheduled release no longer loses a pinned asset's bytes after its node is deleted. Site deletion removes the rows. `snapshot_blobs` is still written.
- **Cloudflare:** the admin Worker's `snapshots.blobs` system job, every five minutes at :x4 and :x9. On Workers Free it looks at up to 100 records within 12 statements; on Paid, up to 2,000. Self-host runs it on workerd's cron.
- **CLI:** `cloudhal studio` runs the backfill once at start, after the tree backfill.
