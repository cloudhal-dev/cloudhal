import type { Migration } from "../src/migrate.ts";

/**
 * RFC-0059 3a-E (#769): `snapshot_blobs` goes.
 *
 * Since 3a-A (0046) every snapshot bucket records the media its assets name (`bucket_blobs`), and
 * the `snapshots.blobs` job fills in the buckets written without them. Media collection
 * (`collectMediaGarbage`) skips a site until its roots are complete: a snapshot without a tree, one
 * whose tree could not be built, or a bucket whose rows are not recorded yet (`mediaSkipReason`).
 * So the per-snapshot list of every asset's content is no longer a root, and nothing writes or
 * reads it.
 *
 * Rolling back past this migration needs a release that does not write the table: 0.18 or newer.
 */
export const migration0050DropSnapshotBlobs: Migration = {
  name: "0050_drop_snapshot_blobs",
  sql: `
DROP INDEX IF EXISTS snapshot_blobs_site_sha;
DROP TABLE IF EXISTS snapshot_blobs;
`,
};
