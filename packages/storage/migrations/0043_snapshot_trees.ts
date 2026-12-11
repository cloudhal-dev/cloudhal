import type { Migration } from "../src/migrate.ts";

/**
 * Snapshot ref trees (RFC-0059 §1.2, phase 1b, #672).
 *
 * `snapshot_buckets` holds a site's tree records: leaf buckets of refs and sub-manifests. They are
 * content-addressed, keyed by `(site_id, hash)`, written with `INSERT OR IGNORE` in the snapshot's
 * own batch, and shared by every snapshot whose tree reaches them.
 * - `refs`: the number of refs the record covers.
 * - `bytes`: the total body bytes those refs name.
 *
 * New columns on `snapshots`, all null for rows written before trees:
 * - `root`: the SHA-256 of the manifest.
 * - `tree`: the manifest itself, inline.
 * - `node_count` and `body_bytes`: totals over the snapshot's refs.
 * Until the contract step (1b-3), `body` still carries `nodes` as well, so readers from before
 * trees keep working.
 *
 * `snapshots_untreed` is partial: it lists only rows without a tree, so the backfill (1b-2) finds
 * its work without scanning the table, and the index empties as the backfill finishes.
 */
export const migration0043SnapshotTrees: Migration = {
  name: "0043_snapshot_trees",
  sql: `
CREATE TABLE snapshot_buckets (
  site_id TEXT NOT NULL,
  hash TEXT NOT NULL,
  body TEXT NOT NULL,
  refs INTEGER NOT NULL,
  bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (site_id, hash)
);
ALTER TABLE snapshots ADD COLUMN root TEXT;
ALTER TABLE snapshots ADD COLUMN tree TEXT;
ALTER TABLE snapshots ADD COLUMN node_count INTEGER;
ALTER TABLE snapshots ADD COLUMN body_bytes INTEGER;
CREATE INDEX snapshots_untreed ON snapshots (site_id, created_at) WHERE root IS NULL;
`,
};
