/**
 * RFC-0060 §5 "Cost" (#796): the scheduler's hourly system job that deletes expired rows of
 * Better Auth's `verification` table. Every visit to `/login` that starts passkey autofill writes
 * one challenge row, valid five minutes (F8), and nothing deletes it unless it is used; the same
 * table holds OAuth codes and reset tokens, which are refused once expired anyway. On the admin
 * Worker's tick (and so the self-host image's) and on Node's (`cloudhal studio`, `dev`, `mcp`).
 *
 * Bounded: up to `VERIFICATION_PRUNE_BATCHES` statements of `VERIFICATION_PRUNE_BATCH` rows each,
 * while they come back full; what is left goes next hour. One statement per batch, no transaction
 * (hard rule 4). Better Auth's adapters store `expiresAt` as ISO text, but an integer (epoch
 * milliseconds) is compared as one, so a row of either kind is deleted only once it has expired.
 */
import { hourlyAt, type SystemJobDefinition } from "@cloudhal/schedules";
import type { SqlDriver } from "@cloudhal/storage";

export const VERIFICATION_PRUNE_BATCH = 500;
export const VERIFICATION_PRUNE_BATCHES = 4;

const EXPIRED = `(typeof("expiresAt") = 'text' AND "expiresAt" < ?) OR (typeof("expiresAt") IN ('integer', 'real') AND "expiresAt" < ?)`;

/** Deletes `verification` rows whose `expiresAt` is before `now`; how many went. */
export async function pruneExpiredVerifications(
  sql: SqlDriver,
  options: { readonly now: Date; readonly batch?: number; readonly batches?: number },
): Promise<{ deleted: number; more: boolean }> {
  const batch = options.batch ?? VERIFICATION_PRUNE_BATCH;
  const batches = options.batches ?? VERIFICATION_PRUNE_BATCHES;
  const params = [options.now.toISOString(), options.now.getTime()];
  let deleted = 0;
  for (let i = 0; i < batches; i++) {
    const r = await sql.run(
      `DELETE FROM "verification" WHERE "id" IN (SELECT "id" FROM "verification" WHERE ${EXPIRED} LIMIT ${batch})`,
      params,
    );
    deleted += r.changes;
    if (r.changes < batch) return { deleted, more: false };
  }
  return { deleted, more: true };
}

export function verificationPruneJob(
  sql: SqlDriver,
  log: (line: string) => void,
): SystemJobDefinition {
  return {
    name: "auth.verification.prune",
    cost: VERIFICATION_PRUNE_BATCHES,
    // :37, alone: at :17 its cost would push the comments and analytics jobs to the next tick.
    next: hourlyAt(37),
    async run({ now }) {
      const r = await pruneExpiredVerifications(sql, { now });
      if (r.deleted > 0)
        log(
          `auth verification: ${r.deleted} expired row(s) deleted${r.more ? " (more next run)" : ""}`,
        );
    },
  };
}
