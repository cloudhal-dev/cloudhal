/**
 * RFC-0064 (ADR-0063, #1007): the Owner lets `cloudhal pull` copy one site, without the deployment
 * token. An approval makes a code (2 minutes, one use); the command exchanges it, with a secret
 * that never left it, for a token that reads that site for an hour.
 *
 * - Only hashes are stored; the plaintexts are returned once.
 * - The exchange is one guarded UPDATE, so two requests with one code cannot both win.
 * - Every use of the token asks again whether its person is the Owner. Once they are not, it ends
 *   for good, also when they become the Owner again.
 *
 * What a token opens is `ROUTE_SCOPES`' `export-grant` (`routes/admin.ts`). Worker-safe.
 */
import type { SqlDriver } from "@cloudhal/storage";
import type { StaffService } from "./auth.ts";
import type { MemberRow } from "./staff.ts";
import { base64url, hashToken, isToken, newToken } from "./tokens.ts";

export const EXPORT_CODE_PREFIX = "chxc_";
export const EXPORT_TOKEN_PREFIX = "chx_";
export const EXPORT_CODE_MS = 2 * 60_000;
export const EXPORT_TOKEN_MS = 60 * 60_000;

/** An approval that can still be used; `person` approved it and is the Owner. */
export interface ExportGrant {
  readonly id: string;
  readonly siteId: string;
  readonly person: MemberRow;
}

/** An approval as Studio lists it. */
export interface RunningExport {
  readonly id: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  /** The command has its token; false while the approval waits for it. */
  readonly started: boolean;
}

interface Issued {
  readonly grant: ExportGrant;
  readonly expiresAt: string;
}

type Row = { id: string; site_id: string; user_id: string };

const LIVE = "ended_at IS NULL AND expires_at > ?";

/** The base64url SHA-256 of `verifier`, as RFC 7636 §4.2 makes a challenge. */
async function challengeOf(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

/** 32 bytes as base64url. */
export const isChallenge = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);

/** RFC 7636 §4.1. */
const isVerifier = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9._~-]{43,128}$/.test(value);

export class ExportGrants {
  readonly #sql: SqlDriver;
  readonly #staff: StaffService;

  constructor(sql: SqlDriver, staff: StaffService) {
    this.#sql = sql;
    this.#staff = staff;
  }

  async #owner(userId: string): Promise<MemberRow | undefined> {
    const member = await this.#staff.store.member(userId);
    return member?.role === "owner" ? member : undefined;
  }

  /** The approval in `row` while its person is the Owner; ends it when they are not. */
  async #granted(row: Row | undefined, now: Date): Promise<ExportGrant | undefined> {
    if (!row) return undefined;
    const person = await this.#owner(row.user_id);
    if (person) return { id: row.id, siteId: row.site_id, person };
    await this.#sql.run("UPDATE export_grants SET ended_at = ? WHERE id = ? AND ended_at IS NULL", [
      now.toISOString(),
      row.id,
    ]);
    return undefined;
  }

  /** The Owner's approval; the caller has checked who they are. */
  async approve(input: {
    readonly siteId: string;
    readonly userId: string;
    readonly challenge: string;
    readonly now: Date;
  }): Promise<{ id: string; code: string; expiresAt: string }> {
    const { siteId, userId, challenge, now } = input;
    const id = `xg_${crypto.randomUUID().replaceAll("-", "")}`;
    const code = newToken(EXPORT_CODE_PREFIX);
    const at = now.toISOString();
    const expiresAt = new Date(now.getTime() + EXPORT_CODE_MS).toISOString();
    await this.#sql.batch([
      { sql: "DELETE FROM export_grants WHERE expires_at <= ?", params: [at] },
      {
        sql: "INSERT INTO export_grants (id, site_id, user_id, challenge, code_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        params: [id, siteId, userId, challenge, await hashToken(code), at, expiresAt],
      },
    ]);
    return { id, code, expiresAt };
  }

  /** The token for `code`, once; undefined for a used or expired code or another command's secret. */
  async redeem(
    code: unknown,
    verifier: unknown,
    now: Date,
  ): Promise<(Issued & { readonly token: string }) | undefined> {
    if (!isToken(EXPORT_CODE_PREFIX, code) || !isVerifier(verifier)) return undefined;
    const found = [await hashToken(code), await challengeOf(verifier), now.toISOString()];
    const where = `code_hash = ? AND challenge = ? AND token_hash IS NULL AND ${LIVE}`;
    const row = await this.#sql.get<Row>(
      `SELECT id, site_id, user_id FROM export_grants WHERE ${where}`,
      found,
    );
    const grant = await this.#granted(row, now);
    if (!grant) return undefined;
    const token = newToken(EXPORT_TOKEN_PREFIX);
    const expiresAt = new Date(now.getTime() + EXPORT_TOKEN_MS).toISOString();
    const { changes } = await this.#sql.run(
      `UPDATE export_grants SET token_hash = ?, expires_at = ? WHERE ${where}`,
      [await hashToken(token), expiresAt, ...found],
    );
    return changes === 1 ? { grant, token, expiresAt } : undefined;
  }

  /** The approval `token` still stands for. */
  async verify(token: unknown, now: Date): Promise<ExportGrant | undefined> {
    if (!isToken(EXPORT_TOKEN_PREFIX, token)) return undefined;
    const row = await this.#sql.get<Row>(
      `SELECT id, site_id, user_id FROM export_grants WHERE token_hash = ? AND ${LIVE}`,
      [await hashToken(token), now.toISOString()],
    );
    return this.#granted(row, now);
  }

  /** What `userId` approved for `siteId` and has not ended. */
  async running(siteId: string, userId: string, now: Date): Promise<RunningExport[]> {
    const rows = await this.#sql.all<{
      id: string;
      created_at: string;
      expires_at: string;
      started: number;
    }>(
      `SELECT id, created_at, expires_at, token_hash IS NOT NULL AS started FROM export_grants WHERE site_id = ? AND user_id = ? AND ${LIVE} ORDER BY created_at, id`,
      [siteId, userId, now.toISOString()],
    );
    return rows.map((r) => ({
      id: r.id,
      createdAt: r.created_at,
      expiresAt: r.expires_at,
      started: Boolean(r.started),
    }));
  }

  /** Ends an approval of `siteId`, its token with it; false when there was none to end. */
  async end(siteId: string, id: string, now: Date): Promise<boolean> {
    const at = now.toISOString();
    const { changes } = await this.#sql.run(
      `UPDATE export_grants SET ended_at = ? WHERE id = ? AND site_id = ? AND ${LIVE}`,
      [at, id, siteId, at],
    );
    return changes === 1;
  }
}
