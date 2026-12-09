/**
 * A live body back to markdown (RFC-0058 §4 "Checkpoints"): the codec's minimal-diff save, so the
 * blocks no one touched keep their stored bytes, and for each block of the result its id and its
 * provenance (`by`/`via: "live"`/`at` from the actor of its last step). The per-step profile check
 * keeps every non-empty block one block of markdown, so the result's blocks are the document's
 * non-empty blocks in order; when they are not (a body loaded with blocks the checks never saw),
 * `blocks` is absent and the store indexes the body itself.
 */
import type { Actor, BodyBlock } from "@cloudhal/core-contracts";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { LoadedMarkdown, MarkdownCodec } from "../codec.ts";
import { mergeBlocks, splitMarkdown } from "../merge.ts";
import type { BlockProvenance } from "./provenance.ts";

/** One block of a checkpoint, in the order of its markdown. */
export interface CheckpointBlock {
  /** The store's block id; `null` for a block the room has not stored yet (or a second copy). */
  id: string | null;
  /** The block's markdown as written (its hash is the store's `BodyBlock.hash`). */
  markdown: string;
  by?: Actor;
  via?: BodyBlock["via"];
  at?: string;
}

export interface BodyCheckpoint {
  /** The body version the markdown holds (`LiveBodyVersion`). */
  version: number;
  markdown: string;
  /** The markdown's blocks with ids and provenance, or absent when they do not line up. */
  blocks?: CheckpointBlock[];
}

export interface SerializedBody {
  markdown: string;
  blocks?: CheckpointBlock[];
  /** What the next save compares against: this markdown, split, and each block as written now. */
  base: LoadedMarkdown["base"];
  /** For each top-level block of the document, its markdown in `markdown` ("" when empty). */
  texts: string[];
}

export function serializeBody(input: {
  doc: PMNode;
  base: LoadedMarkdown["base"];
  codec: MarkdownCodec;
  /** A block's markdown as the codec writes it (cached by the caller). */
  markdownOf: (block: PMNode) => string;
  provenanceOf: (block: PMNode) => BlockProvenance | undefined;
}): SerializedBody {
  const { doc, markdownOf } = input;
  const nodes: PMNode[] = [];
  const written: string[] = [];
  const all: string[] = [];
  doc.forEach((block) => {
    const md = markdownOf(block);
    all.push(md);
    if (md === "") return;
    nodes.push(block);
    written.push(md);
  });
  const markdown = mergeBlocks(input.base.split, input.base.normalized, written);
  const split = splitMarkdown(markdown);
  if (split.units.length !== nodes.length)
    return { markdown, base: input.codec.load(markdown).base, texts: all };
  const seen = new Set<string>();
  const blocks = nodes.map((node, i): CheckpointBlock => {
    const raw = node.attrs.blockId;
    const id = typeof raw === "string" && !seen.has(raw) ? raw : null;
    if (id) seen.add(id);
    return {
      id,
      markdown: (split.units[i]?.raw ?? "").trimEnd(),
      ...input.provenanceOf(node),
    };
  });
  let k = 0;
  const texts = all.map((md) => (md === "" ? "" : (blocks[k++] as CheckpointBlock).markdown));
  return { markdown, blocks, base: { split, normalized: written }, texts };
}
