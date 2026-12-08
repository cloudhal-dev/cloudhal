import type { Migration } from "../src/migrate.ts";

/**
 * Page proposals (RFC-0058 §6, phase C3): a `patch_draft` a live room's agent sent while a person
 * was in the way, filed instead of applied, for a person to accept per component. A row, not a
 * graph node, until a person accepts it: snapshots, diffs and rollbacks never read this table.
 * Additive.
 *
 * - `ops`: the JSON Patch writes the proposal holds, each with the `rev` and the shape (sections,
 *   components and children ids) of the draft it was planned against, so accepting rebases each
 *   one onto the current draft by id. `base_rev`: the first one's `rev`.
 * - `actor`: the agent (JSON, as `body_proposals.actor`); `run_id` and `landing` (`proposal`: one
 *   write a person was in the way of; `run_branch`: the run's branch on this page, one per run per
 *   page, its writes appended as the run goes on).
 * - `status`: `open`, `accepted`, `partial` (some components accepted) or `rejected`; `accepted`
 *   and `stale` (JSON arrays of component ids) and `result_rev` say what accepting did.
 * - `page_proposals_run` finds a run's open branch on a page.
 */
export const migration0040PageProposals: Migration = {
  name: "0040_page_proposals",
  sql: `
CREATE TABLE page_proposals (
  id TEXT PRIMARY KEY, site_id TEXT NOT NULL, node_id TEXT NOT NULL,
  base_rev INTEGER NOT NULL, ops TEXT NOT NULL,
  actor TEXT NOT NULL, run_id TEXT, landing TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  decided_by TEXT, decided_at TEXT,
  accepted TEXT, stale TEXT, result_rev INTEGER
);
CREATE INDEX page_proposals_node ON page_proposals (site_id, node_id, created_at);
CREATE INDEX page_proposals_open ON page_proposals (site_id, created_at) WHERE status = 'open';
CREATE INDEX page_proposals_run ON page_proposals (site_id, run_id, node_id) WHERE run_id IS NOT NULL AND status = 'open';
`,
};
