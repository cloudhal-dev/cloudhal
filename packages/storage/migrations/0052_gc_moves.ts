import type { Migration } from "../src/migrate.ts";

/**
 * `cloudhal gc --move-bodies` (RFC-0059 §4.3, phase 3a-B2, #766): one row per site whose old
 * global bodies (`nodes/<hash>.json`) are being copied under its site key
 * (`nodes/<siteId>/<hash>.json`).
 *
 * - `cursor`: the last body hash a run handled; the next run goes on after it (NULL: from the
 *   start). Hashes are walked in order over the site's live set (working copy, every bucket's refs,
 *   the target and base hashes of releases that can still publish), so a stopped pass resumes.
 * - `copied`, `present`, `missing`: the pass's counts so far (copied under the site key; already
 *   there; under neither key).
 * - `started_at`, `finished_at`: the pass; a finished pass is started again from the beginning.
 *
 * Copies only: nothing here deletes a global body. Site deletion removes the row.
 */
export const migration0052GcMoves: Migration = {
  name: "0052_gc_moves",
  sql: `
CREATE TABLE gc_moves (
  site_id TEXT PRIMARY KEY,
  cursor TEXT,
  copied INTEGER NOT NULL DEFAULT 0,
  present INTEGER NOT NULL DEFAULT 0,
  missing INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL,
  finished_at TEXT
);
`,
};
