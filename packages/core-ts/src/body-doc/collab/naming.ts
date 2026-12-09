/**
 * Naming a live body's blocks after a checkpoint (RFC-0058 §4, phase D3). A block people made in
 * the room has no id (`blockId: null`) until the store indexes it; a split block may carry its
 * twin's. Once a checkpoint is stored, the room gives each block the id the store's index has for
 * it, as attribute steps everyone applies, so agents' `ifHash`, claims and carets name the same
 * block on every replica and the next checkpoint keeps the ids.
 *
 * The store's index lists the body's non-empty blocks in order (a checkpoint writes no empty
 * block). When the counts differ (the store indexed a body whose blocks did not line up), nothing
 * is named. An empty block that carries an id a named block has loses it.
 */
import type { Node as PMNode } from "@tiptap/pm/model";
import { AttrStep, type Step } from "@tiptap/pm/transform";

/** Attribute steps giving `doc`'s blocks the stored `ids` (none when they do not line up). */
export function nameSteps(
  doc: PMNode,
  ids: readonly string[],
  written: (block: PMNode) => string,
): Step[] {
  const blocks: { pos: number; node: PMNode; empty: boolean }[] = [];
  let pos = 0;
  doc.forEach((node) => {
    blocks.push({ pos, node, empty: written(node) === "" });
    pos += node.nodeSize;
  });
  const named = blocks.filter((b) => !b.empty);
  if (named.length !== ids.length) return [];
  const steps: Step[] = [];
  const taken = new Set(ids);
  let k = 0;
  for (const b of blocks) {
    const id = b.node.attrs.blockId as unknown;
    if (b.empty) {
      if (typeof id === "string" && taken.has(id)) steps.push(new AttrStep(b.pos, "blockId", null));
      continue;
    }
    const want = ids[k++] as string;
    if (id !== want) steps.push(new AttrStep(b.pos, "blockId", want));
  }
  return steps;
}
