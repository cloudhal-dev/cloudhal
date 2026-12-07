import type { Migration } from "../src/migrate.ts";

/**
 * Live workspace, phase B4b (RFC-0058 §6, §6a.7). Additive; every new column is nullable, so rows
 * written before keep nulls and read as they did.
 *
 * - body_proposals: `run_id` (the session or automation run whose agent's write a live room turned
 *   into this proposal) and `landing` (`proposal`: one write a person was in the way of;
 *   `run_branch`: the run's branch on this body, one per run per body, its operations appended as
 *   the run goes on). Proposals filed with `edit_body {mode: "propose"}` keep both null.
 *   `body_proposals_run` finds a run's open branch on a body.
 * - live_settings: `max_agents`, `live.maxAgents` (the agent identities one principal may run on a
 *   node at once). Null reads as the default, 50.
 */
export const migration0039LiveLandings: Migration = {
  name: "0039_live_landings",
  sql: `
ALTER TABLE body_proposals ADD COLUMN run_id TEXT;
ALTER TABLE body_proposals ADD COLUMN landing TEXT;
CREATE INDEX body_proposals_run ON body_proposals (site_id, run_id, node_id) WHERE run_id IS NOT NULL AND status = 'open';
ALTER TABLE live_settings ADD COLUMN max_agents INTEGER;
`,
};
