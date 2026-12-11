/**
 * RFC-0058 phase D6: others in a live body, drawn by the editor. Carets and selections in each
 * person's colour, mapped through the document's changes until the room moves them; heat per
 * block and an agent's outline; the person's own caret reported while focused; the viewport as
 * block ids (grown to the nearest stored ids); and the editor's gutter of who is in which block.
 * No timers are counted: waits are for the DOM, with explicit timeouts for the lazy editor.
 */
import { withBlockIds } from "@cloudhal/core-ts/body-doc";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { Editor, type JSONContent } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";
import {
  createMarkdownCodec,
  editorExtensions,
  type LiveCaret,
  type LiveCaretsHost,
  liveCaretsKey,
  liveCaretsPlugin,
  MarkdownEditor,
  type MarkdownEditorLabels,
  topBlocks,
  viewportIds,
  viewportOf,
  visibleBlocks,
} from "../src/editor.ts";

const codec = createMarkdownCodec(editorExtensions());
const IDS = ["blk_aaaaaaaa", "blk_bbbbbbbb", "blk_cccccccc"];
const MARKDOWN = "First block.\n\nSecond block.\n\nThird block.\n";
const editors: Editor[] = [];

afterEach(() => {
  cleanup();
  for (const e of editors.splice(0)) e.destroy();
});

const ada: LiveCaret = {
  id: "user_ada",
  kind: "person",
  name: "Ada",
  label: "Ada · Editing",
  initials: "A",
  color: "#2563eb",
};
const bea: LiveCaret = { ...ada, id: "user_bea", name: "Bea", label: "Bea", color: "#db2777" };
const bot: LiveCaret = {
  id: "key_bot",
  kind: "agent",
  name: "Copy editor",
  label: "Copy editor · Editing",
  color: "#16a34a",
};

function open() {
  const doc = withBlockIds(codec.load(MARKDOWN).doc as JSONContent, IDS);
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: editorExtensions(),
    content: doc,
  });
  editors.push(editor);
  const seen = { carets: [] as unknown[], viewports: [] as unknown[] };
  editor.registerPlugin(
    liveCaretsPlugin({
      onCaret: (at) => seen.carets.push(at),
      onViewport: (v) => seen.viewports.push(v),
      onLayout: () => {},
    }),
  );
  const set = (members: readonly LiveCaret[]) =>
    editor.view.dispatch(editor.state.tr.setMeta(liveCaretsKey, { kind: "set", members }));
  const starts = topBlocks(editor.state.doc).map((b) => b.from);
  return { editor, seen, set, starts };
}

const placed = (editor: Editor) => liveCaretsKey.getState(editor.state)?.placed ?? [];

describe("others' carets in the editor", () => {
  it("draws carets, selections, heat and an agent's outline in each one's colour", () => {
    const { editor, set, starts } = open();
    const [a, b, c] = starts as [number, number, number];
    set([
      { ...ada, block: IDS[0], range: { anchor: a + 2, head: a + 2 } },
      { ...bea, block: IDS[0], range: { anchor: a + 1, head: a + 6 } },
      // Outside the viewport: only the block (a count, no caret).
      { ...ada, id: "user_cy", name: "Cy", block: IDS[2] },
      { ...bot, block: IDS[1] },
    ]);
    const dom = editor.view.dom;
    const carets = [...dom.querySelectorAll(".ch-live-caret")];
    expect(carets.map((el) => el.textContent).sort()).toEqual(["Ada", "Bea"]);
    expect(carets.every((el) => el.getAttribute("aria-hidden") === "true")).toBe(true);
    const selection = dom.querySelector(".ch-live-selection") as HTMLElement;
    expect(selection.getAttribute("style")).toContain("#db2777");
    const heat = [...dom.querySelectorAll("[data-ch-heat]")].map((el) =>
      el.getAttribute("data-ch-heat"),
    );
    expect(heat).toEqual(["2", "1", "1"]);
    const agent = dom.querySelector(".ch-live-agent") as HTMLElement;
    expect(agent.textContent).toBe("Second block.");
    expect(agent.getAttribute("style")).toContain("#16a34a");
    // An agent never gets a caret of its own (no fake typing), even with a range.
    set([{ ...bot, block: IDS[1], range: { anchor: b + 1, head: b + 1 } }]);
    expect(dom.querySelectorAll(".ch-live-caret")).toHaveLength(0);
    // A colour that is not `#rrggbb` never reaches a style.
    set([{ ...ada, color: "red;background:url(x)", range: { anchor: c + 1, head: c + 1 } }]);
    expect(dom.innerHTML).not.toContain("url(x)");
  });

  it("maps carets through edits until the room moves them", () => {
    const { editor, set, starts } = open();
    const b = starts[1] as number;
    const range = { anchor: b + 3, head: b + 3 };
    set([{ ...ada, block: IDS[1], range }]);
    // Someone types five characters at the start of the first block: Ada's caret moves along.
    editor.view.dispatch(editor.state.tr.insertText("Hello", 1));
    expect(placed(editor)[0]?.range).toEqual({ anchor: b + 8, head: b + 8 });
    // The room sends the same caret again (it has not moved for Ada): the mapped place stays.
    set([{ ...ada, block: IDS[1], range }]);
    expect(placed(editor)[0]?.range).toEqual({ anchor: b + 8, head: b + 8 });
    // A new place from the room wins.
    set([{ ...ada, block: IDS[1], range: { anchor: b + 9, head: b + 9 } }]);
    expect(placed(editor)[0]?.range).toEqual({ anchor: b + 9, head: b + 9 });
    // Whoever left is gone.
    set([]);
    expect(editor.view.dom.querySelectorAll(".ch-live-caret, [data-ch-heat]")).toHaveLength(0);
  });

  it("reports the person's own caret with its block while the editor has focus", async () => {
    const { editor, seen, starts } = open();
    document.body.append(editor.view.dom.parentElement as HTMLElement);
    editor.commands.focus((starts[2] as number) + 2);
    await waitFor(() => expect(seen.carets.length).toBeGreaterThan(0), { timeout: 5_000 });
    expect(seen.carets.at(-1)).toEqual({
      block: IDS[2],
      range: { anchor: (starts[2] as number) + 2, head: (starts[2] as number) + 2 },
    });
  });
});

describe("the viewport", () => {
  const rects =
    (tops: number[], h = 40) =>
    (i: number) => ({ top: tops[i] as number, bottom: (tops[i] as number) + h });

  it("finds the blocks on screen by binary search", () => {
    const tops = Array.from({ length: 100 }, (_, i) => i * 40 - 2_000);
    expect(visibleBlocks(100, rects(tops), 800)).toEqual([50, 69]);
    expect(visibleBlocks(100, rects(tops.map((t) => t + 5_000)), 800)).toBeUndefined();
    expect(visibleBlocks(3, () => ({ top: 0, bottom: 0 }), 800)).toBeUndefined();
    expect(visibleBlocks(0, rects([]), 800)).toBeUndefined();
  });

  it("names blocks by id, grown to the nearest stored ones", () => {
    const ids = ["blk_a0000000", null, null, "blk_d0000000", null, "blk_f0000000"];
    expect(viewportIds(ids, [1, 2])).toEqual({ from: "blk_a0000000", to: "blk_d0000000" });
    expect(viewportIds(ids, [4, 4])).toEqual({ from: "blk_d0000000", to: "blk_f0000000" });
    expect(viewportIds([null, null, "blk_c0000000"], [0, 1])).toEqual({
      from: "blk_c0000000",
      to: "blk_c0000000",
    });
    expect(viewportIds([null, null], [0, 1])).toBeUndefined();
    expect(viewportOf(ids, rects([0, 40, 80, 120, 160, 200]), 100)).toEqual({
      from: "blk_a0000000",
      to: "blk_d0000000",
    });
  });
});

const labels: MarkdownEditorLabels = {
  rich: "Rich text",
  markdown: "Markdown",
  toolbar: "Formatting",
  bold: "Bold",
  italic: "Italic",
  strike: "Strikethrough",
  code: "Inline code",
  heading2: "Heading",
  heading3: "Subheading",
  bulletList: "Bulleted list",
  orderedList: "Numbered list",
  taskList: "Checklist",
  quote: "Quote",
  codeBlock: "Code block",
  table: "Insert table",
  rule: "Divider",
  link: "Link",
  undo: "Undo",
  redo: "Redo",
  linkTitle: "Link",
  linkUrl: "Address",
  linkApply: "Apply",
  linkRemove: "Remove link",
  linkInvalid: "Not allowed",
  image: "Image",
  paragraph: "Text",
  insertMenu: "Insert block",
  noMatches: "No matches",
  selectionToolbar: "Selection formatting",
  sourceBadge: "Markdown",
  sourceHint: "Kept exactly as written.",
  editSource: "Edit as Markdown",
  outline: "Outline",
  outlineEmpty: "No headings yet",
  outlineSkipped: "Skips a level",
  outlineExtraH1: "Title is H1",
};

describe("the gutter", () => {
  it("shows who is in which block beside it", async () => {
    const value = "First block.\n\nSecond block.\n";
    const carets: LiveCaretsHost = {
      members: [{ ...ada, block: undefined, range: { anchor: 2, head: 2 } }, { ...bot }],
      report: () => {},
      viewport: () => {},
      gutterLabel: "In this block",
      more: (hidden) => ({ text: `+${hidden.length}`, label: `${hidden.length} more` }),
    };
    render(
      <MarkdownEditor
        value={value}
        onChange={() => {}}
        label="Body"
        labels={labels}
        carets={carets}
      />,
    );
    const row = await screen.findByRole("list", { name: "In this block" }, { timeout: 5_000 });
    expect(within(row).getByRole("img", { name: "Ada · Editing" })).toBeTruthy();
    // The agent names no block (and has no caret): it shows in no row.
    expect(screen.queryByRole("img", { name: "Copy editor · Editing" })).toBeNull();
    expect(document.querySelector("[data-live-carets]")).not.toBeNull();
  });
});
