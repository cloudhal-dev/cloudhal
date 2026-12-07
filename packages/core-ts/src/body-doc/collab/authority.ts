/**
 * The room's authority over one body (RFC-0058 §4): it orders batches of steps, rebases a stale
 * batch itself (`rebaseBatch`, the client's algorithm), refuses a suffix that no longer maps or
 * fails a check, and answers every batch with what it committed. Pure and Worker-safe: the room
 * Durable Object keeps it in memory and writes its op log and checkpoints (phase D).
 *
 * Every endpoint is idempotent (§6a, "Every room endpoint is idempotent"): a batch the room has
 * already answered gets the same answer again, so a retried call never applies twice.
 */
import type { Node as PMNode, Schema } from "@tiptap/pm/model";
import { Step, type StepMap } from "@tiptap/pm/transform";
import { rebaseBatch } from "./rebase.ts";

/** A batch as a client sends it (`steps {version, steps, clientId, batchId}`). */
export interface StepBatch {
  version: number;
  steps: readonly unknown[];
  clientId: string;
  batchId: string;
}

/** The room's answer: the batch as committed (`accepted`), or why nothing was. */
export type BatchAnswer =
  | {
      kind: "accepted";
      /** The version the committed steps start at; `version + steps.length` after them. */
      version: number;
      clientId: string;
      batchId: string;
      /** The steps as committed (JSON), a prefix of the batch. */
      steps: unknown[];
      /** How many steps at the end of the batch were refused. */
      refused: number;
      /** Why they were refused, when they were. */
      code?: "unmappable" | "refused";
    }
  | { kind: "resync"; version: number; reason: "ahead" | "too_old" | "invalid" };

/** A committed step, kept for rebasing stale batches and for catch-up. */
export interface CommittedStep {
  step: Step;
  clientId: string;
  batchId: string;
}

export interface AuthorityOptions {
  /**
   * Per-step check (policy, profile, size) under the batch's actor: `false` refuses the step and
   * the rest of its batch. `doc` is the document the step applies to.
   */
  check?: (step: Step, doc: PMNode, clientId: string) => boolean;
  /** Called with each committed step and the document before it (provenance, metrics, tests). */
  onCommit?: (step: Step, before: PMNode, clientId: string) => void;
  /** How many committed steps to keep for rebasing; older batches must resync. */
  keep?: number;
  /** How many answers to remember for retried batches. */
  answers?: number;
}

export class BodyAuthority {
  doc: PMNode;
  version: number;
  readonly #schema: Schema;
  readonly #log: CommittedStep[] = [];
  /** `#log[0]` holds the step that took the document from `#logStart` to `#logStart + 1`. */
  #logStart: number;
  readonly #answers = new Map<string, BatchAnswer>();
  readonly #options: AuthorityOptions;

  constructor(doc: PMNode, version = 0, options: AuthorityOptions = {}) {
    this.doc = doc;
    this.version = version;
    this.#logStart = version;
    this.#schema = doc.type.schema;
    this.#options = options;
  }

  /** Accept a batch: rebase it if stale, check it, commit the prefix that holds. */
  receive(batch: StepBatch): BatchAnswer {
    const seen = this.#answers.get(batch.batchId);
    if (seen) return seen;
    if (batch.version > this.version)
      return { kind: "resync", version: this.version, reason: "ahead" };
    if (batch.version < this.#logStart)
      return { kind: "resync", version: this.version, reason: "too_old" };
    let steps: Step[];
    try {
      steps = batch.steps.map((json) => Step.fromJSON(this.#schema, json));
    } catch {
      return { kind: "resync", version: this.version, reason: "invalid" };
    }
    const over: StepMap[] = this.#log
      .slice(batch.version - this.#logStart)
      .map((c) => c.step.getMap());
    let refusedByCheck = false;
    const check = this.#options.check;
    const rebased = rebaseBatch(this.doc, steps, over, (step, doc) => {
      if (!check || check(step, doc, batch.clientId)) return true;
      refusedByCheck = true;
      return false;
    });
    const start = this.version;
    for (const [i, step] of rebased.steps.entries()) {
      this.#options.onCommit?.(step, rebased.before[i] as PMNode, batch.clientId);
      this.#log.push({ step, clientId: batch.clientId, batchId: batch.batchId });
    }
    this.doc = rebased.doc;
    this.version += rebased.steps.length;
    this.#trim();
    const answer: BatchAnswer = {
      kind: "accepted",
      version: start,
      clientId: batch.clientId,
      batchId: batch.batchId,
      steps: rebased.steps.map((s) => s.toJSON()),
      refused: rebased.refused,
      ...(rebased.refused ? { code: refusedByCheck ? "refused" : "unmappable" } : {}),
    };
    this.#remember(batch.batchId, answer);
    return answer;
  }

  /**
   * Re-commit batches read back from the room's op log (after a restart or a move to another
   * instance), so clients can catch up from versions before it. No checks: they passed them once.
   */
  restore(
    batches: readonly { steps: readonly unknown[]; clientId: string; batchId: string }[],
  ): void {
    for (const b of batches) {
      for (const json of b.steps) {
        const step = Step.fromJSON(this.#schema, json);
        const next = step.apply(this.doc).doc;
        if (!next) throw new Error(`restore: a logged step does not apply at v${this.version}`);
        this.#log.push({ step, clientId: b.clientId, batchId: b.batchId });
        this.doc = next;
        this.version++;
      }
      this.#remember(b.batchId, {
        kind: "accepted",
        version: this.version - b.steps.length,
        clientId: b.clientId,
        batchId: b.batchId,
        steps: [...b.steps],
        refused: 0,
      });
    }
    this.#trim();
  }

  /** Committed steps since `version`, for a client catching up; `undefined` if too old. */
  since(version: number): CommittedStep[] | undefined {
    if (version < this.#logStart || version > this.version) return undefined;
    return this.#log.slice(version - this.#logStart);
  }

  #trim(): void {
    const keep = this.#options.keep ?? 10_000;
    const extra = this.#log.length - keep;
    if (extra > 0) {
      this.#log.splice(0, extra);
      this.#logStart += extra;
    }
  }

  #remember(batchId: string, answer: BatchAnswer): void {
    this.#answers.set(batchId, answer);
    const max = this.#options.answers ?? 4096;
    if (this.#answers.size > max) {
      const oldest = this.#answers.keys().next().value as string;
      this.#answers.delete(oldest);
    }
  }
}
