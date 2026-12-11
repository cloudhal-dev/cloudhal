/**
 * RFC-0058 phase E5: the editor marks the blocks changed since the person's last visit. By stored
 * id, else by index while the document holds the host's count; a decoration only (nothing in the
 * document or the undo history); cleared and removed with the host's set.
 */
import { withBlockIds } from "@cloudhal/core-ts/body-doc";
import { cleanup, renderHook } from "@testing-library/react";
import { Editor, type JSONContent } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";
import { useChangedBlocks } from "../src/blocks/editor/useBlockMarks.ts";
import {
  CHANGED_CLASS,
  type ChangedBlocks,
  changedBlocksPlugin,
  changedKey,
  createMarkdownCodec,
  editorExtensions,
  setChanged,
} from "../src/editor.ts";

const codec = createMarkdownCodec(editorExtensions());
const IDS = ["blk_aaaaaaaa", "blk_bbbbbbbb", "blk_cccccccc"];
const MARKDOWN = "First block.\n\nSecond block.\n\nThird block.\n";
const LABEL = "Changed since your last visit";
const editors: Editor[] = [];

afterEach(() => {
  cleanup();
  for (const e of editors.splice(0)) e.destroy();
});

function open(ids: readonly string[] | null = IDS) {
  const loaded = codec.load(MARKDOWN).doc as JSONContent;
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: editorExtensions(),
    content: ids ? withBlockIds(loaded, [...ids]) : loaded,
  });
  editors.push(editor);
  return editor;
}

const marked = (editor: Editor) =>
  [...editor.view.dom.querySelectorAll(`.${CHANGED_CLASS}`)].map((el) => el.textContent);

function withPlugin(editor: Editor, marks: ChangedBlocks | null) {
  editor.registerPlugin(changedBlocksPlugin());
  editor.view.dispatch(setChanged(editor.state.tr, marks));
}

describe("changedBlocksPlugin", () => {
  it("marks blocks by stored id, with the host's words, and nothing for an unknown id", () => {
    const editor = open();
    withPlugin(editor, {
      blocks: [{ blockId: IDS[2] }, { blockId: IDS[0] }, { blockId: "blk_zzzzzzzz" }],
      label: LABEL,
    });
    expect(marked(editor)).toEqual(["First block.", "Third block."]);
    const el = editor.view.dom.querySelector(`.${CHANGED_CLASS}`);
    expect(el?.getAttribute("aria-description")).toBe(LABEL);
    expect(el?.hasAttribute("data-ch-changed")).toBe(true);
  });

  it("falls back to the index, only while the document holds the host's count", () => {
    const plain = open(null);
    withPlugin(plain, { blocks: [{ blockId: IDS[1], index: 1 }], count: 3, label: LABEL });
    expect(marked(plain)).toEqual(["Second block."]);
    // Another count: places do not hold, so nothing is marked by place.
    const other = open(null);
    withPlugin(other, { blocks: [{ index: 1 }, { index: 7 }], count: 4, label: LABEL });
    expect(marked(other)).toEqual([]);
    // An id the document holds wins over the index.
    const ided = open();
    withPlugin(ided, { blocks: [{ blockId: IDS[0], index: 2 }], count: 3, label: LABEL });
    expect(marked(ided)).toEqual(["First block."]);
  });

  it("stays out of the document and the undo history, and follows edits", () => {
    const editor = open();
    const before = editor.getJSON();
    withPlugin(editor, { blocks: [{ blockId: IDS[1] }], label: LABEL });
    expect(editor.getJSON()).toEqual(before);
    expect(editor.can().undo()).toBe(false);
    // Typing before the block moves the mark with it.
    editor.commands.insertContentAt(1, "Typed ");
    expect(marked(editor)).toEqual(["Second block."]);
    editor.commands.undo();
    expect(editor.getJSON()).toEqual(before);
    expect(marked(editor)).toEqual(["Second block."]);
  });

  it("keeps a block found by place mapped once the count no longer holds", () => {
    const editor = open(null);
    withPlugin(editor, { blocks: [{ index: 2 }], count: 3, label: LABEL });
    editor.commands.insertContentAt(0, {
      type: "paragraph",
      content: [{ type: "text", text: "New" }],
    });
    expect(marked(editor)).toEqual(["Third block."]);
  });

  it("clears every mark with null", () => {
    const editor = open();
    withPlugin(editor, { blocks: [{ blockId: IDS[0] }], label: LABEL });
    editor.view.dispatch(setChanged(editor.state.tr, null));
    expect(marked(editor)).toEqual([]);
    expect(changedKey.getState(editor.state)?.marks).toBeNull();
  });
});

describe("useChangedBlocks", () => {
  it("hands the host's set over, follows a new one and takes the marks away with it", () => {
    const editor = open();
    const hook = renderHook((marks: ChangedBlocks | undefined) => useChangedBlocks(editor, marks), {
      initialProps: undefined as ChangedBlocks | undefined,
    });
    expect(changedKey.getState(editor.state)).toBeUndefined();
    hook.rerender({ blocks: [{ blockId: IDS[0] }], label: LABEL });
    expect(marked(editor)).toEqual(["First block."]);
    // The same set as a new object changes nothing; a new set replaces it.
    hook.rerender({ blocks: [{ blockId: IDS[0] }], label: LABEL });
    hook.rerender({ blocks: [{ blockId: IDS[1] }, { blockId: IDS[2] }], label: LABEL });
    expect(marked(editor)).toEqual(["Second block.", "Third block."]);
    expect(editor.can().undo()).toBe(false);
    hook.rerender(undefined);
    expect(marked(editor)).toEqual([]);
    expect(changedKey.getState(editor.state)).toBeUndefined();
  });
});
