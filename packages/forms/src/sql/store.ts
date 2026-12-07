/**
 * `SqlFormStore` — the form tables of migration `0036_forms` through `SqlDriver` (SQLite locally
 * and on Node, D1 on Cloudflare). Worker-safe.
 *
 * It holds a site's settings (destinations included) and sealed secrets, nothing else: a post is
 * delivered and never written (RFC-0057 invariant 1). Every write is one statement (AGENTS.md
 * rule 4); settings are CAS on `rev`.
 */

import type { SqlDriver, SqlValue } from "@cloudhal/storage";
import { type DestinationCheckOptions, webhookSecretName } from "../destinations.ts";
import { FormConflictError, FormInputError, FormNotFoundError } from "../errors.ts";
import type { FormKeyring } from "../keys.ts";
import {
  MAX_SECRET_LENGTH,
  openFormSecret,
  openWithKeyring,
  SECRET_NAME,
  sealFormSecret,
} from "../secrets.ts";
import {
  applyFormSettingsInput,
  defaultFormSettings,
  type FormSettings,
  type FormSettingsInput,
} from "../settings.ts";
import { newWebhookSecret } from "../signature.ts";

export interface SqlFormStoreOptions {
  /** Seals and opens secrets; settings need none. */
  readonly keyring?: FormKeyring;
  /** The checks destinations get on write (the deployment's own hosts). */
  readonly destinations?: DestinationCheckOptions;
  readonly now?: () => Date;
}

interface SettingsRow extends Record<string, unknown> {
  site_id: string;
  enabled: number;
  protection: string;
  turnstile_site_key: string | null;
  allow_without_script: number;
  blocked_words: string;
  destinations: string;
  rate: number;
  rev: number;
  updated_at: string;
  updated_by: string;
}

const SETTINGS_COLUMNS =
  "enabled, protection, turnstile_site_key, allow_without_script, blocked_words, destinations, rate";

function settingsValues(s: FormSettings): SqlValue[] {
  return [
    s.enabled ? 1 : 0,
    s.protection,
    s.turnstileSiteKey,
    s.allowWithoutScript ? 1 : 0,
    JSON.stringify(s.blockedWords),
    JSON.stringify(s.destinations),
    s.rate,
  ];
}

function toSettings(row: SettingsRow): FormSettings {
  return {
    siteId: row.site_id,
    enabled: row.enabled === 1,
    protection: row.protection === "turnstile" ? "turnstile" : "pow",
    turnstileSiteKey: row.turnstile_site_key,
    allowWithoutScript: row.allow_without_script === 1,
    blockedWords: JSON.parse(row.blocked_words) as string[],
    destinations: JSON.parse(row.destinations) as FormSettings["destinations"],
    rate: row.rate,
    rev: row.rev,
    updatedAt: row.updated_at,
    updatedBy: row.updated_by,
  };
}

export class SqlFormStore {
  readonly sql: SqlDriver;
  readonly #keyring: FormKeyring | undefined;
  readonly #checks: DestinationCheckOptions;
  readonly #now: () => Date;

  constructor(sql: SqlDriver, options: SqlFormStoreOptions = {}) {
    this.sql = sql;
    this.#keyring = options.keyring;
    this.#checks = options.destinations ?? {};
    this.#now = options.now ?? (() => new Date());
  }

  get #ring(): FormKeyring {
    if (!this.#keyring) throw new Error("SqlFormStore needs a keyring for secrets");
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
    const next = applyFormSettingsInput(before, input, this.#checks);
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

  /** Stores a secret, sealed (write-only through the API). */
  async putSecret(siteId: string, name: string, value: string, by: string): Promise<void> {
    if (!SECRET_NAME.test(name)) throw new FormInputError("invalid secret name");
    if (typeof value !== "string" || value.length === 0 || value.length > MAX_SECRET_LENGTH)
      throw new FormInputError(`a secret is 1 to ${MAX_SECRET_LENGTH} characters`);
    const sealed = await sealFormSecret(this.#ring.keys, siteId, name, value);
    await this.sql.run(
      `INSERT INTO form_secrets (site_id, name, ciphertext, iv, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (site_id, name) DO UPDATE SET ciphertext = excluded.ciphertext, iv = excluded.iv, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      [siteId, name, sealed.ciphertext, sealed.iv, this.#now().toISOString(), by],
    );
  }

  /**
   * Makes a new signing secret for a webhook destination of the site's settings, stores it sealed
   * and returns it: the only time it is shown (RFC-0057 §3). A second call replaces it.
   */
  async rotateWebhookSecret(siteId: string, destinationId: string, by: string): Promise<string> {
    const { destinations } = await this.settings(siteId);
    const d = destinations.find((x) => x.id === destinationId);
    if (!d) throw new FormNotFoundError("no such destination");
    if (d.provider !== "webhook" && d.provider !== "sheet-script")
      throw new FormInputError("this destination is not signed");
    const secret = newWebhookSecret();
    await this.putSecret(siteId, webhookSecretName(destinationId), secret, by);
    return secret;
  }

  /** The opened secret (site Worker only), or `null`. */
  async readSecret(siteId: string, name: string): Promise<string | null> {
    const row = await this.sql.get<{ ciphertext: string; iv: string }>(
      "SELECT ciphertext, iv FROM form_secrets WHERE site_id = ? AND name = ?",
      [siteId, name],
    );
    return row
      ? openWithKeyring(this.#ring, siteId, name, { ciphertext: row.ciphertext, iv: row.iv })
      : null;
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

  /**
   * #546, after a key rotation: every stored secret only the previous key opens is sealed again
   * under the current one, so the previous key can be dropped. One statement per secret, CAS on its
   * old ciphertext (a secret replaced meanwhile is left as it is); `updated_at`/`updated_by` stay,
   * since no person changed the value. `unreadable` counts secrets neither key opens (sealed under
   * an older key still): they stay as they are and must be entered again.
   */
  async resealSecrets(): Promise<{ resealed: number; current: number; unreadable: number }> {
    const ring = this.#ring;
    const rows = await this.sql.all<{
      site_id: string;
      name: string;
      ciphertext: string;
      iv: string;
    }>("SELECT site_id, name, ciphertext, iv FROM form_secrets ORDER BY site_id, name");
    const out = { resealed: 0, current: 0, unreadable: 0 };
    for (const row of rows) {
      const sealed = { ciphertext: row.ciphertext, iv: row.iv };
      const now = await openFormSecret(ring.keys, row.site_id, row.name, sealed).then(
        () => true,
        () => false,
      );
      if (now) {
        out.current++;
        continue;
      }
      const value = ring.previous
        ? await openFormSecret(ring.previous.keys, row.site_id, row.name, sealed).catch(() => null)
        : null;
      if (value === null) {
        out.unreadable++;
        continue;
      }
      const next = await sealFormSecret(ring.keys, row.site_id, row.name, value);
      const res = await this.sql.run(
        "UPDATE form_secrets SET ciphertext = ?, iv = ? WHERE site_id = ? AND name = ? AND ciphertext = ? AND iv = ?",
        [next.ciphertext, next.iv, row.site_id, row.name, row.ciphertext, row.iv],
      );
      if (res.changes === 1) out.resealed++;
    }
    return out;
  }

  async deleteSecret(siteId: string, name: string): Promise<boolean> {
    const res = await this.sql.run("DELETE FROM form_secrets WHERE site_id = ? AND name = ?", [
      siteId,
      name,
    ]);
    return res.changes === 1;
  }
}
