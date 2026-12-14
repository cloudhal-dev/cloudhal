import type { Migration } from "../src/migrate.ts";

/**
 * Drops `snapshot_blobs` (RFC-0059 phase 3a-E2, #792), the per-snapshot media ledger of migration
 * 0013. Since 0.18.0 (3a-E, #769) nothing writes or reads it: snapshot buckets (`bucket_blobs`,
 * 0046) are a snapshot's only media root. The drop ships a minor after the release that stopped
 * writing it, so rolling back one release stays safe; below 0.18.0 every snapshot write would fail.
 *
 * The number 0050 was reserved for this step; the runner applies pending migrations by name, so
 * a database that already has 0051 and 0052 still applies it.
 */
export const migration0050DropSnapshotBlobs: Migration = {
  name: "0050_drop_snapshot_blobs",
  sql: `
DROP INDEX IF EXISTS snapshot_blobs_site_sha;
DROP TABLE IF EXISTS snapshot_blobs;
`,
};
