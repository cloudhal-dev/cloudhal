/**
 * Studio passkeys (RFC-0060 phase 1, ADR-0061, #794): the plugin's setup, its rate rules, and
 * Cloudhal's own reads and writes of the `passkey` table (migration `0051_passkeys`). The
 * columns `lastUsedAt` and `rpId` are written here with the `SqlDriver`, never through Better
 * Auth's adapter. Rename, removal and listing are Cloudhal routes (`routes/passkeys.ts`): the
 * plugin's own `delete-passkey`, `update-passkey` and `list-user-passkeys` answer 404 (§2).
 */
import { passkey } from "@better-auth/passkey";
import type { SqlDriver } from "@cloudhal/storage";
import type { BetterAuthPlugin } from "better-auth";
import { lastLoginMethod } from "better-auth/plugins";

/**
 * Where passkeys work (RFC-0060 §6): the RP ID, an exact host and never a parent domain, and the
 * origins assertions may come from. Both come from configuration or the platform's routing,
 * never from a header a client sets (invariant 2). Absent, passkeys are off.
 */
export interface PasskeySettings {
  readonly rpID: string;
  readonly origin: string | readonly string[];
}

/** RFC-0060 §1: the plugin has no limits of its own. */
export const PASSKEY_LIMITS = { perMember: 10, nameMax: 64 } as const;

/** The path of a passkey sign-in, which the membership rule covers as it covers a password's. */
export const PASSKEY_SIGN_IN_PATH = "/passkey/verify-authentication";

/** The plugin's endpoints HTTP callers never reach: Cloudhal's routes list, rename and remove. */
export const FENCED_PASSKEY_PATHS =
  /^\/api\/auth\/passkey\/(delete|update|list-user)-passkeys?(\/|$)/;

/**
 * Better Auth's database limiter (§5, Security): the options endpoints write a `verification`
 * row each, and the verify endpoints are brute-force targets. Per client address and minute.
 */
export const PASSKEY_RATE_RULES = {
  "/passkey/generate-authenticate-options": { window: 60, max: 30 },
  "/passkey/verify-authentication": { window: 60, max: 10 },
  "/passkey/generate-register-options": { window: 60, max: 10 },
  "/passkey/verify-registration": { window: 60, max: 10 },
} as const;

/**
 * The plugin as RFC-0060 §3 sets it: a discoverable credential (autofill needs it) and user
 * verification at registration and every sign-in, so one gesture is two factors. Registration
 * always needs a session (F4), so a passkey never creates an account (invariant 1).
 */
export function passkeyPlugin(settings: PasskeySettings): BetterAuthPlugin {
  return passkey({
    rpID: settings.rpID,
    rpName: "Cloudhal Studio",
    origin: typeof settings.origin === "string" ? settings.origin : [...settings.origin],
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
    registration: { requireSession: true },
  });
}

/**
 * Better Auth's `last-login-method` cookie (F11): `email` or `passkey`, never an account. Studio
 * reads it for §5's "Last used" badge (`apps/studio/src/lib/auth.ts`, same name).
 */
export const LAST_LOGIN_METHOD_COOKIE = "better-auth.last_used_login_method";

/**
 * RFC-0060 §5's "Last used": the plugin in cookie mode, so no `user` column (`storeInDatabase`
 * off). It writes a 30-day cookie scripts can read after any response that sets the session
 * cookie. Mounted only beside the passkey plugin, where there is more than one way in.
 */
export function lastLoginMethodPlugin(): BetterAuthPlugin {
  return lastLoginMethod({ cookieName: LAST_LOGIN_METHOD_COOKIE, storeInDatabase: false });
}

/** What Studio and the audit log see of a passkey: never the credential ID or the key. */
export interface PasskeyView {
  readonly id: string;
  readonly name: string | null;
  readonly createdAt: string | null;
  readonly lastUsedAt: string | null;
  /** The RP ID it was made for; it works only there (§6). */
  readonly rpId: string | null;
  /** A synced passkey (`true`) or one bound to its device. */
  readonly backedUp: boolean;
  /** The authenticator model's AAGUID; zeros on privacy-preserving platforms. */
  readonly aaguid: string | null;
}

export interface PasskeyService {
  /** Set when this runtime has a usable RP ID; then the plugin is mounted. */
  readonly settings: PasskeySettings | undefined;
  list(userId: string): Promise<PasskeyView[]>;
  count(userId: string): Promise<number>;
  get(userId: string, id: string): Promise<PasskeyView | undefined>;
  /** The renamed passkey, or `undefined` when the member has none with that id. */
  rename(userId: string, id: string, name: string): Promise<PasskeyView | undefined>;
  /** The removed passkey, or `undefined` when the member has none with that id. */
  remove(userId: string, id: string): Promise<PasskeyView | undefined>;
  /** Removes every passkey of a member; the count removed. */
  removeAll(userId: string): Promise<number>;
  /** After a registration: records the RP ID the passkey was made for. */
  stampCreated(userId: string, id: string): Promise<PasskeyView | undefined>;
  /** After a sign-in: records when. */
  stampUsed(credentialID: string): Promise<void>;
  /** RFC-0060 §5 (Members): how many passkeys each person holds, by user id. */
  counts(): Promise<Map<string, number>>;
  /** When each of a person's live sessions began (§4's notice and the passkey password reset). */
  sessionStarts(userId: string): Promise<Date[]>;
}

type PasskeyRow = {
  id: string;
  name: string | null;
  createdAt: string | number | null;
  lastUsedAt: string | null;
  rpId: string | null;
  backedUp: number | boolean;
  aaguid: string | null;
};

const COLUMNS = `"id", "name", "createdAt", "lastUsedAt", "rpId", "backedUp", "aaguid"`;

function view(r: PasskeyRow): PasskeyView {
  return {
    id: r.id,
    name: r.name,
    createdAt: r.createdAt === null ? null : storedDate(r.createdAt).toISOString(),
    lastUsedAt: r.lastUsedAt,
    rpId: r.rpId,
    backedUp: r.backedUp === true || r.backedUp === 1,
    aaguid: r.aaguid,
  };
}

/** A passkey name after trimming, or `undefined` when it breaks §1's rule. */
export function passkeyName(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const name = raw.trim();
  return name.length >= 1 && name.length <= PASSKEY_LIMITS.nameMax ? name : undefined;
}

/** A date column as Better Auth's adapters store it: ISO text, or milliseconds. */
export function storedDate(v: string | number | null | undefined): Date {
  if (v === null || v === undefined) return new Date(Number.NaN);
  return new Date(typeof v === "number" || /^\d+$/.test(v) ? Number(v) : v);
}

export function createPasskeyService(
  sql: SqlDriver,
  settings: PasskeySettings | undefined,
  now: () => Date,
): PasskeyService {
  const one = async (userId: string, id: string) => {
    const r = await sql.get<PasskeyRow>(
      `SELECT ${COLUMNS} FROM "passkey" WHERE "id" = ? AND "userId" = ?`,
      [id, userId],
    );
    return r ? view(r) : undefined;
  };
  return {
    settings,
    async list(userId) {
      const rows = await sql.all<PasskeyRow>(
        `SELECT ${COLUMNS} FROM "passkey" WHERE "userId" = ? ORDER BY "createdAt", "id"`,
        [userId],
      );
      return rows.map(view);
    },
    async count(userId) {
      const r = await sql.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM "passkey" WHERE "userId" = ?`,
        [userId],
      );
      return r?.n ?? 0;
    },
    get: one,
    async rename(userId, id, name) {
      const r = await sql.run(`UPDATE "passkey" SET "name" = ? WHERE "id" = ? AND "userId" = ?`, [
        name,
        id,
        userId,
      ]);
      return r.changes === 1 ? one(userId, id) : undefined;
    },
    async remove(userId, id) {
      const before = await one(userId, id);
      if (!before) return undefined;
      const r = await sql.run(`DELETE FROM "passkey" WHERE "id" = ? AND "userId" = ?`, [
        id,
        userId,
      ]);
      return r.changes === 1 ? before : undefined;
    },
    async removeAll(userId) {
      return (await sql.run(`DELETE FROM "passkey" WHERE "userId" = ?`, [userId])).changes;
    },
    async stampCreated(userId, id) {
      if (!settings) return undefined;
      await sql.run(
        `UPDATE "passkey" SET "rpId" = ? WHERE "id" = ? AND "userId" = ? AND "rpId" IS NULL`,
        [settings.rpID, id, userId],
      );
      return one(userId, id);
    },
    async stampUsed(credentialID) {
      await sql.run(`UPDATE "passkey" SET "lastUsedAt" = ? WHERE "credentialID" = ?`, [
        now().toISOString(),
        credentialID,
      ]);
    },
    async counts() {
      const rows = await sql.all<{ userId: string; n: number }>(
        `SELECT "userId", COUNT(*) AS n FROM "passkey" GROUP BY "userId"`,
      );
      return new Map(rows.map((r) => [r.userId, r.n]));
    },
    async sessionStarts(userId) {
      const rows = await sql.all<{ createdAt: string | number }>(
        `SELECT "createdAt" FROM "session" WHERE "userId" = ?`,
        [userId],
      );
      return rows.map((r) => storedDate(r.createdAt)).filter((d) => !Number.isNaN(d.getTime()));
    },
  };
}
