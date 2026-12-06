/**
 * Row mapping for `SqlFormStore`: the settings row, the submission row and the record built from
 * it. A row's values are opened here and masked for the reader; nothing else leaves the store.
 */
import type { FormSubmission } from "@cloudhal/core-contracts";
import type { SqlValue } from "@cloudhal/storage";
import type { HashedRow } from "../model.ts";
import { defaultFormSettings, type FormSettings } from "../settings.ts";
import { maskValues, type StoredFormValue } from "../values.ts";

export interface SettingsRow extends Record<string, unknown> {
  site_id: string;
  enabled: number;
  protection: string;
  turnstile_site_key: string | null;
  allow_without_script: number;
  daily_cap: number;
  retention_days: number;
  blocked_words: string;
  notify: string;
  rev: number;
  updated_at: string;
  updated_by: string;
}

export const SETTINGS_COLUMNS =
  "enabled, protection, turnstile_site_key, allow_without_script, daily_cap, retention_days, blocked_words, notify";

export function settingsValues(s: FormSettings): SqlValue[] {
  return [
    s.enabled ? 1 : 0,
    s.protection,
    s.turnstileSiteKey,
    s.allowWithoutScript ? 1 : 0,
    s.dailyCap,
    s.retentionDays,
    JSON.stringify(s.blockedWords),
    JSON.stringify(s.notify),
  ];
}

export function toSettings(row: SettingsRow): FormSettings {
  const d = defaultFormSettings(row.site_id);
  return {
    siteId: row.site_id,
    enabled: row.enabled === 1,
    protection: row.protection === "turnstile" ? "turnstile" : "pow",
    turnstileSiteKey: row.turnstile_site_key,
    allowWithoutScript: row.allow_without_script === 1,
    dailyCap: row.daily_cap,
    retentionDays: row.retention_days,
    blockedWords: JSON.parse(row.blocked_words) as string[],
    notify: { ...d.notify, ...(JSON.parse(row.notify) as object) },
    rev: row.rev,
    updatedAt: row.updated_at,
    updatedBy: row.updated_by,
  };
}

export interface SubmissionRow extends Record<string, unknown> {
  id: string;
  site_id: string;
  node_id: string;
  surface_id: string;
  component_id: string;
  snapshot_id: string;
  purpose: string;
  locale: string | null;
  status: string;
  labels: string;
  field_names: string;
  values_ciphertext: string;
  values_iv: string;
  key_version: number;
  consent_version: number | null;
  consent_given: number | null;
  proof: string;
  promoted_to: string | null;
  created_at: string;
  rev: number;
}

/** The columns a submission read selects: never `subject_hmac`, `ip_hmac` or `challenge_id`. */
export const SUBMISSION_COLUMNS =
  "id, site_id, node_id, surface_id, component_id, snapshot_id, purpose, locale, status, labels, field_names, values_ciphertext, values_iv, key_version, consent_version, consent_given, proof, promoted_to, created_at, rev";

/** The hashed view of a stored row (`rowHash`). */
export function hashedRow(row: SubmissionRow): HashedRow {
  return {
    id: row.id,
    siteId: row.site_id,
    form: { nodeId: row.node_id, surfaceId: row.surface_id, componentId: row.component_id },
    snapshotId: row.snapshot_id,
    purpose: row.purpose,
    locale: row.locale,
    status: row.status,
    labels: JSON.parse(row.labels) as string[],
    fieldNames: JSON.parse(row.field_names) as string[],
    ciphertext: row.values_ciphertext,
    keyVersion: row.key_version,
    consent:
      row.consent_version === null
        ? null
        : { version: row.consent_version, given: row.consent_given === 1 },
    proof: row.proof,
    promotedTo: row.promoted_to,
    createdAt: row.created_at,
    rev: row.rev,
  };
}

/** The contract record of a row whose values were opened; `personal` shows personal values. */
export function toRecord(
  row: SubmissionRow,
  values: readonly StoredFormValue[],
  personal: boolean,
): FormSubmission {
  const labels = JSON.parse(row.labels) as string[];
  return {
    schemaVersion: 1,
    id: row.id,
    siteId: row.site_id,
    form: { nodeId: row.node_id, surfaceId: row.surface_id, componentId: row.component_id },
    snapshotId: row.snapshot_id,
    purpose: row.purpose as FormSubmission["purpose"],
    ...(row.locale ? { locale: row.locale } : {}),
    status: row.status as FormSubmission["status"],
    ...(labels.length > 0 ? { labels: labels as NonNullable<FormSubmission["labels"]> } : {}),
    values: maskValues(values, personal),
    ...(row.consent_version === null
      ? {}
      : { consent: { version: row.consent_version, given: row.consent_given === 1 } }),
    proof: row.proof as FormSubmission["proof"],
    ...(row.promoted_to ? { promotedTo: row.promoted_to } : {}),
    createdAt: row.created_at,
    rev: row.rev,
  };
}
