import type { Migration } from "../src/migrate.ts";

/**
 * The audit channel filter (RFC-0061 §4, ADR-0062, phase 2, #800).
 *
 * `audit_channel` serves the activity routes' `channel=` filter: a site's rows through one channel,
 * newest first (`site_id = ? AND channel = ? ORDER BY id DESC`). Partial like `audit_node`: rows
 * written before `0037_audit_live`, and rows whose channel was not recorded, keep `channel` NULL and
 * stay out of it. The filter only ever names a value, so the index never needs them.
 *
 * Numbered 0048 after 0049 and 0051 shipped: the migrator applies every name not yet in
 * `_migrations`, not "everything above the last one", so it lands on existing databases too.
 */
export const migration0048AuditChannel: Migration = {
  name: "0048_audit_channel",
  sql: `
CREATE INDEX audit_channel ON audit (site_id, channel, id) WHERE channel IS NOT NULL;
`,
};
