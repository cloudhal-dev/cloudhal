/**
 * `SqlFormStore` — the form tables of migration `0036_form_submissions` through `SqlDriver`
 * (SQLite locally and on Node, D1 on Cloudflare). Worker-safe.
 *
 * Writes follow AGENTS.md rule 4: every write is one statement or one atomic `batch()`.
 *
 * | Path | Statements |
 * |---|---|
 * | insert | 1 (+1 the first time a month's salt is stored, which guards the insert) |
 * | status change | 1 (CAS on `rev`; the new `hash` is written with it) |
 * | settings | 1 (CAS on `rev`) |
 *
 * Every read filters on `site_id`, and `site_id` is bound into each row's ciphertext, so a row
 * read for the wrong site neither matches nor opens. `subject_hmac`, `ip_hmac` and `challenge_id`
 * never leave the store.
 */

import { fromBase64Url, toBase64Url, utf8 } from "@cloudhal/comments";
import { assertValid, type FormRef, type FormSubmission } from "@cloudhal/core-contracts";
import type { SqlDriver, SqlStatement, SqlValue } from "@cloudhal/storage";
import { FormConflictError, FormInputError, FormNotFoundError } from "../errors.ts";
import type { FormKeyring } from "../keys.ts";
import {
  FORM_STATUSES,
  FORM_SUBMISSION_ID,
  type FormSubmissionStatus,
  type InsertResult,
  MARKABLE_STATUSES,
  type PreparedFormSubmission,
  rowHash,
} from "../model.ts";
import {
  applyFormSettingsInput,
  defaultFormSettings,
  type FormSettings,
  type FormSettingsInput,
} from "../settings.ts";
import {
  fieldNames,
  openFormSecret,
  openValues,
  sealFormSecret,
  sealValues,
  subjectHmac,
} from "../values.ts";
import {
  hashedRow,
  SETTINGS_COLUMNS,
  type SettingsRow,
  SUBMISSION_COLUMNS,
  type SubmissionRow,
  settingsValues,
  toRecord,
  toSettings,
} from "./rows.ts";

export interface SqlFormStoreOptions {
  /** Seals and opens submission values and secrets; reads of settings and counts need none. */
  readonly keyring?: FormKeyring;
  readonly now?: () => Date;
}

/** What a reader of submissions may see: `personal` values only with `forms:data`. */
export interface ReadOptions {
  readonly personal?: boolean;
}

export interface FormSubmissionQuery {
  readonly status?: FormSubmissionStatus;
  readonly form?: FormRef;
  /** ISO instant: only submissions created at or after it. */
  readonly since?: string;
  /** 1–100, default 50. */
  readonly limit?: number;
  readonly cursor?: string | undefined;
}

export interface FormSubmissionPage {
  readonly items: FormSubmission[];
  readonly cursor?: string | undefined;
}

/** Counts per form, status and UTC day (what agents without `forms:read` see). */
export interface FormCount {
  readonly form: FormRef;
  readonly status: FormSubmissionStatus;
  readonly day: string;
  readonly count: number;
}

const SECRET_NAME = /^[a-z][a-z0-9-]{0,63}$/;
const MAX_LIMIT = 100;

function encodeCursor(createdAt: string, id: string): string {
  return toBase64Url(utf8(JSON.stringify([createdAt, id])));
}

function decodeCursor(cursor: string): [string, string] {
  const bytes = cursor.length <= 200 ? fromBase64Url(cursor) : undefined;
  try {
    const v = bytes ? (JSON.parse(new TextDecoder().decode(bytes)) as unknown) : undefined;
    if (Array.isArray(v) && v.length === 2 && typeof v[0] === "string" && typeof v[1] === "string")
      return [v[0], v[1]];
  } catch {
    // fall through
  }
  throw new FormInputError("invalid cursor");
}

function formFilter(form: FormRef | undefined): { sql: string; params: SqlValue[] } {
  if (!form) return { sql: "", params: [] };
  return {
    sql: " AND node_id = ? AND surface_id = ? AND component_id = ?",
    params: [form.nodeId, form.surfaceId, form.componentId],
  };
}

export class SqlFormStore {
  readonly sql: SqlDriver;
  readonly #keyring: FormKeyring | undefined;
  readonly #now: () => Date;

  constructor(sql: SqlDriver, options: SqlFormStoreOptions = {}) {
    this.sql = sql;
    this.#keyring = options.keyring;
    this.#now = options.now ?? (() => new Date());
  }

  get #ring(): FormKeyring {
    if (!this.#keyring) throw new Error("SqlFormStore needs a keyring for sealed values");
    return this.#keyring;
  }

  // ───────────────────────────── settings ─────────────────────────────

  /** A site's settings: the stored row, or the defaults (`rev: 0`, forms off). */
  async settings(siteId: string): Promise<FormSettings> {
    const row = await this.sql.get<SettingsRow>("SELECT * FROM form_settings WHERE site_id = ?", [
      siteId,
    ]);
    return row ? toSettings(row) : defaultFormSettings(siteId);
  }

  /**
   * CAS on `rev` (one statement): `rev` 0 inserts the first row, later writes need the current
   * `rev`. A stale `rev` throws `FormConflictError` and changes nothing.
   */
  async putSettings(
    siteId: string,
    input: FormSettingsInput,
    rev: number,
    by: string,
  ): Promise<{ before: FormSettings; after: FormSettings }> {
    const before = await this.settings(siteId);
    if (before.rev !== rev) throw new FormConflictError("form settings changed somewhere else");
    const next = applyFormSettingsInput(before, input);
    const stamp = this.#now().toISOString();
    const values = settingsValues(next);
    const res =
      rev === 0
        ? await this.sql.run(
            `INSERT INTO form_settings (${SETTINGS_COLUMNS}, updated_at, updated_by, site_id, rev)
             VALUES (${values.map(() => "?").join(", ")}, ?, ?, ?, 1) ON CONFLICT (site_id) DO NOTHING`,
            [...values, stamp, by, siteId],
          )
        : await this.sql.run(
            `UPDATE form_settings SET ${SETTINGS_COLUMNS.split(", ")
              .map((c) => `${c} = ?`)
              .join(
                ", ",
              )}, updated_at = ?, updated_by = ?, rev = rev + 1 WHERE site_id = ? AND rev = ?`,
            [...values, stamp, by, siteId, rev],
          );
    if (res.changes !== 1) throw new FormConflictError("form settings changed somewhere else");
    return { before, after: { ...next, rev: rev + 1, updatedAt: stamp, updatedBy: by } };
  }

  // ───────────────────────────── secrets ─────────────────────────────

  /** Stores an owner-supplied secret, sealed (write-only through the API). */
  async putSecret(siteId: string, name: string, value: string, by: string): Promise<void> {
    if (!SECRET_NAME.test(name)) throw new FormInputError("invalid secret name");
    if (typeof value !== "string" || value.length === 0 || value.length > 4096)
      throw new FormInputError("a secret is 1 to 4,096 characters");
    const sealed = await sealFormSecret(this.#ring.keys, siteId, name, value);
    await this.sql.run(
      `INSERT INTO form_secrets (site_id, name, ciphertext, iv, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (site_id, name) DO UPDATE SET ciphertext = excluded.ciphertext, iv = excluded.iv, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      [siteId, name, sealed.ciphertext, sealed.iv, this.#now().toISOString(), by],
    );
  }

  /** The opened secret (site Worker only), or `null`. */
  async readSecret(siteId: string, name: string): Promise<string | null> {
    const row = await this.sql.get<{ ciphertext: string; iv: string }>(
      "SELECT ciphertext, iv FROM form_secrets WHERE site_id = ? AND name = ?",
      [siteId, name],
    );
    return row ? openFormSecret(this.#ring.keys, siteId, name, row) : null;
  }

  /** Whether a secret is stored and when (Studio shows "Saved"), never its value. */
  async secretInfo(
    siteId: string,
    name: string,
  ): Promise<{ updatedAt: string; updatedBy: string } | null> {
    const row = await this.sql.get<{ updated_at: string; updated_by: string }>(
      "SELECT updated_at, updated_by FROM form_secrets WHERE site_id = ? AND name = ?",
      [siteId, name],
    );
    return row ? { updatedAt: row.updated_at, updatedBy: row.updated_by } : null;
  }

  async deleteSecret(siteId: string, name: string): Promise<boolean> {
    const res = await this.sql.run("DELETE FROM form_secrets WHERE site_id = ? AND name = ?", [
      siteId,
      name,
    ]);
    return res.changes === 1;
  }

  // ───────────────────────────── submissions ─────────────────────────────

  /** This month's IP salt, when one is stored. */
  async readSalt(month: string): Promise<string | undefined> {
    const r = await this.sql.get<{ salt: string }>("SELECT salt FROM form_salts WHERE month = ?", [
      month,
    ]);
    return r?.salt;
  }

  /**
   * Stores a checked post (RFC-0053 §3 step 11) in one batch: this month's salt when the pipeline
   * made it, then the submission, guarded on that salt. The record is checked against the
   * `FormSubmission` contract first, and nothing is written when it fails. A replayed challenge
   * hits the unique `challenge_id` index and is answered `{ duplicate: true }` with nothing written.
   */
  async insert(siteId: string, p: PreparedFormSubmission): Promise<InsertResult> {
    if (!FORM_SUBMISSION_ID.test(p.id)) throw new FormInputError("invalid submission id");
    const record = {
      schemaVersion: 1,
      id: p.id,
      siteId,
      form: p.form,
      snapshotId: p.snapshotId,
      purpose: p.purpose,
      ...(p.locale ? { locale: p.locale } : {}),
      status: p.status,
      ...(p.labels.length > 0 ? { labels: [...p.labels] } : {}),
      values: p.values,
      ...(p.consent ? { consent: p.consent } : {}),
      proof: p.proof,
      createdAt: p.createdAt,
      rev: 1,
    };
    try {
      assertValid("form-submission", record);
    } catch (e) {
      throw new FormInputError(e instanceof Error ? e.message : "invalid submission");
    }
    const ring = this.#ring;
    const sealed = await sealValues(ring.keys, { siteId, submissionId: p.id }, p.values);
    const row = this.#newRow(siteId, p, sealed.ciphertext, sealed.iv);
    const hash = await rowHash(hashedRow(row));
    const subject = await subjectHmac(ring.keys, p.values);
    const statements: SqlStatement[] = [];
    let guard = "";
    const guardParams: SqlValue[] = [];
    if (p.newSalt) {
      statements.push({
        sql: "INSERT OR IGNORE INTO form_salts (month, salt, created_at) VALUES (?, ?, ?)",
        params: [p.newSalt.month, p.newSalt.salt, p.createdAt],
      });
      guard = " WHERE EXISTS (SELECT 1 FROM form_salts WHERE month = ? AND salt = ?)";
      guardParams.push(p.newSalt.month, p.newSalt.salt);
    }
    statements.push({
      sql: `INSERT OR IGNORE INTO form_submissions (${SUBMISSION_COLUMNS}, subject_hmac, ip_hmac, challenge_id, notified_at, hash)
            SELECT ${SUBMISSION_COLUMNS.split(", ")
              .map(() => "?")
              .join(", ")}, ?, ?, ?, NULL, ?${guard}`,
      params: [
        ...SUBMISSION_COLUMNS.split(", ").map((c) => row[c] as SqlValue),
        subject,
        p.ipHmac,
        p.challengeId,
        hash,
        ...guardParams,
      ],
    });
    const results = await this.sql.batch(statements);
    if (results.at(-1)?.changes === 1) return { id: p.id };
    if (p.newSalt && (await this.readSalt(p.newSalt.month)) !== p.newSalt.salt)
      return { saltConflict: true };
    return { duplicate: true };
  }

  #newRow(
    siteId: string,
    p: PreparedFormSubmission,
    ciphertext: string,
    iv: string,
  ): SubmissionRow {
    return {
      id: p.id,
      site_id: siteId,
      node_id: p.form.nodeId,
      surface_id: p.form.surfaceId,
      component_id: p.form.componentId,
      snapshot_id: p.snapshotId,
      purpose: p.purpose,
      locale: p.locale ?? null,
      status: p.status,
      labels: JSON.stringify(p.labels),
      field_names: JSON.stringify(fieldNames(p.values)),
      values_ciphertext: ciphertext,
      values_iv: iv,
      key_version: this.#ring.version,
      consent_version: p.consent?.version ?? null,
      consent_given: p.consent ? (p.consent.given ? 1 : 0) : null,
      proof: p.proof,
      promoted_to: null,
      created_at: p.createdAt,
      rev: 1,
    };
  }

  async #open(row: SubmissionRow, options: ReadOptions): Promise<FormSubmission> {
    const values = await openValues(
      this.#ring,
      { siteId: row.site_id, submissionId: row.id, keyVersion: row.key_version },
      { ciphertext: row.values_ciphertext, iv: row.values_iv },
    );
    return toRecord(row, values, options.personal === true);
  }

  async #row(siteId: string, id: string): Promise<SubmissionRow | undefined> {
    if (!FORM_SUBMISSION_ID.test(id)) return undefined;
    return this.sql.get<SubmissionRow>(
      `SELECT ${SUBMISSION_COLUMNS} FROM form_submissions WHERE site_id = ? AND id = ?`,
      [siteId, id],
    );
  }

  /** One submission of the site, personal values masked unless `personal`; `null` if none. */
  async get(siteId: string, id: string, options: ReadOptions = {}): Promise<FormSubmission | null> {
    const row = await this.#row(siteId, id);
    return row ? this.#open(row, options) : null;
  }

  /** Submissions newest first, filtered by status, form and time; paged by an opaque cursor. */
  async list(
    siteId: string,
    q: FormSubmissionQuery = {},
    options: ReadOptions = {},
  ): Promise<FormSubmissionPage> {
    const limit = q.limit ?? 50;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT)
      throw new FormInputError(`limit is a whole number from 1 to ${MAX_LIMIT}`);
    if (q.status !== undefined && !FORM_STATUSES.includes(q.status))
      throw new FormInputError("unknown status");
    const where: string[] = ["site_id = ?"];
    const params: SqlValue[] = [siteId];
    if (q.status) {
      where.push("status = ?");
      params.push(q.status);
    }
    if (q.since) {
      where.push("created_at >= ?");
      params.push(q.since);
    }
    if (q.cursor) {
      const [at, id] = decodeCursor(q.cursor);
      where.push("(created_at < ? OR (created_at = ? AND id < ?))");
      params.push(at, at, id);
    }
    const form = formFilter(q.form);
    const rows = await this.sql.all<SubmissionRow>(
      `SELECT ${SUBMISSION_COLUMNS} FROM form_submissions WHERE ${where.join(" AND ")}${form.sql}
       ORDER BY created_at DESC, id DESC LIMIT ?`,
      [...params, ...form.params, limit + 1],
    );
    const page = rows.slice(0, limit);
    const items = await Promise.all(page.map((r) => this.#open(r, options)));
    const last = page.at(-1);
    return rows.length > limit && last
      ? { items, cursor: encodeCursor(last.created_at, last.id) }
      : { items };
  }

  /**
   * A person's inbox action (`new`, `read`, `archived`, `spam`): CAS on `rev`, one statement that
   * writes the new `hash` with it. A stale `rev` throws `FormConflictError`.
   */
  async setStatus(
    siteId: string,
    change: { readonly id: string; readonly status: FormSubmissionStatus; readonly rev: number },
    options: ReadOptions = {},
  ): Promise<FormSubmission> {
    if (!MARKABLE_STATUSES.includes(change.status))
      throw new FormInputError(`a submission can be marked ${MARKABLE_STATUSES.join(", ")}`);
    const row = await this.#row(siteId, change.id);
    if (!row) throw new FormNotFoundError();
    if (row.rev !== change.rev)
      throw new FormConflictError("the submission changed somewhere else");
    const next: SubmissionRow = { ...row, status: change.status, rev: row.rev + 1 };
    const hash = await rowHash(hashedRow(next));
    const res = await this.sql.run(
      "UPDATE form_submissions SET status = ?, rev = rev + 1, hash = ? WHERE site_id = ? AND id = ? AND rev = ?",
      [change.status, hash, siteId, change.id, change.rev],
    );
    if (res.changes !== 1) throw new FormConflictError("the submission changed somewhere else");
    return this.#open(next, options);
  }

  /** Counts per form, status and UTC day, from `since` on: the only view without `forms:read`. */
  async counts(siteId: string, q: { readonly since?: string } = {}): Promise<FormCount[]> {
    const rows = await this.sql.all<{
      node_id: string;
      surface_id: string;
      component_id: string;
      status: string;
      day: string;
      n: number;
    }>(
      `SELECT node_id, surface_id, component_id, status, substr(created_at, 1, 10) AS day, COUNT(*) AS n
       FROM form_submissions WHERE site_id = ?${q.since ? " AND created_at >= ?" : ""}
       GROUP BY node_id, surface_id, component_id, status, day
       ORDER BY day, node_id, surface_id, component_id, status`,
      q.since ? [siteId, q.since] : [siteId],
    );
    return rows.map((r) => ({
      form: { nodeId: r.node_id, surfaceId: r.surface_id, componentId: r.component_id },
      status: r.status as FormSubmissionStatus,
      day: r.day,
      count: Number(r.n),
    }));
  }

  /** Submissions stored since `since`, for the site or one form (the daily cap). */
  async storedSince(siteId: string, since: string, form?: FormRef): Promise<number> {
    const f = formFilter(form);
    const r = await this.sql.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM form_submissions WHERE site_id = ? AND created_at >= ?${f.sql}`,
      [siteId, since, ...f.params],
    );
    return Number(r?.n ?? 0);
  }

  /** Submissions from one client network since `since` (the stored per-client limit). */
  async clientSince(siteId: string, ipHmac: string, since: string): Promise<number> {
    const r = await this.sql.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM form_submissions WHERE site_id = ? AND ip_hmac = ? AND created_at >= ?",
      [siteId, ipHmac, since],
    );
    return Number(r?.n ?? 0);
  }
}
