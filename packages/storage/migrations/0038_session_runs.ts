import type { Migration } from "../src/migrate.ts";

/**
 * Session runs (RFC-0058 §6b.1, RFC-0008 §11.2 as amended). Additive.
 *
 * - schedule_runs: `parent_run_id` (the run a session run is nested under, an orchestrator's for
 *   its sub-agents) and `label` (the agent's plain-text label, ≤ 200 characters). Both nullable:
 *   release and automation runs keep nulls. A session run's `subject_kind` is `session` and its
 *   `subject_id` is the credential that opened it (the agent key's or OAuth client's actor id), so
 *   only that credential attaches calls to it or closes it; `lease_until` is when it closes itself
 *   for idleness (30 minutes after its last call).
 * - `schedule_runs_session` finds a site's open session runs and a credential's own.
 */
export const migration0038SessionRuns: Migration = {
  name: "0038_session_runs",
  sql: `
ALTER TABLE schedule_runs ADD COLUMN parent_run_id TEXT;
ALTER TABLE schedule_runs ADD COLUMN label TEXT;
CREATE INDEX schedule_runs_session ON schedule_runs (site_id, subject_id, lease_until) WHERE subject_kind = 'session' AND state = 'running';
`,
};
