import type { Migration } from "../src/migrate.ts";

/**
 * Copies of a site the Owner approved for `cloudhal pull` (RFC-0064 §5, #1007): one row an approval.
 *
 * - `challenge` is the base64url SHA-256 of a secret only the command knows; `code_hash` and
 *   `token_hash` are SHA-256 of what the browser carries back and of the token it is exchanged for.
 *   No plaintext is ever stored.
 * - `token_hash` is NULL until the code is exchanged, which happens once. `expires_at` is the
 *   code's until then, the token's after.
 * - `ended_at`: the command finished, the Owner stopped it, or its person is no longer the Owner.
 *
 * The next approval drops the expired rows. A rowid table, because a site delete pages by rowid.
 */
export const migration0057ExportGrants: Migration = {
  name: "0057_export_grants",
  sql: `
CREATE TABLE export_grants (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  challenge TEXT NOT NULL,
  code_hash TEXT NOT NULL UNIQUE,
  token_hash TEXT UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ended_at TEXT
);
`,
};
