import type { Migration } from "../src/migrate.ts";

/**
 * The opt-in squash (RFC-0059 §4.4, phase 3b, #677).
 *
 * - `snapshots.published`: whether the snapshot was ever live. `0`: written since this migration
 *   and never published; `1`: the publish pointer named it (set in the batch that moves the
 *   pointer); NULL: unknown, which every row from before this migration, from an older build or
 *   from an import has. Only `0` may be folded: a publish left no record on the snapshot before.
 * - `snapshots.squashed_into`: `$.squashedInto`, a generated column as in 0042. A folded row keeps
 *   its header, `root`, `node_count` and `body_bytes`, and has no `tree`.
 * - `gc_state.squash_cursor`, `squashed_at`: per site, the `created_at` up to which snapshots were
 *   judged (each is judged once), and the last finished pass. A lost row starts over, which folds
 *   nothing twice. The squash runs under the sweep's lease in the same row.
 *
 * Partial indexes only, so a site that never squashes pays nothing.
 */
export const migration0053SnapshotSquash: Migration = {
  name: "0053_snapshot_squash",
  sql: `
ALTER TABLE snapshots ADD COLUMN published INTEGER;
ALTER TABLE snapshots ADD COLUMN squashed_into TEXT GENERATED ALWAYS AS (CASE WHEN json_valid(body) THEN json_extract(body, '$.squashedInto') END) VIRTUAL;
CREATE INDEX snapshots_squashed_into ON snapshots (site_id, squashed_into) WHERE squashed_into IS NOT NULL;
ALTER TABLE gc_state ADD COLUMN squash_cursor TEXT;
ALTER TABLE gc_state ADD COLUMN squashed_at TEXT;
`,
};
