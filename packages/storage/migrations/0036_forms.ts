import type { Migration } from "../src/migrate.ts";

/**
 * Reader forms (RFC-0053 stage B as amended by RFC-0057): forms carry posts, they don't keep them.
 * No submitted value is ever written here; `@cloudhal/forms/sql` owns the accessors.
 *
 * - form_settings: per-site settings (a missing row = off). CAS on `rev`. `blocked_words` and
 *   `destinations` (at most 5, RFC-0057 §3) are JSON; `rate` is per-client posts per minute.
 *   Destinations are operational settings, not graph data: a rollback never changes them.
 * - form_secrets: owner-supplied secrets (the Turnstile secret, `webhook:<destinationId>` signing
 *   secrets), AES-GCM under a key derived from CLOUDHAL_FORMS_KEY; write-only through the API.
 *
 * The first `0036_form_submissions` (#470) was on `main` only, in no release. It also made
 * `form_submissions` and `form_salts`; this migration replaces it and drops all four tables first,
 * so a local database that ran it ends with the same two tables as a fresh one (its old name stays
 * in `_migrations`, unused).
 */
export const migration0036Forms: Migration = {
  name: "0036_forms",
  sql: `
DROP TABLE IF EXISTS form_submissions;
DROP TABLE IF EXISTS form_salts;
DROP TABLE IF EXISTS form_settings;
DROP TABLE IF EXISTS form_secrets;
CREATE TABLE form_settings (
  site_id TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL,
  protection TEXT NOT NULL,
  turnstile_site_key TEXT,
  allow_without_script INTEGER NOT NULL,
  blocked_words TEXT NOT NULL,
  destinations TEXT NOT NULL,
  rate INTEGER NOT NULL,
  rev INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);
CREATE TABLE form_secrets (
  site_id TEXT NOT NULL,
  name TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  iv TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  PRIMARY KEY (site_id, name)
);
`,
};
