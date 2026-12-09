/**
 * Structural edits for the §11a gates (RFC-0058 phase D2): where concurrency meets structure.
 * People type and delete inside list items, quotes and table cells, delete across them, split
 * list items, lift and wrap blocks, join neighbours and empty a cell or an item. The fuzz that
 * decides how loose the schema stays there (`test/body-room-writes.test.ts`, `scripts/live-gates.ts`) runs these.
 */
import type { NodeType, Node as PMNode, ResolvedPos } from "@tiptap/pm/model";
import {
  canSplit,
  findWrapping,
  joinPoint,
  liftTarget,
  type Step,
  Transform,
} from "@tiptap/pm/transform";
import { personEdit, textPositions } from "./edits.ts";

/** A body with every structure that holds blocks: lists, a task list, a quote and a table. */
export function structuredBody(word: () => string): string {
  const w = () => `${word()}${word()}`;
  return [
    w(),
    "",
    `- ${w()}`,
    `- ${w()}`,
    `  - ${w()}`,
    "",
    `> ${w()}`,
    ">",
    `> ${w()}`,
    "",
    `| ${w()} | ${w()} |`,
    "| --- | --- |",
    `| ${w()} | ${w()} |`,
    "",
    `- [ ] ${w()}`,
    `- [x] ${w()}`,
    "",
    `1. ${w()}`,
    `2. ${w()}`,
    "",
    w(),
    "",
  ].join("\n");
}

const ITEMS = new Set(["listItem", "taskItem"]);

type Edit = (tr: Transform, $at: ResolvedPos, rand: () => number) => void;

/** The structural edits, each up to its share of the draw (the first half is `personEdit`). */
const EDITS: [number, Edit][] = [
  // Delete across blocks: items, cells, quotes.
  [
    0.62,
    (tr, $at, rand) => {
      const b = Math.min(tr.doc.content.size, $at.pos + 1 + Math.floor(rand() * 30));
      if (tr.doc.resolve(b).parent.isTextblock) tr.delete($at.pos, b);
    },
  ],
  // Enter in a list item: split it at the item's depth.
  [
    0.72,
    (tr, $at) => {
      let depth = 0;
      for (let d = $at.depth; d > 0 && !depth; d--)
        if (ITEMS.has($at.node(d).type.name)) depth = $at.depth - d + 1;
      if (depth && canSplit(tr.doc, $at.pos, depth)) tr.split($at.pos, depth);
    },
  ],
  [
    0.8,
    (tr, $at) => {
      const range = $at.blockRange();
      const target = range && liftTarget(range);
      if (range && typeof target === "number") tr.lift(range, target);
    },
  ],
  [
    0.87,
    (tr, $at, rand) => {
      const nodes = tr.doc.type.schema.nodes;
      const type = (rand() < 0.5 ? nodes.blockquote : nodes.bulletList) as NodeType;
      const range = $at.blockRange();
      const wrapping = range && findWrapping(range, type);
      if (range && wrapping) tr.wrap(range, wrapping);
    },
  ],
  [
    0.94,
    (tr, $at) => {
      const point = joinPoint(tr.doc, $at.pos, -1);
      if (typeof point === "number") tr.join(point);
    },
  ],
  // Empty an item, a cell or a quote: remove the paragraph the caret is in.
  [
    1,
    (tr, $at) => {
      if ($at.depth >= 2) tr.delete($at.before($at.depth), $at.after($at.depth));
    },
  ],
];

/** A person's edit with structure: half plain (`personEdit`), half structural. */
export function structureEdit(doc: PMNode, rand: () => number, word: () => string): Step[] {
  const r = rand();
  if (r < 0.5) return personEdit(doc, rand, word);
  const positions = textPositions(doc);
  if (positions.length === 0) return [];
  const $at = doc.resolve(positions[Math.floor(rand() * positions.length)] as number);
  const tr = new Transform(doc);
  const edit = EDITS.find(([upTo]) => r < upTo)?.[1];
  try {
    edit?.(tr, $at, rand);
  } catch {
    return [];
  }
  return tr.steps;
}
