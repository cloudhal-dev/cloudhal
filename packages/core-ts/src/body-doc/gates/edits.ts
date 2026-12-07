/**
 * The random edits and word accounting of the §11a gates (RFC-0058, phase 0): people type,
 * delete, split and join; agents rewrite whole paragraphs. Words are single CJK characters, unique
 * within a run, so a lost or duplicated word shows (gate 3).
 */
import type { NodeType, Node as PMNode } from "@tiptap/pm/model";
import { type Step, Transform } from "@tiptap/pm/transform";
import { replaceBlockSteps } from "../blocks.ts";

/** mulberry32: small, seeded, good enough for test schedules. */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A fresh CJK word (one character), unique within a run. */
export function wordMaker(): () => string {
  let next = 0x4e00;
  return () => String.fromCodePoint(next++);
}

export const isWord = (ch: string) => {
  const cp = ch.codePointAt(0) ?? 0;
  return cp >= 0x4e00 && cp <= 0x9fff;
};

export function countWords(text: string, into: Map<string, number>, sign: 1 | -1): void {
  for (const ch of text) if (isWord(ch)) into.set(ch, (into.get(ch) ?? 0) + sign);
}

/** Positions inside textblocks (where a person can type). */
export function textPositions(doc: PMNode): number[] {
  const out: number[] = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock) {
      for (let p = pos + 1; p <= pos + 1 + node.content.size; p++) out.push(p);
      return false;
    }
    return true;
  });
  return out;
}

/** A person's random edit: type, delete a few characters, split or join paragraphs. */
/** The schema's paragraph type (the body schema always has one). */
function paragraph(doc: PMNode): NodeType {
  const type = doc.type.schema.nodes.paragraph;
  if (!type) throw new Error("the body schema has no paragraph");
  return type;
}

export function personEdit(doc: PMNode, rand: () => number, word: () => string): Step[] {
  const tr = new Transform(doc);
  const positions = textPositions(doc);
  if (positions.length === 0) return [];
  const pick = () => positions[Math.floor(rand() * positions.length)] as number;
  const r = rand();
  const text = () => doc.type.schema.text(word());
  if (r < 0.6) {
    tr.insert(pick(), text());
    if (rand() < 0.3) tr.insert(tr.mapping.map(pick()), text());
  } else if (r < 0.8) {
    const from = pick();
    const $from = tr.doc.resolve(from);
    const to = Math.min(from + 1 + Math.floor(rand() * 3), $from.end());
    if (to > from) tr.delete(from, to);
  } else if (r < 0.9) {
    const at = pick();
    // A new block has no id until the room stores it (Tiptap's `keepOnSplit: false`).
    if (tr.doc.resolve(at).depth === 1)
      tr.split(at, 1, [{ type: paragraph(doc), attrs: { blockId: null } }]);
  } else {
    const at = pick();
    const $at = tr.doc.resolve(at);
    if ($at.depth === 1 && $at.index(0) > 0) {
      const joinAt = $at.before(1);
      try {
        tr.join(joinAt);
      } catch {
        // not joinable here
      }
    }
  }
  return tr.steps;
}

/** An agent's edit: a new version of one top-level paragraph (its text plus a word, same id). */
export function agentEdit(
  doc: PMNode,
  rand: () => number,
  word: () => string,
  mode: "minimal" | "whole",
): Step[] {
  if (doc.childCount === 0) return [];
  const index = Math.floor(rand() * doc.childCount);
  const block = doc.child(index);
  if (block.type.name !== "paragraph") return [];
  let start = 0;
  for (let i = 0; i < index; i++) start += doc.child(i).nodeSize;
  const schema = doc.type.schema;
  const text = `${block.textContent}${word()}`;
  const next = paragraph(doc).create(block.attrs, schema.text(text));
  if (mode === "minimal") return replaceBlockSteps(doc, index, next);
  const tr = new Transform(doc);
  tr.replaceWith(start, start + block.nodeSize, next);
  return tr.steps;
}

export function startingBody(blocks: number, word: () => string): string {
  const out: string[] = [];
  for (let i = 0; i < blocks; i++) out.push(`${word()}${word()}${word()}`);
  return `${out.join("\n\n")}\n`;
}

/** The words a committed step removes and adds (a `ReplaceAroundStep` keeps its gap). */
export function stepWords(step: Step, before: PMNode, into: Map<string, number>): void {
  const s = step as unknown as {
    from?: number;
    to?: number;
    gapFrom?: number;
    gapTo?: number;
    slice?: { content: PMNode["content"] };
  };
  if (typeof s.from !== "number" || typeof s.to !== "number") return;
  const text = (from: number, to: number) =>
    to > from ? before.textBetween(from, to, "\n", "\n") : "";
  if (typeof s.gapFrom === "number" && typeof s.gapTo === "number") {
    countWords(text(s.from, s.gapFrom), into, -1);
    countWords(text(s.gapTo, s.to), into, -1);
  } else countWords(text(s.from, s.to), into, -1);
  if (s.slice)
    countWords(s.slice.content.textBetween(0, s.slice.content.size, "\n", "\n"), into, 1);
}

/** Whether a step starts inside the first block, while that block is still `id`. */
export function inFirstBlock(step: Step, doc: PMNode, id: string | undefined): boolean {
  const from = (step as unknown as { from?: number }).from;
  if (typeof from !== "number" || doc.childCount === 0) return false;
  const first = doc.child(0);
  return first.attrs.blockId === id && from < first.nodeSize;
}
