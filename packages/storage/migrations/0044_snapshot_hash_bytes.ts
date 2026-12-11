import type { Migration } from "../src/migrate.ts";

/**
 * The tree backfill's byte cache (RFC-0059 §6, phase 1b-2, #684). A ref in a bucket carries its
 * body's byte length. For refs older than the working copy, the backfill learns that length from
 * the stored body's size, one `head` per hash. Each call is a subrequest, so a run is bounded and
 * may stop part-way through a snapshot. The sizes it learned are kept here so the next run goes on
 * from there. A site's rows are deleted when its backfill is done.
 */
export const migration0044SnapshotHashBytes: Migration = {
  name: "0044_snapshot_hash_bytes",
  sql: `
CREATE TABLE snapshot_hash_bytes (
  site_id TEXT NOT NULL,
  hash TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  PRIMARY KEY (site_id, hash)
);
`,
};
