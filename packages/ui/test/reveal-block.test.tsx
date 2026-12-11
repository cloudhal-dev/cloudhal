/**
 * RFC-0058 phase E (Follow): the editor reveals a top-level block. The pure finder (by stored id,
 * else by index), and the hook: scroll to the centre (no smooth scroll under reduced motion), an
 * outline for `REVEAL_MS`, again for a new nonce, nothing for a request that names no block.
 */
import { withBlockIds } from "@cloudhal/core-ts/body-doc";
import { cleanup, renderHook } from "@testing-library/react";
import { Editor, type JSONContent } from "@tiptap/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRevealBlock } from "../src/blocks/editor/useRevealBlock.ts";
import {
  createMarkdownCodec,
  editorExtensions,
  REVEAL_CLASS,
  REVEAL_MS,
  type RevealRequest,
  revealTarget,
  topBlocks,
} from "../src/editor.ts";

const codec = createMarkdownCodec(editorExtensions());
const IDS = ["blk_aaaaaaaa", "blk_bbbbbbbb", "blk_cccccccc"];
const MARKDOWN = "First block.\n\nSecond block.\n\nThird block.\n";
const editors: Editor[] = [];
const scrollIntoView = Element.prototype.scrollIntoView;
const matchMedia = window.matchMedia;
let scrolls: { text: string | null; options: unknown }[] = [];

beforeEach(() => {
  scrolls = [];
  Element.prototype.scrollIntoView = function (this: Element, options?: unknown) {
    scrolls.push({ text: this.textContent, options });
  };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Element.prototype.scrollIntoView = scrollIntoView;
  window.matchMedia = matchMedia;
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

const outlined = (editor: Editor) =>
  [...editor.view.dom.querySelectorAll(`.${REVEAL_CLASS}`)].map((el) => el.textContent);

function reveal(editor: Editor, first: RevealRequest | undefined) {
  return renderHook((request: RevealRequest | undefined) => useRevealBlock(editor, request), {
    initialProps: first,
  });
}

describe("revealTarget", () => {
  it("finds a block by its stored id, else by index", () => {
    const doc = open().state.doc;
    const blocks = topBlocks(doc);
    expect(revealTarget(doc, { blockId: IDS[2] })).toEqual(blocks[2]);
    // The id wins over the index when the document holds it.
    expect(revealTarget(doc, { blockId: IDS[0], index: 2 })).toEqual(blocks[0]);
    expect(revealTarget(doc, { index: 1 })).toEqual(blocks[1]);
    // An id the document does not hold falls back to the index.
    expect(revealTarget(doc, { blockId: "blk_zzzzzzzz", index: 1 })).toEqual(blocks[1]);
    // A body without stored ids is found by index only.
    const plain = open(null).state.doc;
    expect(revealTarget(plain, { blockId: IDS[1] })).toBeUndefined();
    expect(revealTarget(plain, { index: 0 })).toEqual(topBlocks(plain)[0]);
  });

  it("names nothing for an unknown id or an index out of range", () => {
    const doc = open().state.doc;
    expect(revealTarget(doc, { blockId: "blk_zzzzzzzz" })).toBeUndefined();
    expect(revealTarget(doc, { index: 3 })).toBeUndefined();
    expect(revealTarget(doc, { index: -1 })).toBeUndefined();
    expect(revealTarget(doc, { index: 1.5 })).toBeUndefined();
    expect(revealTarget(doc, {})).toBeUndefined();
  });
});

describe("useRevealBlock", () => {
  it("scrolls the block to the centre and outlines it for a moment", () => {
    const editor = open();
    const hook = reveal(editor, undefined);
    expect(outlined(editor)).toEqual([]);
    vi.useFakeTimers();
    hook.rerender({ blockId: IDS[1], nonce: 1 });
    expect(scrolls).toEqual([
      { text: "Second block.", options: { block: "center", behavior: "smooth" } },
    ]);
    expect(outlined(editor)).toEqual(["Second block."]);
    vi.advanceTimersByTime(REVEAL_MS - 1);
    expect(outlined(editor)).toEqual(["Second block."]);
    vi.advanceTimersByTime(1);
    expect(outlined(editor)).toEqual([]);
    vi.useRealTimers();
    // Nothing went into the undo history.
    expect(editor.can().undo()).toBe(false);
  });

  it("reveals again for a new nonce, and moves to a new block", () => {
    const editor = open();
    const hook = reveal(editor, { blockId: IDS[0], nonce: 1 });
    hook.rerender({ blockId: IDS[0], nonce: 2 });
    expect(scrolls.map((s) => s.text)).toEqual(["First block.", "First block."]);
    hook.rerender({ index: 2, nonce: 3 });
    expect(scrolls.map((s) => s.text)).toEqual(["First block.", "First block.", "Third block."]);
    expect(outlined(editor)).toEqual(["Third block."]);
    // The same request again (no new nonce) does not scroll.
    hook.rerender({ index: 2, nonce: 3 });
    expect(scrolls).toHaveLength(3);
  });

  it("does nothing for a request that names no block", () => {
    const editor = open();
    const hook = reveal(editor, { blockId: IDS[0], nonce: 1 });
    hook.rerender({ blockId: "blk_zzzzzzzz", nonce: 2 });
    hook.rerender({ index: 9, nonce: 3 });
    expect(scrolls.map((s) => s.text)).toEqual(["First block."]);
    // The earlier outline went with its request.
    expect(outlined(editor)).toEqual([]);
  });

  it("jumps instead of scrolling smoothly under reduced motion", () => {
    window.matchMedia = ((query: string) =>
      ({ matches: query.includes("reduce"), media: query }) as MediaQueryList) as typeof matchMedia;
    const editor = open();
    reveal(editor, { blockId: IDS[2], nonce: 1 });
    expect(scrolls).toEqual([
      { text: "Third block.", options: { block: "center", behavior: "auto" } },
    ]);
  });

  it("takes its outline away with the request", () => {
    const editor = open();
    const hook = reveal(editor, { blockId: IDS[1], nonce: 1 });
    expect(outlined(editor)).toEqual(["Second block."]);
    hook.unmount();
    expect(outlined(editor)).toEqual([]);
  });
});
