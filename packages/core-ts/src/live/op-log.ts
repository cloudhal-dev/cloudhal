/**
 * A room's op log (RFC-0058 §2, §6a.3, §9), without a runtime: the writes applied since the last
 * checkpoint, in order, with how far they are durable (`flushed`) and how far they are in the
 * store (`checkpointed`).
 *
 * - **One order.** `append` hands out the next sequence number; nothing reorders.
 * - **Durable, then answered.** The runtime writes `unflushed()` to room storage every 250 ms
 *   (`OPLOG_FLUSH_MS`) and marks it `flushed`; an agent's reply waits for that.
 * - **Store before save.** A checkpoint writes `pending()` to the store with one CAS and then
 *   `checkpointed(through)` drops them. A room with no log loads from the store.
 * - **Duplicates.** The same actor's identical call (`digest`) within `WRITE_DUPLICATE_MS` is a
 *   retry: `duplicate` finds it, in the log or among recent checkpointed ops.
 *
 * Pure and Worker-safe; clocks are the caller's.
 */
import { WRITE_ANSWERS_KEPT, WRITE_DUPLICATE_MS } from "./limits.ts";
import type { LoggedOp, OpLogMeta } from "./write-types.ts";

interface Recent {
  actorId: string;
  digest: string;
  seq: number;
  at: number;
}

export class OpLog {
  #entries: LoggedOp[] = [];
  #seq = 0;
  #flushed = 0;
  #checkpointed = 0;
  #rev = 0;
  #recent: Recent[] = [];

  /** The last sequence number handed out. */
  get seq(): number {
    return this.#seq;
  }

  /** Ops up to this one are durable in room storage. */
  get flushedSeq(): number {
    return this.#flushed;
  }

  /** Ops up to this one are in the store. */
  get checkpointedSeq(): number {
    return this.#checkpointed;
  }

  /** The `rev` of the last checkpoint (or of the node as the room loaded it). */
  get rev(): number {
    return this.#rev;
  }

  /** Starts a log at the node's stored `rev`, numbering after `seq` (a fresh room's `seq` is 0). */
  start(rev: number, seq = this.#seq): void {
    this.#rev = rev;
    this.#seq = Math.max(this.#seq, seq);
    this.#flushed = this.#seq;
    this.#checkpointed = this.#seq;
    this.#entries = [];
  }

  /** Appends one applied op with the next sequence number. */
  append(op: Omit<LoggedOp, "seq">): LoggedOp {
    this.#seq += 1;
    const entry: LoggedOp = { ...op, seq: this.#seq };
    this.#entries.push(entry);
    return entry;
  }

  /**
   * Hands out the next sequence number with no op (RFC-0058 §5: an outside write's change to a
   * page's draft, already in the store, is a version of the draft but nothing to checkpoint).
   * With nothing waiting, the number counts as flushed and checkpointed too.
   */
  skip(): number {
    this.#seq += 1;
    if (this.#entries.length === 0) {
      this.#flushed = this.#seq;
      this.#checkpointed = this.#seq;
    }
    return this.#seq;
  }

  /** Ops not yet written to room storage, oldest first. */
  unflushed(): LoggedOp[] {
    return this.#entries.filter((e) => e.seq > this.#flushed);
  }

  /** Ops up to `seq` are durable. */
  flushed(seq: number): void {
    this.#flushed = Math.max(this.#flushed, Math.min(seq, this.#seq));
  }

  /** Ops waiting for a checkpoint, oldest first. */
  pending(): LoggedOp[] {
    return [...this.#entries];
  }

  get size(): number {
    return this.#entries.length;
  }

  /** Ops up to `through` are in the store at `rev`: they leave the log. */
  checkpointed(through: number, rev: number): void {
    for (const e of this.#entries)
      if (e.seq <= through)
        this.#recent.push({ actorId: e.actor.id, digest: e.digest, seq: e.seq, at: e.at });
    this.#entries = this.#entries.filter((e) => e.seq > through);
    this.#checkpointed = Math.max(this.#checkpointed, through);
    this.#flushed = Math.max(this.#flushed, through);
    this.#rev = rev;
    if (this.#recent.length > WRITE_ANSWERS_KEPT)
      this.#recent = this.#recent.slice(-WRITE_ANSWERS_KEPT);
  }

  /** The node was loaded again from the store at `rev` (an outside write, or a restart). */
  rebased(rev: number): void {
    this.#rev = rev;
  }

  /** Ops that could not be applied again after an outside write: they leave the log. */
  drop(seqs: ReadonlySet<number>): LoggedOp[] {
    const dropped = this.#entries.filter((e) => seqs.has(e.seq));
    this.#entries = this.#entries.filter((e) => !seqs.has(e.seq));
    return dropped;
  }

  /** The op this call repeats: the same actor and digest within `WRITE_DUPLICATE_MS`. */
  duplicate(actorId: string, digest: string, now: number): { seq: number } | undefined {
    const since = now - WRITE_DUPLICATE_MS;
    this.#recent = this.#recent.filter((r) => r.at >= since);
    const logged = this.#entries.find(
      (e) => e.actor.id === actorId && e.digest === digest && e.at >= since,
    );
    if (logged) return { seq: logged.seq };
    const recent = this.#recent.find((r) => r.actorId === actorId && r.digest === digest);
    return recent ? { seq: recent.seq } : undefined;
  }

  /** What a runtime keeps beside the entries. */
  meta(
    extra: Pick<OpLogMeta, "inflight" | "snapshotId" | "salt" | "base" | "recovery"> = {},
  ): OpLogMeta {
    return { v: 1, seq: this.#seq, checkpointed: this.#checkpointed, rev: this.#rev, ...extra };
  }

  /** A log as a runtime kept it: its meta and its durable entries (all of them flushed). */
  restore(meta: OpLogMeta, entries: readonly LoggedOp[]): void {
    const kept = entries
      .filter((e) => e.seq > meta.checkpointed && e.seq <= meta.seq)
      .sort((a, b) => a.seq - b.seq);
    this.#entries = kept;
    this.#seq = meta.seq;
    this.#flushed = meta.seq;
    this.#checkpointed = meta.checkpointed;
    this.#rev = meta.rev;
  }
}
