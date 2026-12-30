/**
 * Bounded retries of D1 reads that failed in transit (#290). D1 is one Durable Object. When the
 * object moves, a request that was on its way gets "Network connection lost" or a reset, and the
 * next one reaches the new owner. That move happens on Cloudflare (a deploy, an eviction) and in a
 * self-host cluster on every graceful handoff (RFC-0047 §7). Cloudflare's guidance is to retry
 * such errors when the statement is idempotent. Only reads are retried here: a lost write may
 * still have been applied, so writes and batches fail as before and their callers decide.
 */

/** Waits before the 2nd, 3rd, … attempt: about 2 s in all, longer than a graceful handoff. */
export const D1_READ_RETRY_DELAYS_MS: readonly number[] = [50, 150, 300, 600, 900];

/** The messages of errors that never reached the database, or lost it while it moved. */
const TRANSIENT = [
  "network connection lost",
  "durable object reset",
  "storage caused object to be reset",
  "cannot resolve durable object due to transient issue",
  "internal error in durable object storage",
];

/** Whether `error` (or its cause) is a D1 or Durable Object error worth retrying. */
export function isTransientD1Error(error: unknown): boolean {
  for (let e: unknown = error, depth = 0; e && depth < 4; depth++) {
    const err = e as {
      message?: unknown;
      retryable?: unknown;
      overloaded?: unknown;
      cause?: unknown;
    };
    if (err.overloaded === true) return false;
    if (err.retryable === true) return true;
    const message = typeof err.message === "string" ? err.message.toLowerCase() : "";
    if (TRANSIENT.some((t) => message.includes(t))) return true;
    e = err.cause;
  }
  return false;
}

/** What D1 says when it refuses work because it has too much of it (#984). */
const OVERLOADED = [
  "d1 db is overloaded",
  "requests queued for too long",
  "too many requests queued",
];

/**
 * Whether `error` (or its cause) is D1 refusing work because it is overloaded. Never retried here:
 * more load is what it refuses. D1 does not say whether a refused write was applied.
 */
export function isD1Overloaded(error: unknown): boolean {
  for (let e: unknown = error, depth = 0; e && depth < 4; depth++) {
    const err = e as { message?: unknown; overloaded?: unknown; cause?: unknown };
    if (err.overloaded === true) return true;
    const message = typeof err.message === "string" ? err.message.toLowerCase() : "";
    if (OVERLOADED.some((t) => message.includes(t))) return true;
    e = err.cause;
  }
  return false;
}

/**
 * A statement that only reads: it starts with `SELECT`, or with `WITH` and changes nothing.
 * `RETURNING` is a write's clause, so it never counts as a read.
 */
export function isReadOnlySql(sql: string): boolean {
  const head = sql.trimStart().slice(0, 6).toLowerCase();
  if (head === "select") return !/\breturning\b/i.test(sql);
  if (head.startsWith("with") && !/\w/.test(head.charAt(4)))
    return !/\b(?:insert|update|delete|replace|returning)\b/i.test(sql);
  return false;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Runs `read`, again after each delay while it fails with a transient error. */
export async function retryRead<T>(
  read: () => Promise<T>,
  delays: readonly number[] = D1_READ_RETRY_DELAYS_MS,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await read();
    } catch (error) {
      const wait = delays[attempt];
      if (wait === undefined || !isTransientD1Error(error)) throw error;
      await sleep(wait);
    }
  }
}
