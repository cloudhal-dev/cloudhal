/**
 * Large local edits on a live body (RFC-0058 §4, §10, phase D5). A `steps` frame holds at most
 * 256 KiB, and the commit client sends a step larger than that alone, which the room cannot take.
 * So an edit with such a step (a big paste, a long Markdown-mode change) is made again as steps
 * over whole top-level blocks: the changed run of blocks is replaced by the first chunk of the new
 * blocks, and the rest is inserted after it a chunk at a time, each chunk under `STEP_BYTES`. The
 * document after them is the edit's document, so nothing else changes. One block larger than a
 * frame on its own cannot be sent at all: `too_large`.
 */
import { MAX_BATCH_BYTES } from "@cloudhal/core-ts/body-doc";
import type { Fragment, Node as PMNode } from "@tiptap/pm/model";
import { type Step, Transform } from "@tiptap/pm/transform";

/** A step larger than this (as JSON) is split; chunks stay under it. Half a frame. */
export const STEP_BYTES = Math.floor(MAX_BATCH_BYTES / 2);
/** What a frame holds for steps once its envelope is counted. */
const FRAME_STEP_BYTES = MAX_BATCH_BYTES - 1_024;

const encoder = new TextEncoder();
const sizeOf = (json: unknown) => encoder.encode(JSON.stringify(json)).length;

/** How many top-level blocks `a` and `b` share at the start, and then at the end. */
function sharedEnds(a: Fragment, b: Fragment): { head: number; tail: number } {
  const most = Math.min(a.childCount, b.childCount);
  let head = 0;
  while (head < most && a.child(head).eq(b.child(head))) head++;
  let tail = 0;
  while (
    tail < most - head &&
    a.child(a.childCount - 1 - tail).eq(b.child(b.childCount - 1 - tail))
  )
    tail++;
  return { head, tail };
}

/** `after`'s blocks `[from, to)` in chunks of at most `STEP_BYTES` of JSON (at least one block). */
function chunks(after: PMNode, from: number, to: number): PMNode[][] {
  const out: PMNode[][] = [];
  let current: PMNode[] = [];
  let bytes = 0;
  for (let i = from; i < to; i++) {
    const node = after.child(i);
    const size = sizeOf(node.toJSON());
    if (current.length && bytes + size > STEP_BYTES) {
      out.push(current);
      current = [];
      bytes = 0;
    }
    current.push(node);
    bytes += size;
  }
  if (current.length) out.push(current);
  return out;
}

/**
 * The steps that make `tr`'s change in frame-sized pieces; `undefined` when every step fits
 * already, `too_large` when one block alone does not.
 */
export function splitOversized(tr: {
  steps: readonly Step[];
  before: PMNode;
  doc: PMNode;
}): Step[] | "too_large" | undefined {
  if (!tr.steps.some((s) => sizeOf(s.toJSON()) > STEP_BYTES)) return undefined;
  const before = tr.before;
  const after = tr.doc;
  const { head, tail } = sharedEnds(before.content, after.content);
  let from = 0;
  for (let i = 0; i < head; i++) from += before.child(i).nodeSize;
  let to = from;
  for (let i = head; i < before.childCount - tail; i++) to += before.child(i).nodeSize;
  const out = new Transform(before);
  let at = from;
  for (const [k, nodes] of chunks(after, head, after.childCount - tail).entries()) {
    if (k === 0) out.replaceWith(from, to, nodes);
    else out.insert(at, nodes);
    at += nodes.reduce((n, node) => n + node.nodeSize, 0);
  }
  if (after.childCount - tail === head) out.delete(from, to);
  if (!out.doc.eq(after)) return "too_large";
  return out.steps.some((s) => sizeOf(s.toJSON()) > FRAME_STEP_BYTES) ? "too_large" : out.steps;
}
