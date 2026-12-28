import type { Migration } from "../src/migrate.ts";

/**
 * The dirty set (RFC-0059, amendment of 2026-12-28, A1, #941): what changed in a site since its
 * newest snapshot, with who changed it. This release only fills it; nothing reads or empties it.
 *
 * - `site_dirty`: one row per changed node. `hash` is the version written, `''` when the node was
 *   deleted. The node id `*` stands for the whole site, with a random token as its hash; its `at` is
 *   the earliest moment it may be dropped. `actor` is Actor JSON; NULL when the writer did not say.
 *   A rowid table, because a site delete pages by rowid.
 * - `nodes.marked`: the `hash` whose writer also left a mark, set by the statement that writes the
 *   row. An older build's statements name their columns, so its writes leave `marked` unlike `hash`
 *   (or NULL), and `nodes_unmarked` finds those rows.
 * - `snapshots.working`: 1 for a copy of the whole working copy taken as the newest snapshot; NULL
 *   for every other, and for all of them until the next phase (#905).
 * - `gc_state.tree_checked`: when the site's newest tree was last compared with its nodes.
 *
 * Every site here already starts with a whole-site mark: its rows are not stamped, and an older
 * build may still be writing for a while.
 */
export const migration0054SiteDirty: Migration = {
  name: "0054_site_dirty",
  sql: `
CREATE TABLE site_dirty (
  site_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  hash TEXT NOT NULL,
  actor TEXT,
  at TEXT NOT NULL,
  PRIMARY KEY (site_id, node_id)
);
ALTER TABLE nodes ADD COLUMN marked TEXT;
CREATE INDEX nodes_unmarked ON nodes (site_id, id) WHERE marked IS NOT hash;
ALTER TABLE snapshots ADD COLUMN working INTEGER;
ALTER TABLE gc_state ADD COLUMN tree_checked TEXT;
INSERT INTO site_dirty (site_id, node_id, hash, at)
SELECT id, '*', lower(hex(randomblob(16))), strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+1 hour')
FROM nodes WHERE kind = 'site';
`,
};
