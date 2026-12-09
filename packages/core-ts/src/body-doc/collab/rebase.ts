/**
 * Step rebasing for live bodies (RFC-0058 §4): one algorithm for the room and the client, so
 * the batch the room commits is the one the client's own rebase produces (§11a gate 7).
 *
 * It is ProseMirror's `rebaseSteps` (prosemirror-collab, MIT) with two changes:
 * - it builds the `Mapping` itself, from step maps, so the room needs no copy of the document as
 *   the client saw it: a step's inverse map is `getMap().invert()`;
 * - a step that no longer maps refuses the rest of its batch (a suffix), because each step of a
 *   batch depends on the ones before it. Stock `rebaseSteps` drops it and goes on. So does a step
 *   the room's `accept` refuses (schema, profile, size: `checks.ts`).
 */
import type { Node as PMNode } from "@tiptap/pm/model";
import { Mapping, type Step, type StepMap } from "@tiptap/pm/transform";

/** A step with its inverse on the document it was made on. */
export interface Rebaseable {
  step: Step;
  inverted: Step;
}

export function rebaseable(step: Step, before: PMNode): Rebaseable {
  return { step, inverted: step.invert(before) };
}

export interface RebasedBatch {
  /** The document after the committed steps. */
  doc: PMNode;
  /** The batch's steps as they apply to the room's document: a prefix of the batch, mapped. */
  steps: Step[];
  /** The document before each committed step. */
  before: PMNode[];
  /** How many steps at the end of the batch were refused (0: none). */
  refused: number;
  /** Why the first refused step was refused: `unmappable`, or the code `accept` answered. */
  code?: string;
}

/**
 * The room's per-step check, after the step applies: a refusal code, or `undefined` to accept.
 * `before` and `after` are the documents around the step; `index` is its place in the batch.
 */
export type AcceptStep = (
  step: Step,
  before: PMNode,
  after: PMNode,
  index: number,
) => string | undefined;

/**
 * The room's rebase. `doc` is the room's document now; `batch` was made on an older version;
 * `over` are the maps of every step committed since that version, in order.
 */
export function rebaseBatch(
  doc: PMNode,
  batch: readonly Step[],
  over: readonly StepMap[],
  accept?: AcceptStep,
): RebasedBatch {
  const mapping = new Mapping();
  for (let i = batch.length - 1; i >= 0; i--)
    mapping.appendMap((batch[i] as Step).getMap().invert());
  for (const map of over) mapping.appendMap(map);
  let current = doc;
  const steps: Step[] = [];
  const before: PMNode[] = [];
  for (let i = 0; i < batch.length; i++) {
    const mapped = over.length ? (batch[i] as Step).map(mapping.slice(batch.length - i)) : batch[i];
    const next = mapped?.apply(current).doc;
    const code = !mapped || !next ? "unmappable" : accept?.(mapped, current, next, i);
    if (code !== undefined || !mapped || !next)
      return { doc: current, steps, before, refused: batch.length - i, code: code ?? "unmappable" };
    mapping.appendMap(mapped.getMap(), batch.length - 1 - i);
    steps.push(mapped);
    before.push(current);
    current = next;
  }
  return { doc: current, steps, before, refused: 0 };
}

export interface LocalRebase {
  /** The client's document after the rebase. */
  doc: PMNode;
  /** The surviving local steps, mapped, each with the index it had in `unconfirmed`. */
  kept: (Rebaseable & { from: number })[];
  /** Indexes in `unconfirmed` of the local steps that no longer apply. */
  lost: number[];
}

/**
 * The client's rebase of its local steps. `doc` is the client's document: its confirmed document
 * plus `unconfirmed`. `over` are the steps that now follow the confirmed document: what the room
 * committed, then the batch in flight as the room would commit it now. `mirrors` pairs an index
 * in `over` with the unconfirmed step it stands for (the batch in flight, as the client saw it
 * before), so positions inside it map without loss. The first `skip` unconfirmed steps (that batch)
 * are not applied again; the rest are mapped and dropped one by one when they no longer apply, as
 * in stock `rebaseSteps`.
 */
export function rebaseLocal(input: {
  doc: PMNode;
  unconfirmed: readonly Rebaseable[];
  over: readonly Step[];
  mirrors?: ReadonlyMap<number, number>;
  skip?: number;
}): LocalRebase {
  const { unconfirmed, over } = input;
  const n = unconfirmed.length;
  const mapping = new Mapping();
  let current = input.doc;
  for (let i = n - 1; i >= 0; i--) {
    const inverted = (unconfirmed[i] as Rebaseable).inverted;
    current = mustApply(inverted, current);
    mapping.appendMap(inverted.getMap());
  }
  for (const [j, step] of over.entries()) {
    current = mustApply(step, current);
    const mirror = input.mirrors?.get(j);
    mapping.appendMap(step.getMap(), mirror === undefined ? undefined : n - 1 - mirror);
  }
  const kept: LocalRebase["kept"] = [];
  const lost: number[] = [];
  for (let i = input.skip ?? 0; i < n; i++) {
    const step = (unconfirmed[i] as Rebaseable).step;
    const mapped = step.map(mapping.slice(n - i));
    const result = mapped?.apply(current);
    if (!mapped || !result?.doc) {
      lost.push(i);
      continue;
    }
    mapping.appendMap(mapped.getMap(), n - 1 - i);
    kept.push({ step: mapped, inverted: mapped.invert(current), from: i });
    current = result.doc;
  }
  return { doc: current, kept, lost };
}

function mustApply(step: Step, doc: PMNode): PMNode {
  const result = step.apply(doc);
  if (!result.doc) throw new Error(`rebase: a step no longer applies (${result.failed})`);
  return result.doc;
}
