/**
 * Block provenance in a live body (RFC-0058 §4): who last changed each top-level block, kept from
 * the actor of its last step, with `via: "live"`. A block no step touched keeps what the store
 * said about it. Keyed by node: ProseMirror shares untouched blocks between documents, so a block
 * keeps its entry until a step replaces it.
 */
import type { Actor, BodyBlock } from "@cloudhal/core-contracts";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { ChangedBlocks } from "./changed.ts";

/** `BodyBlock`'s provenance fields. */
export type BlockProvenance = Pick<BodyBlock, "by" | "via" | "at">;

export class ProvenanceBook {
  readonly #of = new WeakMap<PMNode, BlockProvenance>();

  /** `initial[i]` is the stored provenance of `doc`'s i-th block (the store's index). */
  constructor(doc: PMNode, initial?: readonly (Partial<BlockProvenance> | undefined)[]) {
    if (!initial || initial.length !== doc.childCount) return;
    doc.forEach((block, _, i) => {
      const p = initial[i];
      const entry: BlockProvenance = {
        ...(p?.by ? { by: p.by } : {}),
        ...(p?.via ? { via: p.via } : {}),
        ...(p?.at ? { at: p.at } : {}),
      };
      if (Object.keys(entry).length) this.#of.set(block, entry);
    });
  }

  /** The blocks a committed step made are now the actor's. */
  record(changed: ChangedBlocks, by: Actor | undefined, at: string): void {
    const entry: BlockProvenance = { ...(by ? { by } : {}), via: "live", at };
    for (const block of changed.added) this.#of.set(block, entry);
  }

  /** The blocks a step replaced one for one keep what the replaced ones had (a renamed block). */
  carry(changed: ChangedBlocks): void {
    changed.added.forEach((block, i) => {
      const was = changed.removed[i];
      const entry = was ? this.#of.get(was) : undefined;
      if (entry) this.#of.set(block, entry);
    });
  }

  of(block: PMNode): BlockProvenance | undefined {
    return this.#of.get(block);
  }
}
