/**
 * The room's per-step checks (RFC-0058 §4): after a step applies, the blocks it made must fit the
 * schema, keep RFC-0014 §1's profile and stay within the size limits; otherwise the step is refused
 * with the rest of its batch. Only the blocks the step replaced are looked at (`changed.ts`), and
 * each block's markdown is written once (cached by node), so a keystroke costs one block.
 *
 * - `schema`: the block passes ProseMirror's own `check()` (content and marks), its `blockId` is
 *   null or a store block id (RFC-0014 §3), its headings have a level the editor offers (1–6),
 *   and a doc attribute step names an attribute the body has (it has none).
 * - `profile`: what the codec writes for the block reads back as at most one block (RFC-0014's
 *   invariant 3: a block never merges with or splits its neighbours), and its links and images
 *   pass `allowedHref` (the renderer's rule).
 * - `too_large`: a step that grows the body past `BODY_MAX_CHARS` characters of markdown (as the
 *   codec writes each block) or `BODY_MAX_BLOCKS` blocks. A body already past a limit can shrink.
 */
import type { Mark, Node as PMNode } from "@tiptap/pm/model";
import type { Step } from "@tiptap/pm/transform";
import type { MarkdownCodec } from "../codec.ts";
import { splitMarkdown } from "../merge.ts";
import { allowedHref } from "../schema.ts";
import { type ChangedBlocks, changedBlocks } from "./changed.ts";
import { BODY_MAX_BLOCKS, BODY_MAX_CHARS } from "./limits.ts";

export type CheckCode = "schema" | "profile" | "too_large";

export interface BodyLimits {
  /** Markdown characters (default `BODY_MAX_CHARS`; a section body passes its own). */
  chars?: number;
  /** Top-level blocks (default `BODY_MAX_BLOCKS`). */
  blocks?: number;
}

/** The contract's block id (`BodyBlock.id`). */
const BLOCK_ID = /^blk_[0-9A-Za-z]{8,24}$/;

export class BodyChecks {
  readonly #codec: MarkdownCodec;
  readonly #chars: number;
  readonly #blocks: number;
  /** Each block's markdown as the codec writes it, trimmed. */
  readonly #markdown = new WeakMap<PMNode, string>();
  /** Each document's size: its blocks' markdown plus a blank line after each non-empty one. */
  readonly #sizes = new WeakMap<PMNode, number>();
  /** What a committed step replaced, kept for provenance. */
  readonly #changed = new WeakMap<Step, ChangedBlocks>();

  constructor(codec: MarkdownCodec, limits: BodyLimits = {}) {
    this.#codec = codec;
    this.#chars = limits.chars ?? BODY_MAX_CHARS;
    this.#blocks = limits.blocks ?? BODY_MAX_BLOCKS;
  }

  /** A top-level block's markdown, as a checkpoint writes a changed block. */
  markdown(block: PMNode): string {
    let md = this.#markdown.get(block);
    if (md === undefined) {
      md = this.#codec.block(block.toJSON()).trimEnd();
      this.#markdown.set(block, md);
    }
    return md;
  }

  /** The same, or `undefined` when the serializer cannot write the block. */
  #written(block: PMNode): string | undefined {
    try {
      return this.markdown(block);
    } catch {
      return undefined;
    }
  }

  /** The body's size in markdown characters (approximate: blank lines between blocks). */
  size(doc: PMNode): number {
    let size = this.#sizes.get(doc);
    if (size === undefined) {
      size = 0;
      doc.forEach((block) => {
        size = (size as number) + this.#weight(block);
      });
      this.#sizes.set(doc, size);
    }
    return size;
  }

  /** The blocks a step replaced (memoized for the step the room then commits). */
  changed(step: Step, before: PMNode, after: PMNode): ChangedBlocks {
    let changed = this.#changed.get(step);
    if (!changed) {
      changed = changedBlocks(before, after, step);
      this.#changed.set(step, changed);
    }
    return changed;
  }

  /** `rebaseBatch`'s `accept`: a refusal code, or `undefined`. */
  readonly accept = (step: Step, before: PMNode, after: PMNode): CheckCode | undefined =>
    this.#check(step, before, after, true);

  /**
   * The same for a write from outside the room (§5), which the store has already taken: no size
   * limit, since refusing it would only leave the room behind the store.
   */
  readonly acceptOutside = (step: Step, before: PMNode, after: PMNode): CheckCode | undefined =>
    this.#check(step, before, after, false);

  #check(step: Step, before: PMNode, after: PMNode, limit: boolean): CheckCode | undefined {
    const json = step.toJSON() as { stepType?: string; attr?: string };
    if (json.stepType === "docAttr")
      return json.attr !== undefined && json.attr in (after.type.spec.attrs ?? {})
        ? undefined
        : "schema";
    const changed = this.changed(step, before, after);
    for (const block of changed.added) {
      const problem = this.#block(block);
      if (problem) return problem;
    }
    const grows = after.childCount > before.childCount;
    if (limit && grows && after.childCount > this.#blocks) return "too_large";
    let size = this.size(before);
    const was = size;
    for (const block of changed.removed) size -= this.#weight(block);
    for (const block of changed.added) size += this.#weight(block);
    this.#sizes.set(after, size);
    return limit && size > this.#chars && size > was ? "too_large" : undefined;
  }

  #weight(block: PMNode): number {
    const md = this.#written(block) ?? "";
    return md === "" ? 0 : md.length + 2;
  }

  #block(block: PMNode): CheckCode | undefined {
    try {
      block.check();
    } catch {
      return "schema";
    }
    let problem: CheckCode | undefined = nodeProblem(block);
    block.descendants((node) => {
      problem ??= nodeProblem(node);
      return problem === undefined;
    });
    if (problem) return problem;
    // An empty block writes nothing (a checkpoint drops it); anything else is one block. Blocks
    // are made of whole lines, so a single line is never two (and a keystroke skips the lexer).
    const md = this.#written(block);
    if (md === undefined) return "profile";
    if (!md.includes("\n")) return undefined;
    return splitMarkdown(md).units.length > 1 ? "profile" : undefined;
  }
}

function nodeProblem(node: PMNode): CheckCode | undefined {
  const id = node.attrs.blockId;
  if (id !== undefined && id !== null && (typeof id !== "string" || !BLOCK_ID.test(id)))
    return "schema";
  if (node.type.name === "heading") {
    const level = node.attrs.level;
    if (!Number.isInteger(level) || level < 1 || level > 6) return "schema";
  }
  if (node.type.name === "image" && !hrefOk(node.attrs.src)) return "profile";
  return node.marks.some(badLink) ? "profile" : undefined;
}

const hrefOk = (href: unknown) => typeof href === "string" && allowedHref(href);
const badLink = (mark: Mark) => mark.type.name === "link" && !hrefOk(mark.attrs.href);
