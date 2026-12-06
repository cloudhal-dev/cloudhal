import type { Migration } from "../src/migrate.ts";

/**
 * Reader form submissions (RFC-0053 §4). Additive; `@cloudhal/forms` owns the accessors.
 * Submissions live outside the site graph: snapshots, diffs, bundles, `cloudhal export`, search
 * and agents' content tools never read these tables.
 *
 * - form_settings: per-site settings (a missing row = off). CAS on `rev`. `blocked_words` and
 *   `notify` are JSON.
 * - form_secrets: owner-supplied secrets (the Turnstile secret, stage C's webhook secret),
 *   AES-GCM under a key derived from CLOUDHAL_FORMS_KEY; write-only through the API.
 * - form_submissions: one row per post. The answers are one AES-GCM ciphertext
 *   (`values_ciphertext`, bound to the site and submission ids); `field_names` keeps the names,
 *   never the values. `subject_hmac`, `ip_hmac` and `challenge_id` never leave the store (they
 *   are not in the contract). `hash` is the SHA-256 of the canonical stored row; status changes
 *   are CAS on `rev`, with later statements guarded on `hash`. The unique `challenge_id` index
 *   makes a challenge single use; `notified_at IS NULL` is stage C's outbox. `consent_version`
 *   and `consent_given` are the contract's `consent` (`given` is not in the RFC's listing: the
 *   contract stores both).
 * - form_salts: one random salt per UTC month for IP HMACs, deleted when two months old. Forms
 *   keep their own salts so they don't depend on comments being on.
 */
export const migration0036FormSubmissions: Migration = {
  name: "0036_form_submissions",
  sql: `
CREATE TABLE form_settings (
  site_id TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL,
  protection TEXT NOT NULL,
  turnstile_site_key TEXT,
  allow_without_script INTEGER NOT NULL,
  daily_cap INTEGER NOT NULL,
  retention_days INTEGER NOT NULL,
  blocked_words TEXT NOT NULL,
  notify TEXT NOT NULL,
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
CREATE TABLE form_submissions (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  surface_id TEXT NOT NULL,
  component_id TEXT NOT NULL,
  snapshot_id TEXT NOT NULL,
  purpose TEXT NOT NULL,
  locale TEXT,
  status TEXT NOT NULL,
  labels TEXT NOT NULL,
  field_names TEXT NOT NULL,
  values_ciphertext TEXT NOT NULL,
  values_iv TEXT NOT NULL,
  key_version INTEGER NOT NULL,
  subject_hmac TEXT,
  consent_version INTEGER,
  consent_given INTEGER,
  proof TEXT NOT NULL,
  ip_hmac TEXT,
  challenge_id TEXT,
  promoted_to TEXT,
  notified_at TEXT,
  hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  rev INTEGER NOT NULL
);
CREATE INDEX form_submissions_inbox ON form_submissions (site_id, status, created_at);
CREATE INDEX form_submissions_form ON form_submissions (site_id, node_id, surface_id, component_id, created_at);
CREATE INDEX form_submissions_client ON form_submissions (site_id, ip_hmac, created_at) WHERE ip_hmac IS NOT NULL;
CREATE UNIQUE INDEX form_submissions_challenge ON form_submissions (challenge_id) WHERE challenge_id IS NOT NULL;
CREATE INDEX form_submissions_subject ON form_submissions (site_id, subject_hmac) WHERE subject_hmac IS NOT NULL;
CREATE INDEX form_submissions_outbox ON form_submissions (site_id, created_at) WHERE notified_at IS NULL;
CREATE TABLE form_salts (
  month TEXT PRIMARY KEY,
  salt TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`,
};
