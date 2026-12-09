/**
 * RFC-0058 phase D5: the commit client's recorded rebases (`record`, `takeRebases`). An editor keeps
 * its own copy of the document and replays them; the replay must land on the client's document,
 * with every inverted step mirrored to the step that applies it again, and a refused suffix must
 * say where it was.
 */
import type { JSONContent } from "@tiptap/core";
import { Node as PMNode } from "@tiptap/pm/model";
import { type Step, Transform } from "@tiptap/pm/transform";
import { describe, expect, it } from "vitest";
import {
  BodyAuthority,
  bodyExtensions,
  bodySchema,
  type ClientRebase,
  CommitClient,
  createMarkdownCodec,
} from "../src/body-doc/index.ts";

const schema = bodySchema();
const codec = createMarkdownCodec(bodyExtensions());
const start = () => PMNode.fromJSON(schema, codec.load("abc\n\ndef\n").doc as JSONContent);
const insert = (doc: PMNode, pos: number, text: string) =>
  new Transform(doc).insert(pos, schema.text(text)).steps;

/** The editor's copy: each rebase applied as one transform, its mirrors set. */
function replay(doc: PMNode, rebases: readonly ClientRebase[]): PMNode {
  let current = doc;
  for (const r of rebases) {
    const tr = new Transform(current);
    for (const step of r.steps) tr.step(step);
    // `setMirror` is internal to prosemirror-transform's Mapping (prosemirror-collab calls it too).
    const mapping = tr.mapping as unknown as { setMirror(n: number, m: number): void };
    for (const [a, b] of r.mirrors) mapping.setMirror(a, b);
    current = tr.doc;
  }
  return current;
}

describe("CommitClient record", () => {
  it("replays others' steps and its own answer onto the editor's copy", () => {
    const room = new BodyAuthority(start());
    const p = new CommitClient("p", start(), 0, { session: "s", record: true });
    let editor = start();
    const local = (steps: Step[]) => {
      p.apply(steps);
      for (const s of steps) editor = s.apply(editor).doc as PMNode;
    };
    local(insert(editor, 4, "!"));
    const batch = p.send();
    local(insert(editor, 6, "Q"));
    // Someone else types at the start before the batch arrives.
    const other = room.receive({
      version: 0,
      steps: insert(room.doc, 1, "Z").map((s) => s.toJSON()),
      clientId: "o",
      batchId: "o1",
    });
    expect(other.kind === "accepted" && p.receive(other)).toBe(true);
    const doc = p.doc;
    editor = replay(editor, p.takeRebases());
    expect(editor.eq(doc)).toBe(true);
    const answer = batch && room.receive(batch);
    expect(answer && p.answer(answer)).toBe(true);
    editor = replay(editor, p.takeRebases());
    expect(editor.eq(p.doc)).toBe(true);
    expect(editor.textContent).toBe("Zabc!Qdef");
  });

  it("records nothing for an answer that commits the batch as shown", () => {
    const room = new BodyAuthority(start());
    const p = new CommitClient("p", start(), 0, { session: "s", record: true });
    p.apply(insert(start(), 1, "X"));
    const batch = p.send();
    const answer = batch && room.receive(batch);
    expect(answer && p.answer(answer)).toBe(true);
    expect(p.takeRebases()).toEqual([]);
    expect(p.unconfirmed).toBe(0);
  });

  it("says where a refused suffix was, and drops it", () => {
    const room = new BodyAuthority(start(), 0, {
      policy: ({ steps }) => {
        const from = steps.findIndex((s) => (s.step as unknown as { from: number }).from >= 5);
        return from === -1 ? { ok: true } : { ok: false, code: "claimed", from };
      },
    });
    const p = new CommitClient("p", start(), 0, { session: "s", record: true });
    let editor = start();
    const steps = [...insert(editor, 1, "1")];
    editor = steps[0]?.apply(editor).doc as PMNode;
    const second = insert(editor, 7, "2");
    editor = second[0]?.apply(editor).doc as PMNode;
    p.apply([...steps, ...second]);
    const batch = p.send();
    const answer = batch && room.receive(batch);
    expect(answer).toMatchObject({ kind: "accepted", refused: 1, code: "claimed" });
    expect(answer && p.answer(answer)).toBe(true);
    const [rebase] = p.takeRebases();
    expect(rebase?.refused).toEqual({ count: 1, at: 7 });
    editor = replay(editor, rebase ? [rebase] : []);
    expect(editor.eq(p.doc)).toBe(true);
    expect(editor.textContent).toBe("1abcdef");
  });

  it("keeps nothing without record", () => {
    const p = new CommitClient("p", start(), 0, { session: "s" });
    p.apply(insert(start(), 1, "X"));
    p.send();
    const steps = insert(start(), 4, "Y").map((s) => s.toJSON());
    p.receive({ version: 0, steps, clientId: "o", batchId: "o1" });
    expect(p.doc.textContent).toBe("XabcYdef");
    expect(p.takeRebases()).toEqual([]);
  });
});
