/**
 * RFC-0058 phase D2: what reaches a live body besides people's batches, and the client's side.
 * Outside writes become steps on the room's document (§5); agents' `edit_body` ops become
 * minimal-range steps checked against the room's block hashes; the client splits its sends at the
 * frame's limits and runs normalizers on its own edits only; and the fuzz over lists, quotes and
 * tables that decided how loose the schema stays (it stays as Tiptap has it), pinned.
 * Phase D4: agents name a block people made since the last checkpoint by its virtual id, their
 * inserted blocks get ids of their own, and an agent's batch commits whole or not at all.
 */
import type { Actor, BodyBlock } from "@cloudhal/core-contracts";
import type { JSONContent } from "@tiptap/core";
import { Node as PMNode } from "@tiptap/pm/model";
import { type Step, Transform } from "@tiptap/pm/transform";
import { describe, expect, it } from "vitest";
import { runConvergence } from "../src/body-doc/gates/run.ts";
import {
  agentBatch,
  agentBlocks,
  type BodyAuthority,
  BodyStepError,
  bodyCodec,
  bodyOpSteps,
  bodySchema,
  CommitClient,
  loadBodyAuthority,
  receiveExternal,
} from "../src/body-doc/index.ts";
import { sha256Hex } from "../src/hash.ts";

const codec = bodyCodec();
const schema = bodySchema();
const ids = (n: number) => Array.from({ length: n }, (_, i) => `blk_${String(i).padStart(8, "0")}`);
const index = (n: number): BodyBlock[] => ids(n).map((id) => ({ id, hash: "0".repeat(64) }));
const ADA: Actor = { kind: "human", id: "usr_ada00001" };
const PUSH: Actor = { kind: "human", id: "usr_push0001" };
const BOT: Actor = { kind: "agent", id: "agt_bot00001" };

const STORED = "一二三\n\n四五六\n\n七八九\n";
const room = () => loadBodyAuthority({ markdown: STORED, blocks: index(3) });
const posOf = (doc: PMNode, i: number) => {
  let p = 0;
  for (let k = 0; k < i; k++) p += doc.child(k).nodeSize;
  return p;
};
let n = 0;
const type = (a: BodyAuthority, block: number, text: string, actor = ADA) => {
  const steps = new Transform(a.doc).insert(posOf(a.doc, block) + 1, schema.text(text)).steps;
  return a.receive(
    { version: a.version, steps: steps.map((s) => s.toJSON()), clientId: "p", batchId: `p${++n}` },
    { actor },
  );
};

describe("outside writes into the room (§5)", () => {
  const WORDS = "one two three\n\nfour five six\n\nseven eight nine\n\nten eleven\n";
  const words = () => loadBodyAuthority({ markdown: WORDS, blocks: index(4) });

  it("brings a changed, an added and a removed block in, keeping people's typing", () => {
    for (const withIds of [true, false]) {
      const a = words();
      type(a, 0, "Hey ");
      const after = "one two three\n\nfour five six seven\n\nnew block\n\nten eleven\n";
      const { answer, conflicts } = receiveExternal(
        a,
        { after, ...(withIds ? { beforeIds: ids(4) } : {}) },
        { actor: PUSH, clientId: "outside", batchId: `push:${withIds}` },
      );
      expect(conflicts).toEqual([]);
      expect(answer).toMatchObject({ kind: "accepted", refused: 0 });
      const cp = a.checkpoint();
      expect(cp.markdown).toBe(
        "Hey one two three\n\nfour five six seven\n\nnew block\n\nten eleven\n",
      );
      expect(cp.blocks?.map((b) => [b.id, b.by?.id])).toEqual([
        ["blk_00000000", ADA.id],
        ["blk_00000001", PUSH.id],
        [null, PUSH.id],
        ["blk_00000003", undefined],
      ]);
      // The changed block took one insert at its end, not a whole-block replace.
      expect(answer.kind === "accepted" && answer.steps[0]).toMatchObject({ from: 33, to: 33 });
    }
  });

  it("keeps the room's version of a stretch both sides changed, and says so", () => {
    const a = words();
    type(a, 1, "Hey ");
    const { answer, conflicts } = receiveExternal(
      a,
      {
        after: "one two three four\n\nfour five\n\nseven eight nine\n\nten\n",
        beforeIds: ids(4),
      },
      { actor: PUSH, clientId: "outside", batchId: "push:1" },
    );
    // Blocks 0 and 1 changed side by side: one stretch, the room's, whole. Block 3 comes in.
    expect(conflicts).toEqual(["blk_00000000", "blk_00000001"]);
    expect(answer).toMatchObject({ refused: 0 });
    expect(a.checkpoint().markdown).toBe(
      "one two three\n\nHey four five six\n\nseven eight nine\n\nten\n",
    );
  });
});

describe("agents' ops on a live body", () => {
  it("become minimal-range steps checked against the room's block hashes", async () => {
    const a = room();
    type(a, 1, "甲");
    const texts = a.blockTexts();
    expect(texts).toEqual(["一二三", "甲四五六", "七八九"]);
    const hash = await sha256Hex("一二三");
    const ops = [
      { op: "replace" as const, block: "blk_00000000", ifHash: hash, markdown: "一二三乙" },
      { op: "insert" as const, after: "blk_00000002", markdown: "丙\n\n丁" },
      { op: "move" as const, block: "blk_00000002", after: null },
    ];
    const b = await agentBatch(a, ops, { clientId: "agent", batchId: "agent:1" });
    const answer = a.receive(b, { actor: BOT });
    expect(answer).toMatchObject({ refused: 0 });
    // The replace is one insert of one character, not a whole-paragraph replace.
    expect(b.steps[0]).toMatchObject({ stepType: "replace", from: 4, to: 4 });
    expect(a.doc.textContent).toBe("七八九一二三乙甲四五六丙丁");
    expect(a.checkpoint().blocks?.map((x) => x.id)).toEqual([
      "blk_00000002",
      "blk_00000000",
      "blk_00000001",
      null,
      null,
    ]);
  });

  it("refuse a stale hash, a missing block, and markdown that is not one block", async () => {
    const a = room();
    const texts = a.blockTexts();
    const run = (ops: Parameters<typeof bodyOpSteps>[0]["ops"]) =>
      bodyOpSteps({ doc: a.doc, texts, ops });
    const code = async (p: Promise<Step[]>) =>
      p.then(() => "ok").catch((e: BodyStepError) => e.code);
    expect(await code(run([{ op: "delete", block: "blk_00000000", ifHash: "f".repeat(64) }]))).toBe(
      "conflict",
    );
    expect(await code(run([{ op: "delete", block: "blk_99999999" }]))).toBe("not_found");
    expect(await code(run([{ op: "replace", block: "blk_00000000", markdown: "a\n\nb" }]))).toBe(
      "invalid",
    );
    expect(
      await code(run([{ op: "replaceText", block: "blk_00000001", find: "五", replace: "x" }])),
    ).toBe("ok");
    expect(new BodyStepError("invalid", "x")).toBeInstanceOf(Error);
  });

  it("name a block people made by its virtual id, and give inserted blocks ids (D4)", async () => {
    const a = room();
    // Ada makes a new paragraph after the first one: it has no id until a checkpoint.
    const made = new Transform(a.doc).insert(
      posOf(a.doc, 1),
      schema.node("paragraph", null, [schema.text("新しい")]),
    ).steps;
    a.receive(
      { version: a.version, steps: made.map((s) => s.toJSON()), clientId: "p", batchId: "new" },
      { actor: ADA },
    );
    const texts = a.blockTexts();
    const { ids, hashes } = await agentBlocks(a.doc, texts);
    expect(ids[0]).toBe("blk_00000000");
    expect(ids[1]).toMatch(/^blk_v[0-9a-f]{18}$/);
    expect(hashes[1]).toBe(await sha256Hex("新しい"));
    // The preview is what a checkpoint would write, and does not become its base.
    const preview = a.preview();
    expect(preview.markdown).toBe("一二三\n\n新しい\n\n四五六\n\n七八九\n");
    expect(preview.blocks?.map((b) => b.id)).toEqual([
      "blk_00000000",
      null,
      "blk_00000001",
      "blk_00000002",
    ]);
    expect(a.stored().markdown).toBe(STORED);
    let k = 0;
    const steps = await bodyOpSteps({
      doc: a.doc,
      texts,
      ops: [
        {
          op: "replace",
          block: ids[1] as string,
          ifHash: hashes[1] as string,
          markdown: "新しい文",
        },
        { op: "insert", after: ids[1] as string, markdown: "追加" },
      ],
      newId: () => `blk_new${String(++k).padStart(5, "0")}`,
    });
    const answer = a.receive(
      { version: a.version, steps: steps.map((s) => s.toJSON()), clientId: "agent", batchId: "a1" },
      { actor: BOT, whole: true },
    );
    expect(answer).toMatchObject({ refused: 0 });
    expect(a.checkpoint().blocks?.map((b) => b.id)).toEqual([
      "blk_00000000",
      ids[1],
      "blk_new00001",
      "blk_00000001",
      "blk_00000002",
    ]);
  });

  it("commit an agent's batch whole or not at all", () => {
    const strict = loadBodyAuthority({
      markdown: STORED,
      blocks: index(3),
      // A policy that refuses from the batch's second step on.
      policy: ({ steps }) =>
        steps.length > 1 ? { ok: false, code: "nope", from: 1 } : { ok: true },
    });
    const two = new Transform(strict.doc).insert(1, schema.text("甲")).insert(5, schema.text("乙"));
    const batch = (batchId: string) => ({
      version: strict.version,
      steps: two.steps.map((s) => s.toJSON()),
      clientId: "agent",
      batchId,
    });
    // A person's batch commits its prefix; an agent's commits nothing.
    expect(strict.receive(batch("whole"), { actor: BOT, whole: true })).toMatchObject({
      steps: [],
      refused: 2,
      code: "nope",
    });
    expect(strict.doc.textContent).toBe("一二三四五六七八九");
    expect(strict.receive(batch("prefix"), { actor: ADA })).toMatchObject({ refused: 1 });
    expect(strict.doc.textContent).toBe("甲一二三四五六七八九");
  });
});

describe("the client", () => {
  const start = () => PMNode.fromJSON(schema, codec.load("abc\n").doc);

  it("splits a send at 1,000 steps and at the frame's bytes, one batch in flight", () => {
    const c = new CommitClient("p", start(), 0, { session: "t" });
    const tr = new Transform(c.doc);
    for (let i = 0; i < 2500; i++) tr.insert(1, schema.text("x"));
    c.apply(tr.steps);
    const sizes: number[] = [];
    for (let batch = c.send(); batch; batch = c.send()) {
      sizes.push(batch.steps.length);
      expect(c.send()).toBeUndefined();
      expect(new TextEncoder().encode(JSON.stringify(batch)).length).toBeLessThan(256 * 1024);
      c.answer({ kind: "accepted", ...batch, steps: [...batch.steps], refused: 0 });
    }
    expect(sizes).toEqual([1000, 1000, 500]);
    expect(c.unconfirmed).toBe(0);
    // By bytes: 40 KiB steps go six to a batch; a step over the budget still goes, alone.
    const big = new CommitClient("q", start(), 0, { session: "t" });
    const tb = new Transform(big.doc);
    for (let i = 0; i < 8; i++) tb.insert(1, schema.text("y".repeat(40 * 1024)));
    big.apply(tb.steps);
    expect(big.send()?.steps).toHaveLength(6);
    const lone = new CommitClient("r", start(), 0, { session: "t", batch: { bytes: 2048 } });
    lone.apply(new Transform(lone.doc).insert(1, schema.text("z".repeat(4096))).steps);
    expect(lone.send()?.steps).toHaveLength(1);
  });

  it("runs normalizers on its own edits only, never on steps others committed", () => {
    let calls = 0;
    const normalize = (doc: PMNode): Step[] => {
      calls++;
      // A fix-up: a body never ends in a paragraph holding "!" alone; it gets a dot.
      const last = doc.lastChild;
      if (last?.textContent !== "!") return [];
      return new Transform(doc).insert(doc.content.size - 1, schema.text(".")).steps;
    };
    const mine = new CommitClient("p", start(), 0, { session: "t", normalize });
    const para = schema.nodes.paragraph?.create(null, schema.text("!")) as PMNode;
    mine.apply(new Transform(mine.doc).insert(mine.doc.content.size, para).steps);
    expect(mine.doc.lastChild?.textContent).toBe("!.");
    const before = calls;
    const theirs = new Transform(start()).insert(start().content.size, para).steps;
    const other = new CommitClient("q", start(), 0, { session: "t", normalize });
    other.receive({
      version: 0,
      steps: theirs.map((s) => s.toJSON()),
      clientId: "x",
      batchId: "x1",
    });
    expect(other.doc.lastChild?.textContent).toBe("!");
    expect(calls).toBe(before);
  });
});

describe("where concurrency meets structure (the fuzz that decided the schema)", () => {
  it("keeps Tiptap's content rules for list items, quotes and table cells", () => {
    const content = (name: string) => schema.nodes[name]?.spec.content;
    expect({
      listItem: content("listItem"),
      taskItem: content("taskItem"),
      blockquote: content("blockquote"),
      tableCell: content("tableCell"),
      tableHeader: content("tableHeader"),
      tableRow: content("tableRow"),
    }).toEqual({
      listItem: "paragraph block*",
      taskItem: "paragraph block*",
      blockquote: "block+",
      tableCell: "block+",
      tableHeader: "block+",
      tableRow: "(tableCell | tableHeader)*",
    });
  });

  it("loads an empty ordered item as a list that writes back the same", () => {
    const loaded = codec.load("1.\n\nafter\n");
    const [list, after] = loaded.doc.content ?? [];
    expect([list?.type, after?.type]).toEqual(["orderedList", "paragraph"]);
    expect(codec.save(loaded.doc, loaded.base)).toBe("1.\n\nafter\n");
    // Written anew (as after an edit), it is still the same list.
    const written = codec.block(list as JSONContent);
    expect(codec.load(`${written}\n`).doc.content).toEqual([list]);
  });

  it.each([1, 2, 3])("seed %i: people edit lists, quotes and tables; every gate holds", (seed) => {
    const report = runConvergence({ seed, structure: true, outside: seed === 2 });
    expect(report.failures).toEqual([]);
    expect(report.stats.version).toBeGreaterThan(0);
  });
});
