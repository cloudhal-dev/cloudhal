/**
 * The commit-based client of a live body (RFC-0058 §4): one batch in flight at a time, named by a
 * `batchId`. The room answers it with the batch as committed (`accepted`), and the client takes
 * those steps in place of its own, so a batch the room rebased is never applied twice. Adapted
 * from prosemirror-collab-commit's approach, without the dependency (ADR-0053). Pure: the editor
 * plugin (phase D) wraps it.
 *
 * While its batch is in flight the client shows it as the room would commit it now: the room's own
 * `rebaseBatch` over the same committed steps, from the batch as sent. So what the room commits is
 * what the client already shows (§11a gate 7) by construction, not by two rebases agreeing; a
 * client that rebased the batch step by step as commits arrived could disagree with the room's
 * one-pass rebase (phase 0 found such a history). Later local steps are rebased with `rebaseLocal`.
 *
 * That rebase covers every step since the batch's base, so it runs when the client is read (`doc`,
 * `unconfirmed`, `apply`, `send`, or its own answer), not per frame: others' steps only move
 * `confirmed` and wait in `#incoming`. Frames received between two reads cost one rebase, not one
 * each (#561), and the result is the same, since the rebase is a function of the steps since base.
 */
import type { Node as PMNode, Schema } from "@tiptap/pm/model";
import { Step, type StepMap } from "@tiptap/pm/transform";
import type { BatchAnswer, StepBatch } from "./authority.ts";
import { type Rebaseable, rebaseable, rebaseBatch, rebaseLocal } from "./rebase.ts";
import { type BatchLimits, batchLength } from "./split.ts";

/** Steps the room committed: a broadcast, or the answer to this client's batch. */
export interface Committed {
  /** The version the steps start at. */
  version: number;
  steps: readonly unknown[];
  clientId: string;
  batchId: string;
}

export interface ClientStats {
  /** Steps sent in batches. */
  sent: number;
  /** Sent steps the room committed. */
  committed: number;
  /** Sent steps the room refused (a suffix of their batch): `sent = committed + refused`. */
  refused: number;
  /** Local steps that stopped applying before they were sent (reported to the person). */
  dropped: number;
  /** Own batches the room committed differently from what this client showed (gate 7). */
  mismatches: number;
}

interface InFlight {
  batchId: string;
  /** The version the batch was made on, and its steps as sent. */
  base: number;
  sent: Step[];
  /** Maps of the steps others committed since `base`. */
  since: StepMap[];
  /** The batch as the room would commit it now (a prefix of `sent`, rebased). */
  view: Rebaseable[];
}

export interface CommitClientOptions {
  /**
   * Makes this client's batch ids unique across reloads: the room answers a batch id it has seen
   * with its remembered answer, so a client rebuilt after a resync must not reuse the old ids.
   * Random by default; the gates pass a fixed one to stay reproducible.
   */
  session?: string;
  /**
   * Editor fix-ups (a missing table cell, `appendTransaction`'s kind): steps to append after a
   * local edit, or none. Run on this client's own edits only, never on steps others committed,
   * so no fix is made once per client (§4, from EmDash).
   */
  normalize?: (doc: PMNode) => readonly Step[];
  /** How large one batch may be (default: the frame's 1,000 steps and 256 KiB). */
  batch?: BatchLimits;
}

/** Fix-up rounds after one local edit, as ProseMirror repeats `appendTransaction`. */
const NORMALIZE_ROUNDS = 5;

/** Six random bytes in hex (WebCrypto: Workers, browsers and Node). */
const randomSession = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");

export class CommitClient {
  readonly clientId: string;
  /** The document the room confirmed, at `version`. */
  confirmed: PMNode;
  version: number;
  readonly stats: ClientStats = { sent: 0, committed: 0, refused: 0, dropped: 0, mismatches: 0 };
  readonly #schema: Schema;
  #inflight: InFlight | undefined;
  /** Local steps after the batch in flight. */
  #pending: Rebaseable[] = [];
  /** The document with every unconfirmed step, as of the last settle. */
  #doc: PMNode;
  /** Steps others committed that `#doc` and the batch in flight do not reflect yet. */
  #incoming: Step[] = [];
  #batches = 0;
  readonly #session: string;
  readonly #options: CommitClientOptions;

  constructor(clientId: string, doc: PMNode, version: number, options: CommitClientOptions = {}) {
    this.clientId = clientId;
    this.#session = options.session ?? randomSession();
    this.#options = options;
    this.#doc = doc;
    this.confirmed = doc;
    this.version = version;
    this.#schema = doc.type.schema;
  }

  /** The batch in flight, if any. */
  get inflight(): string | undefined {
    return this.#inflight?.batchId;
  }

  /** The document with every unconfirmed step. */
  get doc(): PMNode {
    this.#settle();
    return this.#doc;
  }

  /** Steps not yet confirmed by the room. */
  get unconfirmed(): number {
    this.#settle();
    return (this.#inflight?.view.length ?? 0) + this.#pending.length;
  }

  /** A local edit: apply it, then the fix-ups it calls for, and keep them until committed. */
  apply(steps: readonly Step[]): void {
    this.#settle();
    this.#local(steps);
    const normalize = this.#options.normalize;
    for (let round = 0; normalize && round < NORMALIZE_ROUNDS; round++) {
      const fixes = normalize(this.#doc);
      if (fixes.length === 0) break;
      this.#local(fixes);
    }
  }

  #local(steps: readonly Step[]): void {
    for (const step of steps) {
      const result = step.apply(this.#doc);
      if (!result.doc) throw new Error(`a local step does not apply: ${result.failed}`);
      this.#pending.push(rebaseable(step, this.#doc));
      this.#doc = result.doc;
    }
  }

  /**
   * The next batch to send, or `undefined` (one in flight already, or nothing to send). A batch
   * takes at most 1,000 steps and 256 KiB of frame; the rest goes in the next one.
   */
  send(): StepBatch | undefined {
    if (this.#inflight) return undefined;
    this.#settle();
    if (this.#pending.length === 0) return undefined;
    const n = batchLength(
      this.#pending.map((r) => r.step),
      this.#options.batch,
    );
    const view = this.#pending.slice(0, n);
    this.#inflight = {
      batchId: `${this.clientId}:${this.#session}:${++this.#batches}`,
      base: this.version,
      sent: view.map((r) => r.step),
      since: [],
      view,
    };
    this.#pending = this.#pending.slice(n);
    this.stats.sent += this.#inflight.sent.length;
    return this.resend();
  }

  /**
   * The batch in flight again, exactly as first sent (after a reconnect): the room answers a batch
   * it knows the same way, and rebases one it never got from its base version.
   */
  resend(): StepBatch | undefined {
    const f = this.#inflight;
    if (!f) return undefined;
    return {
      version: f.base,
      steps: f.sent.map((s) => s.toJSON()),
      clientId: this.clientId,
      batchId: f.batchId,
    };
  }

  /**
   * Steps the room committed, in version order. Returns `false` when they don't follow this
   * client's version (a gap: it must catch up first).
   */
  receive(c: Committed): boolean {
    const f = this.#inflight;
    const own = f !== undefined && c.batchId === f.batchId;
    // A batch refused whole changes no document: it answers the batch in flight at any version.
    if (!(own && c.steps.length === 0)) {
      if (c.version < this.version) return true; // seen already (catch-up overlapping a broadcast)
      if (c.version > this.version) return false;
    }
    // The view of the batch in flight must reflect every step before the answer to it.
    if (own) this.#settle();
    const steps = c.steps.map((json) => Step.fromJSON(this.#schema, json));
    for (const step of steps) this.confirmed = step.apply(this.confirmed).doc as PMNode;
    this.version += steps.length;
    if (own) this.#own(f, steps);
    else this.#incoming.push(...steps);
    return true;
  }

  /** Fold the steps others committed since the last read into `#doc` and the batch in flight. */
  #settle(): void {
    if (this.#incoming.length === 0) return;
    const steps = this.#incoming;
    this.#incoming = [];
    this.#others(steps);
  }

  /** The room's answer to this client's batch. */
  answer(a: BatchAnswer): boolean {
    if (a.kind !== "accepted") return false;
    return this.receive(a);
  }

  /** The batch in flight, committed (`steps`, a prefix of it; the rest refused). */
  #own(f: InFlight, steps: readonly Step[]): void {
    // Gate 7: the room commits what this client shows, or a prefix of it (a check refused the rest).
    const same =
      steps.length <= f.view.length &&
      steps.every(
        (s, i) => JSON.stringify(s.toJSON()) === JSON.stringify(f.view[i]?.step.toJSON()),
      );
    if (!same) this.stats.mismatches++;
    const mirrors = new Map(steps.map((_, i) => [i, i] as [number, number]));
    const rebased = rebaseLocal({
      doc: this.#doc,
      unconfirmed: [...f.view, ...this.#pending],
      over: steps,
      mirrors,
      skip: f.view.length,
    });
    this.#doc = rebased.doc;
    this.#pending = rebased.kept.map(({ step, inverted }) => ({ step, inverted }));
    this.stats.committed += steps.length;
    this.stats.refused += f.sent.length - steps.length;
    this.stats.dropped += rebased.lost.length;
    this.#inflight = undefined;
  }

  /** Steps others committed: show the batch in flight as the room would commit it now. */
  #others(steps: readonly Step[]): void {
    const f = this.#inflight;
    const unconfirmed = [...(f?.view ?? []), ...this.#pending];
    let over = steps;
    let mirrors: Map<number, number> | undefined;
    if (f) {
      f.since.push(...steps.map((s) => s.getMap()));
      const now = rebaseBatch(this.confirmed, f.sent, f.since);
      const view = now.steps.map((step, i) => rebaseable(step, now.before[i] as PMNode));
      mirrors = new Map();
      for (let i = 0; i < Math.min(view.length, f.view.length); i++)
        mirrors.set(steps.length + i, i);
      over = [...steps, ...now.steps];
      f.view = view;
    }
    const rebased = rebaseLocal({
      doc: this.#doc,
      unconfirmed,
      over,
      ...(mirrors ? { mirrors } : {}),
      skip: unconfirmed.length - this.#pending.length,
    });
    this.#doc = rebased.doc;
    this.#pending = rebased.kept.map(({ step, inverted }) => ({ step, inverted }));
    this.stats.dropped += rebased.lost.length;
  }
}
