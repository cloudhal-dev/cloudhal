/**
 * RFC-0058 phase D5: the markdown editor on a live body, against the room's own core
 * (`BodyAuthority`). Two editors on one body converge with the room; a stale batch is rebased
 * once; undo takes back only the person's own steps; fix-ups run on local edits only; a refused
 * suffix is marked and dropped; a big paste goes in frame-sized steps; a resync keeps the person's
 * unsent typing. Frames are delivered by hand (no sockets, no timers): `schedule` runs at once.
 */
import {
  BodyAuthority,
  type BodyPolicy,
  MAX_BATCH_BYTES,
  type StepBatch,
} from "@cloudhal/core-ts/body-doc";
import { Editor, getSchema, type JSONContent } from "@tiptap/core";
import { Node as PMNode } from "@tiptap/pm/model";
import { Transform } from "@tiptap/pm/transform";
import { afterEach, describe, expect, it } from "vitest";
import { changedStretch } from "../src/blocks/editor/SourceEditor.tsx";
import {
  createMarkdownCodec,
  EditorLiveBody,
  editorExtensions,
  type LiveBodyHost,
  type LiveBodyRefusal,
  type LiveCommittedFrame,
  liveBodyKey,
} from "../src/editor.ts";

const codec = createMarkdownCodec(editorExtensions());
const editors: Editor[] = [];

afterEach(() => {
  for (const e of editors.splice(0)) e.destroy();
});

interface Tab {
  id: string;
  editor: Editor;
  port: EditorLiveBody;
  /** Batches it sent that the room has not had yet. */
  outbox: StepBatch[];
  refusals: LiveBodyRefusal[];
  gaps: number;
}

/** A room and its tabs; `deliver` hands one tab's oldest batch to the room and routes the answer. */
function harness(markdown: string, policy?: BodyPolicy) {
  const loaded = codec.load(markdown);
  const start = PMNode.fromJSON(getSchema(editorExtensions()), loaded.doc as JSONContent);
  const room = new BodyAuthority(start, 1_000, {
    codec,
    base: loaded.base,
    ...(policy ? { policy } : {}),
  });
  const tabs: Tab[] = [];
  /** Tabs that hear nothing (a lost connection). */
  const deaf = new Set<Tab>();
  const broadcast = (from: Tab, frame: LiveCommittedFrame & { kind: "accepted" }) => {
    from.port.receive(frame);
    if (frame.steps.length === 0) return;
    for (const t of tabs)
      if (t !== from && !deaf.has(t))
        t.port.receive({ ...frame, kind: "bodySteps" } as LiveCommittedFrame);
  };
  const open = (id: string, session = id) => {
    const editor = new Editor({
      element: document.createElement("div"),
      extensions: editorExtensions(),
      content: loaded.doc,
    });
    editors.push(editor);
    const tab = { id, editor, outbox: [], refusals: [], gaps: 0 } as unknown as Tab;
    const host: LiveBodyHost = {
      clientId: id,
      connect: () => () => {},
      send: (batch) => {
        tab.outbox.push(batch);
        return true;
      },
      changed: () => {},
      refused: (r) => tab.refusals.push(r),
      gap: () => {
        tab.gaps++;
      },
      refusedLabel: "Not kept",
    };
    tab.port = new EditorLiveBody({
      editor,
      host,
      codec,
      loaded: () => markdown,
      schedule: (run) => run(),
    });
    tab.port.begin({ version: room.version, doc: room.doc.toJSON() }, session);
    tabs.push(tab);
    return tab;
  };
  const deliver = (tab: Tab) => {
    const batch = tab.outbox.shift();
    if (!batch) return false;
    const answer = room.receive(batch);
    if (answer.kind !== "accepted") throw new Error(`room answered ${answer.kind}`);
    broadcast(tab, { ...answer, kind: "accepted" } as LiveCommittedFrame & { kind: "accepted" });
    return true;
  };
  const drain = () => {
    let moved = true;
    while (moved) {
      moved = false;
      for (const t of tabs) moved = deliver(t) || moved;
    }
  };
  return { room, tabs, deaf, open, deliver, drain };
}

const type = (tab: Tab, pos: number, text: string) =>
  tab.editor.commands.insertContentAt(pos, text);

describe("live body editor", () => {
  it("two editors typing in one paragraph converge with the room", () => {
    const h = harness("Hello world\n\nSecond\n");
    const a = h.open("a");
    const b = h.open("b");
    // Both type into the first paragraph before either batch reaches the room.
    type(a, 1, "A1 ");
    type(b, 12, " B1");
    type(a, 4, "A2 ");
    type(b, 1, "B2 ");
    h.deliver(b);
    type(a, 1, "A3 ");
    h.drain();
    type(b, 1, "B3 ");
    h.drain();
    for (const t of [a, b]) {
      expect(t.editor.state.doc.toJSON()).toEqual(h.room.doc.toJSON());
      expect(t.port.status()).toMatchObject({ version: h.room.version, unconfirmed: 0 });
    }
    const text = h.room.doc.textContent;
    for (const word of ["A1", "A2", "A3", "B1", "B2", "B3"])
      expect(text.split(word)).toHaveLength(2);
  });

  it("rebases a stale batch once: what the editor showed is what the room committed", () => {
    const h = harness("One two three\n");
    const a = h.open("a");
    const b = h.open("b");
    type(a, 5, "X");
    const sent = a.outbox[0];
    // b commits first; a's batch reaches the room made on an older version.
    type(b, 1, "Y");
    h.deliver(b);
    const before = a.editor.state.doc;
    h.deliver(a);
    expect(sent?.version).toBeLessThan(h.room.version - 1);
    expect(a.editor.state.doc.toJSON()).toEqual(h.room.doc.toJSON());
    expect(h.room.doc.textContent).toBe("YOne Xtwo three");
    // The rebase showed b's step under a's batch once; the answer changed nothing further.
    expect(before.toJSON()).toEqual(h.room.doc.toJSON());
    expect(a.port.status()?.own).toBe(h.room.version);
  });

  it("undo takes back the person's own steps only", () => {
    const h = harness("Alpha beta\n");
    const a = h.open("a");
    const b = h.open("b");
    type(a, 6, "!");
    h.drain();
    type(b, 1, ">");
    h.drain();
    expect(a.editor.state.doc.textContent).toBe(">Alpha! beta");
    a.editor.commands.undo();
    expect(a.editor.state.doc.textContent).toBe(">Alpha beta");
    h.drain();
    expect(b.editor.state.doc.textContent).toBe(">Alpha beta");
    expect(h.room.doc.textContent).toBe(">Alpha beta");
  });

  it("runs fix-ups on local edits only, never on the room's steps", () => {
    const h = harness("Text\n\nMore\n");
    const a = h.open("a");
    // An agent's step (no editor, so no fix-up of its own) leaves the body ending in a heading.
    const heading = h.room.doc.type.schema.nodes.heading;
    if (!heading) throw new Error("no heading");
    const tr = new Transform(h.room.doc).setBlockType(7, 7, heading, { level: 2 });
    const answer = h.room.receive({
      version: h.room.version,
      steps: tr.steps.map((s) => s.toJSON()),
      clientId: "mcp_agent",
      batchId: "agent-1",
    });
    if (answer.kind !== "accepted") throw new Error(answer.kind);
    a.port.receive({ ...answer, kind: "bodySteps" });
    // a's trailing-paragraph fix-up does not run on it: a adds nothing.
    expect(a.editor.state.doc.childCount).toBe(2);
    expect(a.editor.state.doc.lastChild?.type.name).toBe("heading");
    expect(a.port.status()?.unconfirmed).toBe(0);
    expect(a.outbox).toHaveLength(0);
    // The same change made in a's editor is a's own edit: its fix-up runs and is sent with it.
    const b = h.open("b");
    b.editor.commands.setTextSelection(3);
    b.editor.commands.setParagraph();
    b.editor.commands.setTextSelection(9);
    b.editor.commands.setHeading({ level: 3 });
    expect(b.editor.state.doc.lastChild?.type.name).toBe("paragraph");
    h.drain();
    expect(a.editor.state.doc.toJSON()).toEqual(h.room.doc.toJSON());
    expect(h.room.doc.childCount).toBe(3);
  });

  it("marks a refused suffix on its block and drops it", () => {
    // The room refuses any step in the second block for client "a".
    const policy: BodyPolicy = ({ batch, steps }) => {
      if (batch.clientId !== "a") return { ok: true };
      const from = steps.findIndex((s) => s.blocks.indexes.includes(1));
      return from === -1 ? { ok: true } : { ok: false, code: "claimed", from };
    };
    const h = harness("First\n\nSecond\n", policy);
    const a = h.open("a");
    type(a, 1, "ok ");
    type(a, 11, "no ");
    h.drain();
    expect(a.refusals).toEqual([{ code: "claimed", block: 1, blockId: null }]);
    expect(h.room.doc.textContent).toBe("ok FirstSecond");
    expect(a.editor.state.doc.toJSON()).toEqual(h.room.doc.toJSON());
    const marks = liveBodyKey.getState(a.editor.state)?.refused.find() ?? [];
    expect(marks).toHaveLength(1);
    expect(a.editor.view.dom.querySelector(".ch-live-refused")?.textContent).toBe("Second");
  });

  it("sends a paste larger than a frame as frame-sized steps", async () => {
    const h = harness("Start\n");
    const a = h.open("a");
    const b = h.open("b");
    const paragraph = "x".repeat(4_000);
    const blocks = Array.from({ length: 120 }, (_, i) => ({
      type: "paragraph",
      content: [{ type: "text", text: `${i} ${paragraph}` }],
    }));
    a.editor.commands.insertContentAt(a.editor.state.doc.content.size, blocks);
    // The one big step is filtered out and made again, split, a microtask later.
    await Promise.resolve();
    expect(a.editor.state.doc.childCount).toBe(121);
    h.drain();
    expect(a.outbox).toHaveLength(0);
    for (const sent of [a.port.status(), b.port.status()]) expect(sent?.unconfirmed).toBe(0);
    expect(JSON.stringify(h.room.doc.toJSON()).length).toBeGreaterThan(MAX_BATCH_BYTES);
    expect(b.editor.state.doc.toJSON()).toEqual(h.room.doc.toJSON());
  });

  it("starts over from the room's document on a resync and keeps the person's typing", () => {
    const h = harness("Keep this\n\nAnd this\n");
    const a = h.open("a");
    const b = h.open("b");
    // a loses its connection: it hears nothing, and nothing it sends arrives.
    h.deaf.add(a);
    type(b, 1, ">> ");
    h.deliver(b);
    type(a, 12, "mine ");
    a.outbox.length = 0;
    h.deaf.delete(a);
    // The room sends its document again (`welcome.body.doc`): a's typing goes up again.
    a.port.begin({ version: h.room.version, doc: h.room.doc.toJSON() }, "a2");
    expect(a.outbox[0]?.batchId.startsWith("a:a2:")).toBe(true);
    h.drain();
    expect(h.room.doc.textContent).toBe(">> Keep thismine And this");
    for (const t of [a, b]) expect(t.editor.state.doc.toJSON()).toEqual(h.room.doc.toJSON());
  });

  it("applies a Markdown-mode change as steps, and leaves out one over a block changed meanwhile", () => {
    const h = harness("One\n\nTwo\n");
    const a = h.open("a");
    const b = h.open("b");
    const before = "One\n\nTwo\n";
    // b changes the second block first.
    type(b, 6, "b:");
    h.drain();
    // a's source still said `before`: its change to the first block goes in, the second is a conflict.
    expect(a.port.applyMarkdown(before, "One more\n\nTwo\n")).toBe(true);
    expect(a.port.applyMarkdown(before, "One\n\nTwo too\n")).toBe(false);
    expect(a.refusals).toEqual([{ code: "conflict" }]);
    h.drain();
    expect(h.room.doc.textContent).toBe("One moreb:Two");
    for (const t of [a, b]) expect(t.editor.state.doc.toJSON()).toEqual(h.room.doc.toJSON());
  });
});

describe("changedStretch", () => {
  it("replaces only what differs, so the caret elsewhere stays", () => {
    expect(changedStretch("abc def", "abc Xdef")).toEqual({ from: 4, to: 4, insert: "X" });
    expect(changedStretch("aaa", "aa")).toEqual({ from: 2, to: 3, insert: "" });
    expect(changedStretch("", "new")).toEqual({ from: 0, to: 0, insert: "new" });
    const from = "x".repeat(100_000);
    expect(changedStretch(from, `${from}y`)).toEqual({ from: 100_000, to: 100_000, insert: "y" });
  });
});
