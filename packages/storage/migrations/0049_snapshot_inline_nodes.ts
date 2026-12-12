import type { Migration } from "../src/migrate.ts";

/**
 * Header-only snapshot rows (RFC-0059 §6, phase 1b-3, #685).
 *
 * From 1b-3 a snapshot row with a tree stores only its header in `body`; the tree holds its refs.
 * Rows written by 0.14–0.16 have a tree and still carry `nodes`, and rows written before trees
 * carry them until the backfill converts them. Both partial indexes empty as the backfill goes:
 * - `snapshots_inline_nodes` lists the rows whose body still has `nodes`, so the backfill finds the
 *   rows to strip and the features answer (`snapshotFormat`) checks a site without scanning bodies.
 *   Queries must use exactly its `WHERE` term for SQLite to pick it. `json_valid` comes first, in a
 *   `CASE`, so a body that is not JSON is simply not listed: a bare `json_type` would make the index
 *   build, and every later write of such a row, fail with "malformed JSON".
 * - `snapshots_invalid` lists the rows the backfill could not give a tree (`root = 'invalid'`).
 */
export const migration0049SnapshotInlineNodes: Migration = {
  name: "0049_snapshot_inline_nodes",
  sql: `
CREATE INDEX IF NOT EXISTS snapshots_inline_nodes ON snapshots (site_id) WHERE CASE WHEN json_valid(body) THEN json_type(body, '$.nodes') END IS NOT NULL;
CREATE INDEX IF NOT EXISTS snapshots_invalid ON snapshots (site_id) WHERE root = 'invalid';
`,
};
