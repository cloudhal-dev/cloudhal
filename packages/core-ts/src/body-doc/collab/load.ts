/**
 * A room's authority from the stored body (RFC-0058 §4 "Loading"): the markdown parsed with the
 * codec, each top-level block given its stored id and provenance from the store's index (when the
 * counts agree), and the parse kept as the base of minimal-diff checkpoints.
 */
import type { BodyBlock } from "@cloudhal/core-contracts";
import { Node as PMNode } from "@tiptap/pm/model";
import { withBlockIds } from "../blocks.ts";
import { bodyCodec } from "../codec.ts";
import { bodySchema } from "../schema.ts";
import { type AuthorityOptions, BodyAuthority } from "./authority.ts";

export interface LoadBody extends Omit<AuthorityOptions, "base" | "provenance"> {
  markdown: string;
  /** The store's block index of `markdown` (`Body.blocks`), when it has one. */
  blocks?: readonly BodyBlock[] | undefined;
  /** The body version to count from (default 0: a room with no op log starts a new count). */
  version?: number;
}

export function loadBodyAuthority(input: LoadBody): BodyAuthority {
  const { markdown, blocks, version, ...options } = input;
  const codec = options.codec ?? bodyCodec();
  const loaded = codec.load(markdown);
  const fits = blocks !== undefined && blocks.length === (loaded.doc.content ?? []).length;
  const json = fits
    ? withBlockIds(
        loaded.doc,
        blocks.map((b) => b.id),
      )
    : loaded.doc;
  const doc = PMNode.fromJSON(bodySchema(), json);
  return new BodyAuthority(doc, version ?? 0, {
    ...options,
    codec,
    base: loaded.base,
    ...(fits ? { provenance: blocks } : {}),
  });
}
