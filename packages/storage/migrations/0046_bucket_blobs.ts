import type { Migration } from "../src/migrate.ts";

/**
 * Media roots from snapshot buckets (RFC-0059 §4.2, phase 3a-A, #763).
 *
 * `bucket_blobs` holds the media SHA-256 of every blob asset a leaf bucket of `snapshot_buckets`
 * refers to, one row per asset ref, written once with the bucket. Media named by any bucket is a
 * GC root, so `snapshot_blobs` (one row per snapshot × asset) can go once every bucket is recorded
 * (3a-E, #769). `asset_id` goes beyond the RFC's columns (ADR-0060 amendment): release apply and
 * publish holds copy an unchanged asset's row from the base bucket in SQL, without reading bodies.
 *
 * `snapshot_buckets.blobs`:
 * - NULL: the record's rows are not recorded yet (written before 0046, by an import, by the tree
 *   backfill, or by a writer that could not know an asset's SHA without reading its body);
 * - 1: recorded. Sub-manifests and leaves without blob assets are recorded with no rows.
 * `snapshot_buckets_unblobbed` is partial, so the `snapshots.blobs` backfill finds its work without
 * scanning the table, and the index empties as the backfill finishes.
 *
 * `release_items_blob` is partial (asset items only): media GC's root check for a release's pinned
 * blob (`release_items.blob_sha`, which it did not read before #763) reads it per candidate blob.
 */
export const migration0046BucketBlobs: Migration = {
  name: "0046_bucket_blobs",
  sql: `
CREATE TABLE bucket_blobs (
  site_id TEXT NOT NULL,
  bucket_hash TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  PRIMARY KEY (site_id, bucket_hash, asset_id)
);
CREATE INDEX bucket_blobs_sha ON bucket_blobs (site_id, sha256);
ALTER TABLE snapshot_buckets ADD COLUMN blobs INTEGER;
CREATE INDEX snapshot_buckets_unblobbed ON snapshot_buckets (site_id) WHERE blobs IS NULL;
CREATE INDEX release_items_blob ON release_items (site_id, blob_sha) WHERE blob_sha IS NOT NULL;
`,
};
