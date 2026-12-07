/**
 * Steps to blocks (RFC-0058 §4): top-level nodes carry the store's block id (`blockId`, RFC-0014
 * §3), and a step maps to the top-level blocks it touches. The room checks policy per block and
 * keeps each block's provenance (`by`/`via`/`at`) from the actor of its last step.
 */
import type { JSONContent } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { type Step, Transform } from "@tiptap/pm/transform";

/**
 * The loaded document with each top-level block's id: `ids[i]` is the store's id of the i-th
 * block (`splitMarkdown`'s units and the store's index are in the same order). Ids are set only
 * when the counts agree; otherwise every block is new to the room and gets its id at checkpoint.
 */
export function withBlockIds(doc: JSONContent, ids: readonly string[]): JSONContent {
  const content = doc.content ?? [];
  if (content.length !== ids.length) return doc;
  return {
    ...doc,
    content: content.map((node, i) => ({ ...node, attrs: { ...node.attrs, blockId: ids[i] } })),
  };
}

/** Each top-level block's id, `null` for a block the room has not stored yet. */
export function blockIdsOf(doc: PMNode): (string | null)[] {
  const out: (string | null)[] = [];
  doc.forEach((child) => {
    out.push(typeof child.attrs.blockId === "string" ? child.attrs.blockId : null);
  });
  return out;
}

/** The document range a step reads or writes, before it applies; `undefined` for doc attributes. */
export function stepRange(step: Step): { from: number; to: number } | undefined {
  const s = step as unknown as { from?: number; to?: number; pos?: number };
  if (typeof s.from === "number" && typeof s.to === "number") return { from: s.from, to: s.to };
  // AttrStep, AddNodeMarkStep, RemoveNodeMarkStep: the node at `pos`.
  if (typeof s.pos === "number") return { from: s.pos, to: s.pos + 1 };
  return undefined;
}

export interface StepBlocks {
  /** Indexes of the top-level blocks the step changes, in the document before it applies. */
  indexes: number[];
  /** Their ids (`null`: not stored yet). */
  ids: (string | null)[];
  /** Set when the step inserts between two blocks: the index the new content lands at. */
  insertAt?: number;
}

/**
 * The top-level blocks a step touches in `doc` (the document it applies to). A step inside one
 * block touches that block; a step across blocks touches all of them; a step at a boundary between
 * blocks inserts new ones (`insertAt`). Doc-attribute steps touch none.
 */
export function stepBlocks(doc: PMNode, step: Step): StepBlocks {
  const range = stepRange(step);
  const out: StepBlocks = { indexes: [], ids: [] };
  if (!range) return out;
  let pos = 0;
  for (let i = 0; i < doc.childCount; i++) {
    const child = doc.child(i);
    const start = pos;
    const end = pos + child.nodeSize;
    pos = end;
    const inside = range.from === range.to ? start < range.from && range.from < end : false;
    const overlaps = range.from < end && range.to > start;
    if (inside || (range.from !== range.to && overlaps)) {
      out.indexes.push(i);
      out.ids.push(typeof child.attrs.blockId === "string" ? child.attrs.blockId : null);
    } else if (range.from === range.to && range.from === start) out.insertAt = i;
  }
  if (range.from === range.to && range.from === doc.content.size) out.insertAt = doc.childCount;
  return out;
}

/**
 * Steps that turn top-level block `index` into `next` (an agent's whole-block edit, RFC-0058 §4),
 * replacing only the range that differs (`findDiffStart`/`findDiffEnd`). People typing elsewhere
 * in the same block keep their steps; a whole-node replace would delete the positions under them.
 * A block whose type or attributes change is replaced whole.
 */
export function replaceBlockSteps(doc: PMNode, index: number, next: PMNode): Step[] {
  const old = doc.child(index);
  let pos = 0;
  for (let i = 0; i < index; i++) pos += doc.child(i).nodeSize;
  const tr = new Transform(doc);
  if (!old.sameMarkup(next)) {
    tr.replaceWith(pos, pos + old.nodeSize, next);
    return tr.steps;
  }
  const start = old.content.findDiffStart(next.content);
  if (start === null) return [];
  const end = old.content.findDiffEnd(next.content);
  let endA = end?.a ?? old.content.size;
  let endB = end?.b ?? next.content.size;
  const overlap = start - Math.min(endA, endB);
  if (overlap > 0) {
    endA += overlap;
    endB += overlap;
  }
  tr.replace(pos + 1 + start, pos + 1 + endA, next.slice(start, endB));
  return tr.steps;
}
