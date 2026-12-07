import type { Migration } from "../src/migrate.ts";

/**
 * Live workspace, phase A (RFC-0058 §11, "Compatibility & migration"). Additive.
 *
 * - audit: `node_kind` and `node_id` (the node a row is about; kinds as the contract's
 *   `LiveNodeKind`), `seq` (a room's sequence number, once rooms commit) and `channel` (how the
 *   call came in: `studio`, `rest`, `mcp`, `schedule`, `cli`; RFC-0056). All nullable: rows written
 *   before this migration keep nulls, only new rows are filled. `audit_node` makes "who touched X,
 *   through what" one indexed query.
 * - live_settings: a site's `live` level (`off`, `presence`; later `coordination`, `bodies`). A
 *   missing row = off. CAS on `rev`. Operational like `form_settings`, not graph data: a snapshot
 *   rollback never changes it.
 */
export const migration0037AuditLive: Migration = {
  name: "0037_audit_live",
  sql: `
ALTER TABLE audit ADD COLUMN node_kind TEXT;
ALTER TABLE audit ADD COLUMN node_id TEXT;
ALTER TABLE audit ADD COLUMN seq INTEGER;
ALTER TABLE audit ADD COLUMN channel TEXT;
CREATE INDEX audit_node ON audit (site_id, node_kind, node_id, id) WHERE node_id IS NOT NULL;
CREATE TABLE live_settings (
  site_id TEXT PRIMARY KEY,
  live TEXT NOT NULL,
  rev INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);
`,
};
