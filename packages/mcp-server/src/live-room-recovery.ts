/**
 * When a live body's checkpoints go as a recovery revision (RFC-0058 §4, phase D3b), the part of
 * `RoomBody` that counts refusals. The store's half is `@cloudhal/core-ts/live`'s
 * `writeRecoveryRevision`; `live-room-checkpoint.ts` chooses between the two writes.
 *
 * - **The hour.** The first checkpoint the store refuses (not a conflict) starts it; a stored
 *   checkpoint ends it. The first checkpoint tried an hour or more after it (the room retries every
 *   30 s while ops wait) is written as a recovery revision. The start is kept in the op log's meta
 *   (`OpLogMeta.recovery`), so a Durable Object evicted or hibernated meanwhile keeps its hour.
 * - **Never in a loop.** A stored recovery ends the refusals: a later checkpoint needs new steps,
 *   and whether the store takes it is the editors' to fix (the recovered body's names are no
 *   longer fresh, so the catalog check passes them). A recovery the store refuses too starts the
 *   hour again and is not tried again until the log holds an op after the ones it held (`tried`,
 *   kept in the meta as well): without new steps the room never writes one every hour.
 */
import type { Actor } from "@cloudhal/core-contracts";
import { type OpLogMeta, RECOVERY_AFTER_MS } from "@cloudhal/core-ts/live";

export type RecoveryState = NonNullable<OpLogMeta["recovery"]>;

/** A recovery revision being written, for its audit rows (`live-room-audit.ts`). */
export interface Recovering {
  /** When the room wrote it (ms). */
  at: number;
  /** When the refusals began (ms). */
  since: number;
  /** The body's version it holds. */
  version: number;
  /** The room, as the actor of the recovery's own row. */
  by: Actor;
  /** Why the last checkpoint was refused, when the store said. */
  refusal?: string;
}

export class BodyRecovery {
  readonly #now: () => number;
  #since: number | undefined;
  #tried: number | undefined;
  #refusal: string | undefined;

  constructor(now: () => number) {
    this.#now = now;
  }

  /** When checkpoints began to be refused (ms), while they are. */
  get since(): number | undefined {
    return this.#since;
  }

  /** Why the last one was refused, when the store said. */
  get refusal(): string | undefined {
    return this.#refusal;
  }

  /** As the op log's meta keeps it; nothing while checkpoints are stored. */
  get state(): RecoveryState | undefined {
    if (this.#since === undefined) return undefined;
    return { since: this.#since, ...(this.#tried !== undefined ? { tried: this.#tried } : {}) };
  }

  /** From the op log's meta, when the room is built again. */
  restore(state: RecoveryState | undefined): void {
    this.#since = state?.since;
    this.#tried = state?.tried;
  }

  /** A checkpoint holding the ops up to `seq` goes as a recovery revision (see the module comment). */
  due(seq: number): boolean {
    if (this.#since === undefined || this.#now() - this.#since < RECOVERY_AFTER_MS) return false;
    return this.#tried === undefined || seq > this.#tried;
  }

  /**
   * The store refused a checkpoint (`why`, its error). `recovery`: it was a recovery revision
   * holding the ops up to that `seq`.
   */
  refused(why: unknown, recovery?: { seq: number }): void {
    const now = this.#now();
    this.#since ??= now;
    if (why instanceof Error) this.#refusal = why.message;
    if (!recovery) return;
    this.#since = now;
    this.#tried = recovery.seq;
  }

  /** A checkpoint was stored: the refusals are over. */
  stored(): void {
    this.#since = undefined;
    this.#tried = undefined;
    this.#refusal = undefined;
  }
}
