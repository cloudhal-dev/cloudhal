import type { Migration } from "../src/migrate.ts";

/**
 * Child-run reads (RFC-0058 §11e, #744). Stop's run tree, a review's child runs (`descendants`,
 * phase E7) and "Runs to review" walk `schedule_runs` by `parent_run_id` (migration
 * `0038_session_runs`), which nothing indexed, so each level searched every run of the site.
 *
 * `schedule_runs_parent` is partial: only nested runs have a parent, so release, automation and
 * root session runs stay out of it. A read uses it when it compares `parent_run_id` with `=`, which
 * implies `IS NOT NULL`. Plain SQL for SQLite, D1 and Durable Object SQLite.
 */
export const migration0045ScheduleRunsParent: Migration = {
  name: "0045_schedule_runs_parent",
  sql: `
CREATE INDEX schedule_runs_parent ON schedule_runs (site_id, parent_run_id) WHERE parent_run_id IS NOT NULL;
`,
};
