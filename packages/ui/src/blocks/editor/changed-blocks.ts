/**
 * Changed blocks (RFC-0058 phase E5, "changed since your last visit"): the plugin that marks the
 * top-level blocks a host names, found as a reveal finds them (`reveal-block.ts`): by stored
 * `blockId`, else by `index` while the document holds `count` top-level blocks. The mark is a
 * decoration only (a class, `data-ch-changed` and the host's `aria-description`), so it never
 * enters the document, the undo history or a live body's steps. No React; `useBlockMarks.ts`'s
 * `useChangedBlocks` hands the plugin the host's set.
 *
 * Blocks found by id are found again after every change to the document (a live body's ids move
 * with their blocks); blocks found by place are found again while the document still holds
 * `count` blocks, else keep their decoration mapped through the changes.
 */
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { topBlocks } from "./live-carets.ts";
import type { ChangedBlocks } from "./types.ts";

/** The class a changed block shows (styled in `styles.css`, beside `.ch-reveal`). */
export const CHANGED_CLASS = "ch-changed";

interface ChangedState {
  marks: ChangedBlocks | null;
  /** The blocks found by place when the marks were set, mapped since. */
  byIndex: DecorationSet;
  decorations: DecorationSet;
}

const EMPTY: ChangedState = {
  marks: null,
  byIndex: DecorationSet.empty,
  decorations: DecorationSet.empty,
};

export const changedKey = new PluginKey<ChangedState>("cloudhalChanged");

/** Sets (or, with `null`, clears) the marks; kept out of the undo history. */
export const setChanged = (tr: Transaction, marks: ChangedBlocks | null): Transaction =>
  tr.setMeta(changedKey, marks).setMeta("addToHistory", false);

const markOf = (from: number, to: number, label: string) =>
  Decoration.node(from, to, {
    class: CHANGED_CLASS,
    "data-ch-changed": "",
    "aria-description": label,
  });

/** The blocks found by id now, and (at set time) the targets left for their place. */
function byId(doc: PMNode, marks: ChangedBlocks) {
  const blocks = topBlocks(doc);
  const ids = new Map<string, (typeof blocks)[number]>();
  for (const b of blocks) if (b.id !== null) ids.set(b.id, b);
  const found: Decoration[] = [];
  const left: number[] = [];
  for (const target of marks.blocks) {
    const block = target.blockId !== undefined ? ids.get(target.blockId) : undefined;
    if (block) found.push(markOf(block.from, block.to, marks.label));
    else if (target.index !== undefined) left.push(target.index);
  }
  return { blocks, found, left };
}

/**
 * The marks in `doc`. Places are judged against `count`: they are found again while the document
 * holds that many top-level blocks, else the earlier ones (`mapped`) are kept as mapped. Without
 * `count` places are found once and then mapped.
 */
function resolve(doc: PMNode, marks: ChangedBlocks, mapped?: DecorationSet): ChangedState {
  const { blocks, found, left } = byId(doc, marks);
  const fits = marks.count === undefined ? mapped === undefined : marks.count === blocks.length;
  const placed = fits
    ? left.flatMap((i) => {
        const block = Number.isInteger(i) && i >= 0 ? blocks[i] : undefined;
        return block ? [markOf(block.from, block.to, marks.label)] : [];
      })
    : (mapped?.find() ?? []);
  return {
    marks,
    byIndex: DecorationSet.create(doc, placed),
    decorations: DecorationSet.create(doc, [...found, ...placed]),
  };
}

export function changedBlocksPlugin(): Plugin<ChangedState> {
  return new Plugin<ChangedState>({
    key: changedKey,
    state: {
      init: () => EMPTY,
      apply(tr, value) {
        const meta = tr.getMeta(changedKey) as ChangedBlocks | null | undefined;
        if (meta === null) return EMPTY;
        if (meta) return resolve(tr.doc, meta);
        if (!tr.docChanged || !value.marks) return value;
        return resolve(tr.doc, value.marks, value.byIndex.map(tr.mapping, tr.doc));
      },
    },
    props: { decorations: (state) => changedKey.getState(state)?.decorations },
  });
}
