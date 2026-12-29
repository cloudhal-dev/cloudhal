import type { Migration } from "../src/migrate.ts";

/**
 * Who takes a site's next snapshot while many saves compete for it (RFC-0059, amendment of
 * 2026-12-28, A4, #942). A save whose snapshot lost takes the row before it tries again; the
 * others wait for it to record their changes too. The row goes with the snapshot that lands, or at
 * `until` (the database's clock) when its holder died. It only saves work: a snapshot is right
 * without it, and an older build never looks at it.
 */
export const migration0055SnapshotRecorder: Migration = {
  name: "0055_snapshot_recorder",
  sql: `
CREATE TABLE snapshot_recorder (
  site_id TEXT PRIMARY KEY,
  holder TEXT NOT NULL,
  until TEXT NOT NULL
);
`,
};
