/**
 * Which top-level blocks a step replaced (RFC-0058 §4): the room checks, measures and attributes
 * only those. ProseMirror shares untouched nodes between documents, so a block outside the step's
 * range is the same object before and after it. Finding the range costs what applying the step
 * already cost (a scan of the top-level blocks, as `Fragment.findIndex` does).
 */
import type { Node as PMNode } from "@tiptap/pm/model";
import type { Step } from "@tiptap/pm/transform";
import { stepRange } from "../blocks.ts";

export interface ChangedBlocks {
  /** Index of the first replaced block, in both documents. */
  at: number;
  /** Blocks of the document before the step that are gone from it after. */
  removed: PMNode[];
  /** Blocks of the document after the step that are new. */
  added: PMNode[];
}

const NONE: ChangedBlocks = { at: 0, removed: [], added: [] };

export function changedBlocks(before: PMNode, after: PMNode, step: Step): ChangedBlocks {
  const range = stepRange(step);
  if (!range || before === after) return NONE;
  const size = before.content.size;
  const from = Math.max(0, Math.min(range.from, size));
  const to = Math.max(from, Math.min(range.to, size));
  // Blocks ending at or before `from` are untouched, and so are blocks starting at or after `to`.
  const at = blockAt(before, from).index;
  const end = blockAt(before, to);
  const tail = before.childCount - end.index - (end.start === to ? 0 : 1);
  const removed: PMNode[] = [];
  const added: PMNode[] = [];
  for (let i = at; i < before.childCount - tail; i++) removed.push(before.child(i));
  for (let i = at; i < after.childCount - tail; i++) added.push(after.child(i));
  const kept = new Set(removed);
  const fresh = added.filter((node) => !kept.has(node));
  const still = new Set(added);
  return { at, removed: removed.filter((node) => !still.has(node)), added: fresh };
}

/**
 * The top-level block at `pos`: the one containing it, or at a boundary the one starting there
 * (`childCount` at the end), with where it starts.
 */
function blockAt(doc: PMNode, pos: number): { index: number; start: number } {
  let start = 0;
  for (let i = 0; i < doc.childCount; i++) {
    const end = start + doc.child(i).nodeSize;
    if (pos < end) return { index: i, start };
    start = end;
  }
  return { index: doc.childCount, start };
}
