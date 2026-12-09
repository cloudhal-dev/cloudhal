/**
 * A room's authority from the stored body (RFC-0058 §4 "Loading"): the markdown parsed with the
 * codec, each top-level block given its stored id and provenance from the store's index (when the
 * counts agree), and the parse kept as the base of minimal-diff checkpoints.
 *
 * A room woken from its storage (phase D3) may start from the document it kept at its last
 * checkpoint (`doc`) instead: the markdown loses what a checkpoint never writes (empty blocks), and
 * the batches it logged since were made on the document, not on its parse. The stored index's
 * provenance then goes to the document's non-empty blocks, in order.
 */
import type { BodyBlock } from "@cloudhal/core-contracts";
import { Node as PMNode } from "@tiptap/pm/model";
import { withBlockIds } from "../blocks.ts";
import { bodyCodec, type MarkdownCodec } from "../codec.ts";
import { bodySchema } from "../schema.ts";
import { type AuthorityOptions, BodyAuthority } from "./authority.ts";

export interface LoadBody extends Omit<AuthorityOptions, "base" | "provenance"> {
  markdown: string;
  /** The store's block index of `markdown` (`Body.blocks`), when it has one. */
  blocks?: readonly BodyBlock[] | undefined;
  /** The body version to count from (default 0: a room with no op log starts a new count). */
  version?: number;
  /** The document `markdown` was checkpointed from (`Node.toJSON()`), when the room kept it. */
  doc?: unknown;
}

export function loadBodyAuthority(input: LoadBody): BodyAuthority {
  const { markdown, blocks, version, doc: kept, ...options } = input;
  const codec = options.codec ?? bodyCodec();
  const loaded = codec.load(markdown);
  if (kept !== undefined) {
    const doc = PMNode.fromJSON(bodySchema(), kept);
    const provenance = blocks ? nonEmptyProvenance(doc, blocks, codec) : undefined;
    return new BodyAuthority(doc, version ?? 0, {
      ...options,
      codec,
      base: loaded.base,
      ...(provenance ? { provenance } : {}),
    });
  }
  const fits = blocks !== undefined && blocks.length === (loaded.doc.content ?? []).length;
  const json = fits
    ? withBlockIds(
        loaded.doc,
        blocks.map((b) => b.id),
      )
    : loaded.doc;
  return new BodyAuthority(PMNode.fromJSON(bodySchema(), json), version ?? 0, {
    ...options,
    codec,
    base: loaded.base,
    ...(fits ? { provenance: blocks } : {}),
  });
}

/** The index's entries on `doc`'s non-empty blocks, in order; nothing when the counts differ. */
function nonEmptyProvenance(
  doc: PMNode,
  blocks: readonly BodyBlock[],
  codec: MarkdownCodec,
): (BodyBlock | undefined)[] | undefined {
  const out: (BodyBlock | undefined)[] = [];
  let k = 0;
  doc.forEach((node) => {
    out.push(codec.block(node.toJSON()).trimEnd() === "" ? undefined : blocks[k++]);
  });
  return k === blocks.length ? out : undefined;
}
