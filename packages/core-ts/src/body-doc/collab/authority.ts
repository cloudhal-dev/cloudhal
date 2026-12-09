/**
 * The room's authority over one body (RFC-0058 §4): it orders batches of steps, rebases a stale
 * batch itself (`rebaseBatch`, the client's algorithm), and answers every batch with what it
 * committed. Pure and Worker-safe, with no runtime of its own: the room (Durable Object or Node)
 * keeps it in memory and writes its op log and checkpoints (phase D3).
 *
 * - **Refusal is a suffix.** A step that no longer maps, fails the schema or profile check, grows
 *   the body past its limits (`checks.ts`), or that the caller's policy refuses, is refused with
 *   every later step of its batch; `accepted.refused` counts them and `code` says why.
 * - **Policy per op.** Before committing, the batch's steps are mapped to the top-level blocks they
 *   touch (`stepBlocks`) and the caller's `policy` is asked once, with the actor and the blocks.
 *   The rooms plug in `content:write`, its `:own` variant, `content:draft:own` and the write checks.
 * - **Fairness.** After three refusals in a row a client's next batch is served first
 *   (`receiveMany`, `fairness.ts`).
 * - **Idempotent** (§6a, §9): a batch the room answered gets the same answer again (bounded).
 * - **Checkpoints** go back to markdown with the codec's minimal-diff save, with each block's
 *   provenance from its last step's actor (`checkpoint.ts`).
 */
import type { Actor } from "@cloudhal/core-contracts";
import type { Node as PMNode, Schema } from "@tiptap/pm/model";
import { Step, type StepMap } from "@tiptap/pm/transform";
import { type StepBlocks, stepBlocks } from "../blocks.ts";
import { bodyCodec, type LoadedMarkdown, type MarkdownCodec } from "../codec.ts";
import { type BodyCheckpoint, serializeBody } from "./checkpoint.ts";
import { BodyChecks, type BodyLimits } from "./checks.ts";
import { RefusalStreaks } from "./fairness.ts";
import { ANSWERS_KEPT, MAX_BATCH_STEPS, STEPS_KEPT } from "./limits.ts";
import { type BlockProvenance, ProvenanceBook } from "./provenance.ts";
import { type RebasedBatch, rebaseBatch } from "./rebase.ts";

/** A batch as a client sends it (`steps {version, steps, clientId, batchId}`). */
export interface StepBatch {
  version: number;
  steps: readonly unknown[];
  clientId: string;
  batchId: string;
}

/** The room's answer: the batch as committed (`accepted`), or why nothing was (`resync`). */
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
      /**
       * Why they were, when they were: `unmappable`, `schema`, `profile`, `too_large`, or the code
       * the policy answered (`refused` when it gave none).
       */
      code?: string;
    }
  | { kind: "resync"; version: number; reason: "ahead" | "too_old" | "invalid" };

/** A committed step, kept for rebasing stale batches and for catch-up. */
export interface CommittedStep {
  step: Step;
  clientId: string;
  batchId: string;
  actor?: Actor;
  /** When it was committed (ISO 8601). */
  at: string;
}

/** One step of a batch as it would commit, with the top-level blocks it touches. */
export interface PolicyStep {
  step: Step;
  /** The document the step applies to. */
  before: PMNode;
  blocks: StepBlocks;
}

/** What the policy is asked about a batch, after the rebase and the checks. */
export interface PolicyInput {
  actor: Actor | undefined;
  batch: StepBatch;
  steps: readonly PolicyStep[];
  /** Every stored block id the batch touches, once. */
  ids: readonly string[];
  /** Whether it touches or makes blocks the room has not stored (no id yet). */
  fresh: boolean;
  /** The document after the batch. */
  doc: PMNode;
}

/** The policy's verdict: commit, or refuse the batch from step `from` on (default: all of it). */
export type PolicyAnswer = { ok: true } | { ok: false; code?: string; from?: number };

export type BodyPolicy = (input: PolicyInput) => PolicyAnswer;

/** Who a batch is from. */
export interface BatchFrom {
  actor?: Actor | undefined;
  /**
   * A write from outside the room (§5), already checked by the store's writer: no policy, no size
   * limit and no refusal streak. The schema and profile checks still run.
   */
  external?: boolean;
  /**
   * The blocks the batch replaces keep their provenance (the room naming its blocks after a
   * checkpoint, phase D3: an id is no change of content). Only with `external`.
   */
  carry?: boolean;
  /**
   * An agent's `edit_body` (phase D4): one write, so a step refused refuses the whole batch and
   * nothing commits (`accepted` with no steps, `refused` the batch's length and the `code`).
   */
  whole?: boolean;
}

export interface AuthorityOptions {
  /** Per-batch policy under the batch's actor (§4 "Write checks run per op"). */
  policy?: BodyPolicy;
  /** The markdown codec for the checks and checkpoints (default `bodyCodec()`). */
  codec?: MarkdownCodec;
  /** The body as loaded (`codec.load(markdown).base`), for minimal-diff checkpoints. */
  base?: LoadedMarkdown["base"];
  /** The stored provenance of the document's blocks, in order (the store's index). */
  provenance?: readonly (Partial<BlockProvenance> | undefined)[];
  limits?: BodyLimits;
  /** The time a step commits, ISO 8601 (default: the clock). */
  now?: () => string;
  /** Called with each committed step and the document before it (metrics, tests). */
  onCommit?: (step: Step, before: PMNode, committed: CommittedStep) => void;
  /** How many committed steps to keep for rebasing; older batches must resync. */
  keep?: number;
  /** How many answers to remember for retried batches. */
  answers?: number;
}

/** A batch read back from the room's op log (after a restart or a move). */
export interface LoggedBatch {
  steps: readonly unknown[];
  clientId: string;
  batchId: string;
  actor?: Actor;
  at?: string;
  refused?: number;
  code?: string;
  /** See `BatchFrom.carry`. */
  carry?: boolean;
}

/** Who committed steps, and how their blocks' provenance is kept (`#commit`). */
interface CommitFrom {
  actor: Actor | undefined;
  /** When, ISO 8601 (default: now). */
  at?: string | undefined;
  carry?: boolean | undefined;
}

const answerKey = (b: { clientId: string; batchId: string }) => `${b.clientId}\n${b.batchId}`;

export class BodyAuthority {
  doc: PMNode;
  version: number;
  readonly #schema: Schema;
  readonly #log: CommittedStep[] = [];
  /** `#log[0]` holds the step that took the document from `#logStart` to `#logStart + 1`. */
  #logStart: number;
  readonly #answers = new Map<string, BatchAnswer>();
  readonly #options: AuthorityOptions;
  readonly #codec: MarkdownCodec;
  readonly #checks: BodyChecks;
  readonly #provenance: ProvenanceBook;
  readonly #streaks = new RefusalStreaks();
  #base: LoadedMarkdown["base"];

  constructor(doc: PMNode, version = 0, options: AuthorityOptions = {}) {
    this.doc = doc;
    this.version = version;
    this.#logStart = version;
    this.#schema = doc.type.schema;
    this.#options = options;
    this.#codec = options.codec ?? bodyCodec();
    this.#checks = new BodyChecks(this.#codec, options.limits);
    this.#provenance = new ProvenanceBook(doc, options.provenance);
    this.#base = options.base ?? { split: { prefix: "", units: [] }, normalized: [] };
  }

  /** The codec the checks and checkpoints use. */
  get codec(): MarkdownCodec {
    return this.#codec;
  }

  /** A top-level block's markdown as the codec writes it (cached per block). */
  markdownOf(block: PMNode): string {
    return this.#checks.markdown(block);
  }

  /**
   * The body as the store holds it, as far as the room knows (its last checkpoint, or the body it
   * loaded), with what the codec writes for each of its blocks: an outside write's `before`.
   */
  stored(): { markdown: string; normalized: readonly string[] } {
    const { split, normalized } = this.#base;
    return { markdown: split.prefix + split.units.map((u) => u.text).join(""), normalized };
  }

  /**
   * The store now holds `markdown` (an outside write the room brought in, phase D3): the next
   * checkpoint compares against it, so its blocks keep these bytes.
   */
  storedAs(markdown: string): void {
    this.#base = this.#codec.load(markdown).base;
  }

  /** Refusals in a row of a client (§4's fairness). */
  streak(clientId: string): number {
    return this.#streaks.of(clientId);
  }

  /**
   * Batches waiting together (one room turn): clients on a refusal streak are served first,
   * the rest in the order given. Answers come in the order served.
   */
  receiveMany(
    waiting: readonly ({ batch: StepBatch } & BatchFrom)[],
  ): { batch: StepBatch; answer: BatchAnswer }[] {
    return this.#streaks
      .order(waiting)
      .map((w) => ({ batch: w.batch, answer: this.receive(w.batch, w) }));
  }

  /** Accept a batch: rebase it if stale, check it, commit the prefix that holds. */
  receive(batch: StepBatch, from: BatchFrom = {}): BatchAnswer {
    const seen = this.#answers.get(answerKey(batch));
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
    let result = rebaseBatch(
      this.doc,
      steps.slice(0, MAX_BATCH_STEPS),
      over,
      from.external ? this.#checks.acceptOutside : this.#checks.accept,
    );
    if (steps.length > MAX_BATCH_STEPS)
      result = {
        ...result,
        refused: result.refused + steps.length - MAX_BATCH_STEPS,
        code: result.code ?? "too_large",
      };
    if (!from.external) result = this.#police(batch, from.actor, result);
    if (from.whole && result.refused > 0)
      result = {
        doc: this.doc,
        steps: [],
        before: [],
        refused: steps.length,
        code: result.code ?? "refused",
      };
    const start = this.version;
    this.#commit(batch, { actor: from.actor, carry: from.external && from.carry }, result);
    if (!from.external) this.#streaks.note(batch.clientId, result.refused > 0);
    const answer: BatchAnswer = {
      kind: "accepted",
      version: start,
      clientId: batch.clientId,
      batchId: batch.batchId,
      steps: result.steps.map((s) => s.toJSON()),
      refused: result.refused,
      ...(result.refused ? { code: result.code ?? "refused" } : {}),
    };
    this.#remember(answer);
    return answer;
  }

  /** The policy's verdict on what would commit; a refusal cuts the batch from its step on. */
  #police(batch: StepBatch, actor: Actor | undefined, result: RebasedBatch): RebasedBatch {
    const policy = this.#options.policy;
    if (!policy || result.steps.length === 0) return result;
    const ids = new Set<string>();
    let fresh = false;
    const steps = result.steps.map((step, i): PolicyStep => {
      const before = result.before[i] as PMNode;
      const blocks = stepBlocks(before, step);
      for (const id of blocks.ids)
        if (id === null) fresh = true;
        else ids.add(id);
      if (blocks.insertAt !== undefined) fresh = true;
      return { step, before, blocks };
    });
    const verdict = policy({ actor, batch, steps, ids: [...ids], fresh, doc: result.doc });
    if (verdict.ok) return result;
    const k = Math.max(0, Math.min(Math.floor(verdict.from ?? 0), result.steps.length));
    if (k === result.steps.length) return result;
    return {
      doc: result.before[k] as PMNode,
      steps: result.steps.slice(0, k),
      before: result.before.slice(0, k),
      refused: result.refused + result.steps.length - k,
      code: verdict.code ?? "refused",
    };
  }

  #commit(batch: StepBatch, from: CommitFrom, result: RebasedBatch): void {
    const now = this.#options.now ?? (() => new Date().toISOString());
    const actor = from.actor;
    for (const [i, step] of result.steps.entries()) {
      const before = result.before[i] as PMNode;
      const after = (result.before[i + 1] ?? result.doc) as PMNode;
      const at = from.at ?? now();
      const changed = this.#checks.changed(step, before, after);
      if (from.carry) this.#provenance.carry(changed);
      else this.#provenance.record(changed, actor, at);
      const committed: CommittedStep = {
        step,
        clientId: batch.clientId,
        batchId: batch.batchId,
        ...(actor ? { actor } : {}),
        at,
      };
      this.#options.onCommit?.(step, before, committed);
      this.#log.push(committed);
    }
    this.doc = result.doc;
    this.version += result.steps.length;
    this.#trim();
  }

  /**
   * Re-commit batches read back from the room's op log (after a restart or a move to another
   * instance), so clients can catch up from versions before it and retries get their answers.
   * No checks: they passed them once.
   */
  restore(batches: readonly LoggedBatch[]): void {
    for (const b of batches) {
      const steps = b.steps.map((json) => Step.fromJSON(this.#schema, json));
      const before: PMNode[] = [];
      let doc = this.doc;
      for (const step of steps) {
        const next = step.apply(doc).doc;
        if (!next) throw new Error(`restore: a logged step does not apply at v${this.version}`);
        before.push(doc);
        doc = next;
      }
      const start = this.version;
      this.#commit(
        { ...b, version: start },
        { actor: b.actor, at: b.at, carry: b.carry },
        { doc, steps, before, refused: 0 },
      );
      this.#remember({
        kind: "accepted",
        version: start,
        clientId: b.clientId,
        batchId: b.batchId,
        steps: [...b.steps],
        refused: b.refused ?? 0,
        ...(b.refused ? { code: b.code ?? "refused" } : {}),
      });
    }
  }

  /** Committed steps since `version`, for a client catching up; `undefined` if too old. */
  since(version: number): CommittedStep[] | undefined {
    if (version < this.#logStart || version > this.version) return undefined;
    return this.#log.slice(version - this.#logStart);
  }

  /**
   * The body as markdown now, with each block's id and provenance (§4 "Checkpoints"). The next
   * checkpoint compares against this one, so blocks untouched since keep these bytes.
   */
  checkpoint(): BodyCheckpoint {
    const out = this.#serialize();
    this.#base = out.base;
    return {
      version: this.version,
      markdown: out.markdown,
      ...(out.blocks ? { blocks: out.blocks } : {}),
    };
  }

  /**
   * The body as a checkpoint now would write it, without making it the next one's base: what an
   * agent reads of a live body (phase D4, `get_body`).
   */
  preview(): Omit<BodyCheckpoint, "version"> & { texts: string[] } {
    const out = this.#serialize();
    return {
      markdown: out.markdown,
      ...(out.blocks ? { blocks: out.blocks } : {}),
      texts: out.texts,
    };
  }

  /**
   * Each top-level block's markdown as a checkpoint now would write it ("" for an empty block),
   * in document order: what agents' `ifHash` is checked against (§4 "Agents").
   */
  blockTexts(): string[] {
    return this.#serialize().texts;
  }

  #serialize() {
    return serializeBody({
      doc: this.doc,
      base: this.#base,
      codec: this.#codec,
      markdownOf: (block) => this.#checks.markdown(block),
      provenanceOf: (block) => this.#provenance.of(block),
    });
  }

  #trim(): void {
    const keep = this.#options.keep ?? STEPS_KEPT;
    const extra = this.#log.length - keep;
    if (extra > 0) {
      this.#log.splice(0, extra);
      this.#logStart += extra;
    }
  }

  #remember(answer: BatchAnswer & { kind: "accepted" }): void {
    this.#answers.set(answerKey(answer), answer);
    const max = this.#options.answers ?? ANSWERS_KEPT;
    if (this.#answers.size > max) {
      const oldest = this.#answers.keys().next().value as string;
      this.#answers.delete(oldest);
    }
  }
}
