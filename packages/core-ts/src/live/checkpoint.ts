/**
 * When a room commits its op log to the store (RFC-0058 §4, §6a.3): after 2 s of quiet, once 50
 * ops wait, and at least every 30 s while writes continue. A checkpoint the store refused for
 * another reason than a conflict waits `CHECKPOINT_RETRY_MS` before the next try. Pure; the
 * runtime asks `checkpointDue` on its tick and wakes at `checkpointWake`.
 */
import { CHECKPOINT_EVERY_OPS, CHECKPOINT_MAX_MS, CHECKPOINT_QUIET_MS } from "./limits.ts";

export type CheckpointReason = "quiet" | "ops" | "max";

export interface CheckpointState {
  now: number;
  /** Ops waiting for a checkpoint. */
  pending: number;
  /** When the oldest of them was applied. */
  firstPendingAt?: number | undefined;
  /** When the newest was applied. */
  lastWriteAt?: number | undefined;
  /** No checkpoint before this (a refused one's back-off). */
  retryAt?: number | undefined;
}

/** Why a checkpoint is due now, or nothing. */
export function checkpointDue(s: CheckpointState): CheckpointReason | undefined {
  if (s.pending === 0) return undefined;
  if (s.retryAt !== undefined && s.now < s.retryAt) return undefined;
  if (s.pending >= CHECKPOINT_EVERY_OPS) return "ops";
  if (s.firstPendingAt !== undefined && s.now - s.firstPendingAt >= CHECKPOINT_MAX_MS) return "max";
  if (s.lastWriteAt !== undefined && s.now - s.lastWriteAt >= CHECKPOINT_QUIET_MS) return "quiet";
  return undefined;
}

/** When the next checkpoint falls due, if ops wait. */
export function checkpointWake(s: CheckpointState): number | undefined {
  if (s.pending === 0) return undefined;
  if (s.retryAt !== undefined && s.now < s.retryAt) return s.retryAt;
  if (s.pending >= CHECKPOINT_EVERY_OPS) return s.now;
  const quiet = (s.lastWriteAt ?? s.now) + CHECKPOINT_QUIET_MS;
  const max = (s.firstPendingAt ?? s.now) + CHECKPOINT_MAX_MS;
  return Math.min(quiet, max);
}

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** A 53-bit hash of `text` under `seed` (cyrb53): fast, synchronous, not cryptographic. */
function hash53(text: string, seed: number): number {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/**
 * Ids `<prefix>_<20 Crockford characters>` (the store's `newId` shape) that depend only on `seed`
 * and the order they are asked for. A room seeds them with its log's salt and the op's sequence
 * number, so an op applied again after a restart mints the ids it minted the first time.
 */
export function seededIds(seed: string): (prefix: string) => string {
  let n = 0;
  return (prefix) => {
    n += 1;
    let out = "";
    for (let part = 0; out.length < 20; part++) {
      let h = hash53(`${seed}:${prefix}:${n}`, part);
      for (let i = 0; i < 10 && out.length < 20; i++) {
        out += CROCKFORD[h % 32];
        h = Math.floor(h / 32);
      }
    }
    return `${prefix}_${out}`;
  };
}
