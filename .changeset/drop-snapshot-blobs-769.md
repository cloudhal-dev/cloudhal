---
"@cloudhal/core-ts": minor
"@cloudhal/cli": minor
---

RFC-0059 3a-E (#769): `snapshot_blobs` is no longer written or read. Snapshot buckets (`bucket_blobs`) are now a snapshot's only media root. The table itself is dropped a minor later (#792), so rolling back one release stays safe.

- A snapshot no longer reads every asset body. It takes each blob asset's SHA-256 from the asset's row.
- Media collection skips a site whose roots are incomplete, and says why (`GcResult.skipped`). That covers `cloudhal media gc` and the retention sweep's media phase. A site is skipped while it has any of:
  - `legacy_snapshots`: a snapshot without a tree;
  - `invalid_snapshots`: a snapshot whose tree could not be built;
  - `bucket_blobs_pending`: a bucket whose rows the `snapshots.blobs` job has not recorded.
- `cloudhal media gc` records a local site's pending buckets first.
- `CLOUDHAL_GC` now defaults to `on` for buckets and media. Packs and bundles stay `on`, and bodies stay `report` (#787). To keep the old defaults, set `CLOUDHAL_GC=buckets:report,media:report`.
