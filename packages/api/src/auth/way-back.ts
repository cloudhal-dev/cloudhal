/**
 * RFC-0060 phase 5 (#947), invariant 8: an account always has a way back that exists on this
 * deployment. This module is the one place that says what "has a password", "has a passkey that
 * works here" and "the Owner has a way back" mean, as SQL conditions, so every write that could take
 * the last way in away carries its condition in the same statement or batch (AGENTS.md rule 4: no
 * interactive transactions). Two requests at once are then two statements in some order, and the
 * second one sees what the first left.
 *
 * - A **password** is a `credential` account sign-in would accept (fact G1): its `accountId` is the
 *   user's id and its hash is not empty.
 * - A **passkey works here** when its `rpId` is this Studio's (§6). One made for another host, or
 *   never stamped, opens nothing here.
 * - The **Owner** gets no reset link from an Administrator (the rank rule), so without a password
 *   the Owner needs a mail sender or another Administrator `cloudhal owner transfer` can promote
 *   (P5). Everybody else has the Administrator's link.
 *
 * Worker-safe: no Node imports.
 */
import type { SqlDriver, SqlStatement, SqlValue } from "@cloudhal/storage";

/** A SQL condition and the parameters of its placeholders, in order. */
export interface Condition {
  readonly sql: string;
  readonly params: readonly SqlValue[];
}

/** Better Auth's `providerId` of an email and password account. */
const CREDENTIAL = "credential";

/** The user `user` (a column, or `?`) has a password sign-in accepts. */
const hasPasswordSql = (user: string) =>
  `EXISTS (SELECT 1 FROM "account" pw WHERE pw."userId" = ${user} AND pw."accountId" = pw."userId" AND pw."providerId" = '${CREDENTIAL}' AND pw."password" IS NOT NULL AND pw."password" <> '')`;

/** The user has a password. */
export const hasPassword = (userId: string): Condition => ({
  sql: hasPasswordSql("?"),
  params: [userId],
});

const not = (c: Condition): Condition => ({ sql: `NOT ${c.sql}`, params: c.params });

/** Another member than `userId` is an Administrator. */
const otherAdministrator = (userId: string): Condition => ({
  sql: `EXISTS (SELECT 1 FROM "member" ad WHERE ad."role" = 'administrator' AND ad."userId" <> ?)`,
  params: [userId],
});

/**
 * The Owner keeps a way back when `userId` stops being an Administrator (a removal or a demotion):
 * there is a mail sender, or the Owner has a password, or another Administrator stays.
 */
export function ownerKeepsWayBack(userId: string, mail: boolean): Condition {
  if (mail) return { sql: "1 = 1", params: [] };
  const other = otherAdministrator(userId);
  return {
    sql: `(NOT EXISTS (SELECT 1 FROM "member" ow WHERE ow."role" = 'owner' AND NOT ${hasPasswordSql('ow."userId"')}) OR ${other.sql})`,
    params: other.params,
  };
}

/** `statement` with `condition` added to its `WHERE`. */
export function guarded(statement: SqlStatement, condition: Condition): SqlStatement {
  return {
    sql: `${statement.sql} AND ${condition.sql}`,
    params: [...(statement.params ?? []), ...condition.params],
  };
}

export interface NewPassword {
  readonly userId: string;
  /** Better Auth's own hash of it. */
  readonly hash: string;
  readonly rowId: string;
  readonly at: string;
}

/**
 * Sets a password whether or not the account has one: an update, then an insert only where there is
 * nothing to update. In one batch, two calls at once never leave two rows.
 */
export function writePassword(p: NewPassword): SqlStatement[] {
  return [
    {
      sql: `UPDATE "account" SET "password" = ?, "updatedAt" = ? WHERE "userId" = ? AND "accountId" = "userId" AND "providerId" = '${CREDENTIAL}'`,
      params: [p.hash, p.at, p.userId],
    },
    {
      sql: `INSERT INTO "account" ("id", "accountId", "providerId", "userId", "password", "createdAt", "updatedAt") SELECT ?, ?, '${CREDENTIAL}', ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM "account" WHERE "userId" = ? AND "accountId" = "userId" AND "providerId" = '${CREDENTIAL}')`,
      params: [p.rowId, p.userId, p.userId, p.hash, p.at, p.at, p.userId],
    },
  ];
}

export const endSessions = (userId: string): SqlStatement => ({
  sql: `DELETE FROM "session" WHERE "userId" = ?`,
  params: [userId],
});

export const deletePasskeys = (userId: string): SqlStatement => ({
  sql: `DELETE FROM "passkey" WHERE "userId" = ?`,
  params: [userId],
});

/**
 * Removes one of a member's own passkeys, never the last way in: without a password, another
 * passkey that works here must stay (any other, where passkeys are off and none works).
 */
export function deleteOwnPasskey(
  userId: string,
  id: string,
  rpId: string | undefined,
): SqlStatement {
  const password = hasPassword(userId);
  return {
    sql: `DELETE FROM "passkey" WHERE "id" = ? AND "userId" = ? AND (${password.sql} OR EXISTS (SELECT 1 FROM "passkey" o WHERE o."userId" = ? AND o."id" <> ?${rpId === undefined ? "" : ` AND o."rpId" = ?`}))`,
    params: [id, userId, ...password.params, userId, id, ...(rpId === undefined ? [] : [rpId])],
  };
}

export interface AdministratorRemoval {
  readonly userId: string;
  /** The reset link of an account without a password (only its hash is stored). */
  readonly reset: {
    readonly id: string;
    readonly tokenHash: string;
    readonly createdBy: string;
    readonly expiresAt: string;
  };
  readonly at: string;
}

/**
 * An Administrator's removal of a member's passkeys (P3): for an account without a password, the
 * reset link in the same batch (the second statement's `changes` says so), and the end of the
 * sessions those passkeys opened. Whether there is a password is read inside the batch, so a
 * password turned off a moment earlier still gets its link. Never the Owner's.
 */
export function administratorRemoval(r: AdministratorRemoval): SqlStatement[] {
  const { userId, reset, at } = r;
  const noPassword = not(hasPassword(userId));
  const member: Condition = {
    sql: `EXISTS (SELECT 1 FROM "member" t WHERE t."userId" = ? AND t."role" <> 'owner')`,
    params: [userId],
  };
  const passwordless = (s: SqlStatement) => guarded(guarded(s, noPassword), member);
  return [
    passwordless({
      sql: "UPDATE password_reset SET used_at = ? WHERE user_id = ? AND used_at IS NULL",
      params: [at, userId],
    }),
    passwordless({
      sql: "INSERT INTO password_reset (id, token_hash, user_id, created_by, created_at, expires_at) SELECT ?, ?, ?, ?, ?, ? WHERE 1 = 1",
      params: [reset.id, reset.tokenHash, userId, reset.createdBy, at, reset.expiresAt],
    }),
    passwordless(endSessions(userId)),
    guarded(deletePasskeys(userId), member),
  ];
}

export interface PasswordRemoval {
  readonly userId: string;
  /** The session asking. A revoked one can live on in its cookie cache for a minute. */
  readonly sessionId: string;
  /** This Studio's RP ID. */
  readonly rpId: string;
  /** The deployment can send mail. */
  readonly mail: boolean;
}

/** Why a password stayed (`PasswordRemoval`); `conflict` when the reason is gone again. */
export type PasswordStays =
  "signed_out" | "password_not_set" | "passkeys_required" | "owner_recovery_required" | "conflict";

const isOwner = `EXISTS (SELECT 1 FROM "member" ow WHERE ow."role" = 'owner' AND ow."userId" = ?)`;

/**
 * P1 A in one statement: the member's `credential` row goes only while the session lives, two
 * passkeys work here (or a synced one), and an Owner keeps a way back (P5).
 */
function deletePassword(r: PasswordRemoval): SqlStatement {
  const { userId, sessionId, rpId, mail } = r;
  const other = otherAdministrator(userId);
  return {
    sql:
      `DELETE FROM "account" WHERE "userId" = ? AND "providerId" = '${CREDENTIAL}'` +
      ` AND EXISTS (SELECT 1 FROM "session" WHERE "id" = ? AND "userId" = ?)` +
      ` AND EXISTS (SELECT 1 FROM "member" WHERE "userId" = ?)` +
      ` AND ((SELECT COUNT(*) FROM "passkey" WHERE "userId" = ? AND "rpId" = ?) >= 2 OR EXISTS (SELECT 1 FROM "passkey" WHERE "userId" = ? AND "rpId" = ? AND "backedUp" = 1))` +
      ` AND (? = 1 OR NOT ${isOwner} OR ${other.sql})`,
    params: [
      userId,
      sessionId,
      userId,
      userId,
      userId,
      rpId,
      userId,
      rpId,
      mail ? 1 : 0,
      userId,
      ...other.params,
    ],
  };
}

/** Removes the password, or says why it stayed (read after the refusal, for the answer only). */
export async function removePassword(
  sql: SqlDriver,
  r: PasswordRemoval,
): Promise<PasswordStays | undefined> {
  if ((await sql.run(deletePassword(r).sql, deletePassword(r).params)).changes > 0)
    return undefined;
  const { userId, sessionId, rpId } = r;
  const password = hasPassword(userId);
  const other = otherAdministrator(userId);
  const now = await sql.get<Record<string, number>>(
    `SELECT EXISTS (SELECT 1 FROM "session" WHERE "id" = ? AND "userId" = ?) AS "session", ${password.sql} AS "password", (SELECT COUNT(*) FROM "passkey" WHERE "userId" = ? AND "rpId" = ?) AS "passkeys", EXISTS (SELECT 1 FROM "passkey" WHERE "userId" = ? AND "rpId" = ? AND "backedUp" = 1) AS "synced", ${isOwner} AS "owner", ${other.sql} AS "administrator"`,
    [sessionId, userId, ...password.params, userId, rpId, userId, rpId, userId, ...other.params],
  );
  if (!now?.session) return "signed_out";
  if (!now.password) return "password_not_set";
  if (Number(now.passkeys) < 2 && !now.synced) return "passkeys_required";
  if (now.owner && !now.administrator && !r.mail) return "owner_recovery_required";
  return "conflict";
}

/** P7: the accounts a change of settings can lock out. Counts only, never names. */
export interface PasswordlessSummary {
  /** Members who sign in with passkeys only. */
  readonly accounts: number;
  /** Of those, the ones no passkey works for (passkeys off, or made for another Studio host). */
  readonly lockedOut: number;
  /** The Owner has no password, and there is neither a mail sender nor another Administrator. */
  readonly ownerAtRisk: boolean;
}

/** Members without a password and, of those, who has no passkey for `rpId`. */
export async function passwordlessMembers(
  sql: SqlDriver,
  rpId: string | undefined,
): Promise<Map<string, { readonly lockedOut: boolean; readonly owner: boolean }>> {
  const rows = await sql.all<{ userId: string; role: string; n: number }>(
    `SELECT m."userId", m."role", (SELECT COUNT(*) FROM "passkey" p WHERE p."userId" = m."userId" AND p."rpId" = ?) AS n FROM "member" m WHERE NOT ${hasPasswordSql('m."userId"')}`,
    [rpId ?? ""],
  );
  return new Map(
    rows.map((r) => [
      r.userId,
      { lockedOut: rpId === undefined || Number(r.n) === 0, owner: r.role === "owner" },
    ]),
  );
}

export async function passwordlessSummary(
  sql: SqlDriver,
  o: { readonly rpId: string | undefined; readonly mail: boolean },
): Promise<PasswordlessSummary> {
  const found = [...(await passwordlessMembers(sql, o.rpId)).values()];
  const owner = found.some((m) => m.owner);
  const administrators =
    owner && !o.mail
      ? await sql.get<{ n: number }>(
          `SELECT COUNT(*) AS n FROM "member" WHERE "role" = 'administrator'`,
        )
      : undefined;
  return {
    accounts: found.length,
    lockedOut: found.filter((m) => m.lockedOut).length,
    ownerAtRisk: owner && !o.mail && Number(administrators?.n ?? 0) === 0,
  };
}
