/**
 * Revealing a top-level block (RFC-0058 phase E, Follow): which block a request names, and the
 * plugin that outlines it for a moment. No React and no DOM; `useRevealBlock.ts` scrolls and times.
 */
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { type TopBlock, topBlocks } from "./live-carets.ts";
import type { RevealRequest } from "./types.ts";

/** The class a revealed block shows (styled in `styles.css`, beside `.ch-live-refused`). */
export const REVEAL_CLASS = "ch-reveal";
/** How long the outline stays. */
export const REVEAL_MS = 3_000;

/**
 * The top-level block a request names: by stored `blockId`, else by `index` (when there is no id,
 * or the document does not hold it). `undefined` when neither names a block.
 */
export function revealTarget(
  doc: PMNode,
  request: Pick<RevealRequest, "blockId" | "index">,
): TopBlock | undefined {
  const blocks = topBlocks(doc);
  if (request.blockId !== undefined) {
    const byId = blocks.find((b) => b.id === request.blockId);
    if (byId) return byId;
  }
  const { index } = request;
  if (index === undefined || !Number.isInteger(index) || index < 0) return undefined;
  return blocks[index];
}

/** `{from, to}` outlines that block; `null` clears the outline. */
type RevealMeta = { from: number; to: number } | null;

export const revealKey = new PluginKey<DecorationSet>("cloudhalReveal");

/** Sets (or, with `null`, clears) the outline; kept out of the undo history. */
export const setReveal = (tr: Transaction, meta: RevealMeta): Transaction =>
  tr.setMeta(revealKey, meta).setMeta("addToHistory", false);

export function revealPlugin(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: revealKey,
    state: {
      init: () => DecorationSet.empty,
      apply(tr, set) {
        const meta = tr.getMeta(revealKey) as RevealMeta | undefined;
        if (meta === null) return DecorationSet.empty;
        if (meta) {
          const mark = Decoration.node(meta.from, meta.to, { class: REVEAL_CLASS });
          return DecorationSet.create(tr.doc, [mark]);
        }
        return set.map(tr.mapping, tr.doc);
      },
    },
    props: { decorations: (state) => revealKey.getState(state) },
  });
}
