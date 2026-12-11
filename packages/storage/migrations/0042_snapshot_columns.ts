import type { Migration } from "../src/migrate.ts";

/**
 * The snapshot metadata that queries filter on, as indexed columns (RFC-0059 §1.5, phase 1a, #671).
 * Release recovery and the migrations' reverts used to parse every snapshot body (`json_extract`
 * over the table, or up to 1,000 whole snapshots read into memory) to find one by a metadata key.
 *
 * The columns are VIRTUAL generated columns over `body`, so:
 * - every insert path fills them, including old code during a deploy, bundle imports and tests;
 * - there is no backfill.
 * Their indexes keep the values, so a lookup reads the index and the matching rows, not every body.
 * Partial indexes keep the three sparse keys small.
 * The indexes compute the columns when a row is written, so each expression checks `json_valid`
 * first: a row whose body is not JSON (only ever seen in tests) gets nulls instead of failing
 * the insert or this migration.
 *
 * - `reason`: `$.reason`.
 * - `run_id`: `cloudhal.run` (release apply).
 * - `release_id`: `cloudhal.release` (release apply).
 * - `migration`: `cloudhal.migration`, which migration (tags, media, field operations) wrote it.
 * - `migration_id`: `cloudhal.migration.id` (the after/reverted snapshots of tags, media and field
 *   operations; a "before" snapshot is the migration id itself).
 */
export const migration0042SnapshotColumns: Migration = {
  name: "0042_snapshot_columns",
  sql: `
ALTER TABLE snapshots ADD COLUMN reason TEXT GENERATED ALWAYS AS (CASE WHEN json_valid(body) THEN json_extract(body, '$.reason') END) VIRTUAL;
ALTER TABLE snapshots ADD COLUMN run_id TEXT GENERATED ALWAYS AS (CASE WHEN json_valid(body) THEN json_extract(body, '$.metadata."cloudhal.run"') END) VIRTUAL;
ALTER TABLE snapshots ADD COLUMN release_id TEXT GENERATED ALWAYS AS (CASE WHEN json_valid(body) THEN json_extract(body, '$.metadata."cloudhal.release"') END) VIRTUAL;
ALTER TABLE snapshots ADD COLUMN migration TEXT GENERATED ALWAYS AS (CASE WHEN json_valid(body) THEN json_extract(body, '$.metadata."cloudhal.migration"') END) VIRTUAL;
ALTER TABLE snapshots ADD COLUMN migration_id TEXT GENERATED ALWAYS AS (CASE WHEN json_valid(body) THEN json_extract(body, '$.metadata."cloudhal.migration.id"') END) VIRTUAL;
CREATE INDEX snapshots_site_reason ON snapshots (site_id, reason, created_at);
CREATE INDEX snapshots_site_run ON snapshots (site_id, run_id) WHERE run_id IS NOT NULL;
CREATE INDEX snapshots_site_release ON snapshots (site_id, release_id) WHERE release_id IS NOT NULL;
CREATE INDEX snapshots_site_migration_kind ON snapshots (site_id, migration, created_at) WHERE migration IS NOT NULL;
CREATE INDEX snapshots_site_migration ON snapshots (site_id, migration_id) WHERE migration_id IS NOT NULL;
`,
};
