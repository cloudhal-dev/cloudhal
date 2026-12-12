import type { Migration } from "../src/migrate.ts";

/**
 * The site-local retention sweep (RFC-0059 §4.1, phase 3a-C, #767).
 *
 * `gc_state` holds one row per site the sweep has looked at:
 * - `phase`, `cursor`: the phase a pass resumes at and that phase's resume point; `phase` is NULL
 *   between passes.
 * - `buckets_checked`: every `snapshot_buckets` row with `created_at` below it was found reachable
 *   once (the bucket watermark). Buckets are verified once, so a pass reads only the rows written
 *   since. 3a never drops a tree; **3b's obligation**: a squash that drops trees inserts the
 *   buckets of the trees it drops into `gc_objects` as `marked` (kind `bucket`), since they sit
 *   below the watermark and no later pass would look at them again. The same holds for bodies:
 *   `node_history.hash` is not a root, which is correct only while buckets cover every hash it
 *   names, so 3b must keep that true when it drops trees (RFC-0059 §4, implementation notes).
 * - `swept_at`: the last finished pass (NULL: never); the job picks the oldest.
 * - `lease_token`, `lease_until`: one sweeper per site; every sweep statement is guarded on it.
 * - `report`: JSON, the last pass per phase (counts, bytes, skips).
 *
 * `gc_objects` holds the sweep's marks: `bucket`, `pack`, `index`, `bundle` and `body` objects,
 * `marked` (a candidate; in `report` mode it stays so) or `deleting` (re-checked, its delete
 * under way or done). A deleted body's row stays `deleting` for 15 minutes after `deleted_at`
 * (the quarantine), so the writer guard refuses a snapshot whose body it read before the delete.
 * Media keeps `media_blobs.state`.
 */
export const migration0047Gc: Migration = {
  name: "0047_gc",
  sql: `
CREATE TABLE gc_state (
  site_id TEXT PRIMARY KEY,
  phase TEXT,
  cursor TEXT,
  buckets_checked TEXT,
  swept_at TEXT,
  lease_token TEXT,
  lease_until TEXT,
  report TEXT
);
CREATE INDEX gc_state_due ON gc_state (swept_at);
CREATE TABLE gc_objects (
  site_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  key TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('marked', 'deleting')),
  bytes INTEGER,
  uploaded TEXT,
  marked_at TEXT NOT NULL,
  deleted_at TEXT,
  PRIMARY KEY (site_id, kind, key)
);
CREATE INDEX gc_objects_state ON gc_objects (site_id, kind, state);
`,
};
