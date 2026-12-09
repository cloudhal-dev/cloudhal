import type { Migration } from "../src/migrate.ts";

/**
 * Per-node history (#644, #638 0.4): one row per node a snapshot adds, changes or removes, against
 * its parent, written in the snapshot's own batch. "When did this entry change, and who changed it"
 * becomes one indexed read instead of parsing many full snapshots. Additive; it starts empty, and
 * readers fall back to the snapshots for anything older.
 *
 * - `change`: `added`, `changed` or `removed`.
 * - `rev`, `hash`: the node's ref in the snapshot, or for `removed`, in the parent.
 * - `reason` and `actor` (JSON): the snapshot's, so the log reads without the snapshot row.
 * - `node_history_node` serves one node's log, newest first.
 */
export const migration0041NodeHistory: Migration = {
  name: "0041_node_history",
  sql: `
CREATE TABLE node_history (
  site_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  snapshot_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  change TEXT NOT NULL,
  rev INTEGER NOT NULL,
  hash TEXT NOT NULL,
  reason TEXT NOT NULL,
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (snapshot_id, node_id)
);
CREATE INDEX node_history_node ON node_history (site_id, node_id, created_at);
`,
};
