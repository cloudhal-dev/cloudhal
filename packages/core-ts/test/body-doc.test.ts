/**
 * RFC-0058 phase 0: the body schema and codec without React, steps mapped to block ids, the room's
 * rebase against ProseMirror's own, the authority's idempotency, and a few seeds of the §11a gates
 * (the nightly job runs many more: scripts/live-gates.ts).
 */
import type { JSONContent } from "@tiptap/core";
import { type NodeType, Node as PMNode } from "@tiptap/pm/model";
import { Step, Transform } from "@tiptap/pm/transform";
import { describe, expect, it } from "vitest";
import { personEdit, prng, wordMaker } from "../src/body-doc/gates/edits.ts";
import { runConvergence } from "../src/body-doc/gates/run.ts";
import {
  BodyAuthority,
  blockIdsOf,
  bodyExtensions,
  bodySchema,
  CommitClient,
  type Committed,
  createMarkdownCodec,
  rebaseBatch,
  replaceBlockSteps,
  stepBlocks,
  withBlockIds,
} from "../src/body-doc/index.ts";

const codec = createMarkdownCodec(bodyExtensions());
const schema = bodySchema();
const paragraph = schema.nodes.paragraph as NodeType;

const SAMPLE = [
  "# Title",
  "",
  "Intro with **bold**, a [link](https://example.com) and [media](asset:ast_123).",
  "",
  "- one",
  "- two",
  "",
  "| a | b |",
  "| --- | --- |",
  "| 1 | 2 |",
  "",
  '::callout{tone="info" title="Note"}',
  "",
  "<div>raw html</div>",
  "",
].join("\n");

function docOf(markdown: string, ids?: string[]): PMNode {
  const loaded = codec.load(markdown);
  const json = ids ? withBlockIds(loaded.doc, ids) : loaded.doc;
  return PMNode.fromJSON(schema, json);
}

const ids = (n: number) => Array.from({ length: n }, (_, i) => `blk_${String(i).padStart(8, "0")}`);

describe("body-doc schema and codec (no React)", () => {
  it("keeps an untouched body's bytes", () => {
    const loaded = codec.load(SAMPLE);
    expect(codec.save(loaded.doc, loaded.base)).toBe(SAMPLE);
  });

  it("carries block ids on top-level nodes and never writes them", () => {
    const count = codec.load(SAMPLE).doc.content?.length ?? 0;
    const doc = docOf(SAMPLE, ids(count));
    expect(blockIdsOf(doc)).toEqual(ids(count));
    const loaded = codec.load(SAMPLE);
    expect(codec.save(doc.toJSON() as JSONContent, loaded.base)).toBe(SAMPLE);
    expect(codec.save(doc.toJSON() as JSONContent, loaded.base)).not.toContain("blk_");
  });

  it("leaves ids off when the counts disagree", () => {
    const doc = docOf("a\n\nb\n", ["blk_00000001"]);
    expect(blockIdsOf(doc)).toEqual([null, null]);
  });
});

describe("stepBlocks", () => {
  const doc = docOf("aaa\n\nbbb\n\nccc\n", ids(3));
  const sizes = [5, 5, 5]; // <p>aaa</p>

  it("maps a step inside a block to that block", () => {
    const tr = new Transform(doc).insert((sizes[0] as number) + 2, schema.text("x"));
    expect(stepBlocks(doc, tr.steps[0] as Step)).toMatchObject({ indexes: [1], ids: [ids(3)[1]] });
  });

  it("maps a step across blocks to all of them", () => {
    const tr = new Transform(doc).delete(2, 12);
    expect(stepBlocks(doc, tr.steps[0] as Step).indexes).toEqual([0, 1, 2]);
  });

  it("reports an insert between blocks", () => {
    const tr = new Transform(doc).insert(5, paragraph.create());
    const blocks = stepBlocks(doc, tr.steps[0] as Step);
    expect(blocks.indexes).toEqual([]);
    expect(blocks.insertAt).toBe(1);
  });
});

describe("replaceBlockSteps", () => {
  it("replaces only the range that differs, so concurrent typing survives", () => {
    const doc = docOf("hello world\n\nnext\n", ids(2));
    const next = paragraph.create(doc.child(0).attrs, schema.text("hello brave world"));
    const steps = replaceBlockSteps(doc, 0, next);
    expect(steps).toHaveLength(1);
    // A person typed "!" after "world" meanwhile: their position maps through the agent's edit.
    const person = new Transform(doc).insert(12, schema.text("!")).steps[0] as Step;
    const mapped = person.map((steps[0] as Step).getMap());
    expect(mapped).not.toBeNull();
    const after = (mapped as Step).apply((steps[0] as Step).apply(doc).doc as PMNode).doc;
    expect(after?.child(0).textContent).toBe("hello brave world!");
    expect(after?.child(0).attrs.blockId).toBe(ids(2)[0]);
  });

  it("returns nothing for an unchanged block", () => {
    const doc = docOf("same\n", ids(1));
    expect(replaceBlockSteps(doc, 0, doc.child(0))).toEqual([]);
  });
});

/**
 * ProseMirror's `rebaseSteps` (prosemirror-collab 1.3, MIT), ported as the oracle for the room's
 * rebase: on the client's own document, inverted steps applied, then `over`, then remapped.
 */
function stockRebase(base: PMNode, batch: Step[], over: Step[]): (Step | null)[] {
  let doc = base;
  const inverted: Step[] = [];
  for (const s of batch) {
    inverted.push(s.invert(doc));
    doc = s.apply(doc).doc as PMNode;
  }
  const tr = new Transform(doc);
  for (let i = inverted.length - 1; i >= 0; i--) tr.step(inverted[i] as Step);
  for (const s of over) tr.step(s);
  const out: (Step | null)[] = [];
  const mapping = tr.mapping as unknown as { setMirror(n: number, m: number): void };
  for (let i = 0, mapFrom = batch.length; i < batch.length; i++) {
    const mapped = (batch[i] as Step).map(tr.mapping.slice(mapFrom));
    mapFrom--;
    if (mapped && !tr.maybeStep(mapped).failed) {
      mapping.setMirror(mapFrom, tr.steps.length - 1);
      out.push(mapped);
    } else out.push(null);
  }
  return out;
}

describe("rebaseBatch equals ProseMirror's rebaseSteps (gate 7)", () => {
  it("on random histories", () => {
    let compared = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const rand = prng(seed);
      const word = wordMaker();
      const base = docOf("一二三\n\n四五六\n\n七八九\n", ids(3));
      // Others commit `over` on base; this client made `batch` on base too.
      const over: Step[] = [];
      let doc = base;
      for (let i = 0; i < 1 + Math.floor(rand() * 4); i++) {
        const steps = personEdit(doc, rand, word);
        for (const s of steps) doc = s.apply(doc).doc as PMNode;
        over.push(...steps);
      }
      const batch: Step[] = [];
      let mine = base;
      for (let i = 0; i < 1 + Math.floor(rand() * 4); i++) {
        const steps = personEdit(mine, rand, word);
        for (const s of steps) mine = s.apply(mine).doc as PMNode;
        batch.push(...steps);
      }
      if (!batch.length) continue;
      const room = rebaseBatch(
        doc,
        batch,
        over.map((s) => s.getMap()),
      );
      const stock = stockRebase(base, batch, over);
      const firstFail = stock.indexOf(null);
      const expected = firstFail === -1 ? stock : stock.slice(0, firstFail);
      expect(room.steps.map((s) => s.toJSON())).toEqual(expected.map((s) => s?.toJSON()));
      expect(room.refused).toBe(batch.length - expected.length);
      compared++;
    }
    expect(compared).toBeGreaterThan(250);
  });
});

describe("BodyAuthority", () => {
  const start = () => docOf("abc\n\ndef\n", ids(2));
  const insert = (doc: PMNode, pos: number, text: string) =>
    new Transform(doc).insert(pos, schema.text(text)).steps.map((s) => s.toJSON());

  it("rebases a stale batch and answers a retry the same way, applying it once", () => {
    const room = new BodyAuthority(start());
    const a = room.receive({
      version: 0,
      steps: insert(start(), 1, "X"),
      clientId: "a",
      batchId: "a1",
    });
    expect(a).toMatchObject({ kind: "accepted", version: 0, refused: 0 });
    const b = room.receive({
      version: 0,
      steps: insert(start(), 6, "Y"),
      clientId: "b",
      batchId: "b1",
    });
    expect(b).toMatchObject({ kind: "accepted", version: 1 });
    expect(room.doc.textContent).toBe("XabcYdef");
    const again = room.receive({
      version: 0,
      steps: insert(start(), 6, "Y"),
      clientId: "b",
      batchId: "b1",
    });
    expect(again).toBe(b);
    expect(room.version).toBe(2);
  });

  it("refuses a suffix that the policy refuses, and says why", () => {
    const room = new BodyAuthority(start(), 0, {
      policy: ({ steps }) => {
        const from = steps.findIndex((s) => (s.step as unknown as { from: number }).from >= 5);
        return from === -1 ? { ok: true } : { ok: false, code: "forbidden", from };
      },
    });
    const tr = new Transform(start())
      .insert(1, schema.text("1"))
      .insert(7, schema.text("2"))
      .insert(2, schema.text("3"));
    const answer = room.receive({
      version: 0,
      steps: tr.steps.map((s) => s.toJSON()),
      clientId: "a",
      batchId: "a1",
    });
    expect(answer).toMatchObject({ kind: "accepted", refused: 2, code: "forbidden" });
    expect(answer.kind === "accepted" && answer.steps).toHaveLength(1);
  });

  it("commits a reloaded client's batches: batch ids are not reused across reloads", () => {
    const room = new BodyAuthority(start());
    const before = new CommitClient("p", start(), 0);
    before.apply(insert(start(), 1, "X").map((json) => Step.fromJSON(schema, json)));
    const first = before.send();
    expect(first && room.receive(first)).toMatchObject({ kind: "accepted", version: 0 });
    // After a resync the person's tab builds a new client with the same id.
    const after = new CommitClient("p", room.doc, room.version);
    after.apply(insert(room.doc, 1, "Y").map((json) => Step.fromJSON(schema, json)));
    const second = after.send();
    expect(second?.batchId).not.toBe(first?.batchId);
    expect(second && room.receive(second)).toMatchObject({ kind: "accepted", version: 1 });
    expect(room.doc.textContent.startsWith("YX")).toBe(true);
  });

  /** Another writer commits `n` one-letter inserts; `each` sees every answer as a broadcast. */
  const others = (room: BodyAuthority, n: number, each: (a: Committed) => void) => {
    for (let i = 0; i < n; i++) {
      const answer = room.receive({
        version: room.version,
        steps: insert(room.doc, 1 + (i % 3), "z"),
        clientId: "w",
        batchId: `w${i}`,
      });
      if (answer.kind === "accepted") each(answer);
    }
  };
  const typed = (client: CommitClient, pos: number, text: string) =>
    client.apply(insert(client.doc, pos, text).map((json) => Step.fromJSON(schema, json)));

  it("rebases its batch in flight once per read, not once per frame (#561)", () => {
    // 20,000 frames while a 3-step batch waits: about 0.2 s here, about 6 s when every frame
    // rebased the batch over all steps since its base. The room keeps them all for the rebase.
    const room = new BodyAuthority(start(), 0, { keep: 30_000 });
    const p = new CommitClient("p", start(), 0, { session: "t" });
    typed(p, 6, "Y");
    typed(p, 2, "Q");
    typed(p, 4, "R");
    const batch = p.send();
    // Only the client's time counts: the room's own checks per step (D2) are not what #561 is about.
    let spent = 0;
    const timed = <T>(f: () => T): T => {
      const began = performance.now();
      const out = f();
      spent += performance.now() - began;
      return out;
    };
    others(room, 20_000, (a) => expect(timed(() => p.receive(a))).toBe(true));
    const answer = batch && room.receive(batch);
    expect(answer && timed(() => p.answer(answer))).toBe(true);
    expect(spent).toBeLessThan(2000);
    expect(p.stats.mismatches).toBe(0);
    expect(p.doc.toJSON()).toEqual(room.doc.toJSON());
  });

  it("shows the same batch in flight whether read after every frame or once", () => {
    // Two rooms with the same history: one client is read after every frame, one only at the end.
    const run = (readEachFrame: boolean) => {
      const room = new BodyAuthority(start());
      const c = new CommitClient("p", start(), 0, { session: "t" });
      typed(c, 6, "Y");
      const batch = c.send();
      typed(c, 2, "Q");
      others(room, 200, (a) => {
        c.receive(a);
        if (readEachFrame) expect(c.doc.childCount).toBe(2);
      });
      const shown = c.doc.toJSON();
      const answer = batch && room.receive(batch);
      expect(answer && c.answer(answer)).toBe(true);
      const next = c.send();
      const last = next && room.receive(next);
      expect(last && c.answer(last)).toBe(true);
      expect(c.unconfirmed).toBe(0);
      expect(c.doc.toJSON()).toEqual(room.doc.toJSON());
      return { shown, stats: c.stats };
    };
    const eager = run(true);
    const lazy = run(false);
    expect(lazy.shown).toEqual(eager.shown);
    expect(lazy.stats).toEqual(eager.stats);
    expect(lazy.stats.mismatches).toBe(0);
  });

  it("restores its log after a restart, so clients catch up and retries are recognised", () => {
    const first = new BodyAuthority(start());
    const a = first.receive({
      version: 0,
      steps: insert(start(), 1, "X"),
      clientId: "a",
      batchId: "a1",
    });
    first.receive({ version: 1, steps: insert(first.doc, 7, "Y"), clientId: "b", batchId: "b1" });
    const log = (first.since(0) ?? []).map((c) => ({
      steps: [c.step.toJSON()],
      clientId: c.clientId,
      batchId: c.batchId,
    }));
    const again = new BodyAuthority(start());
    again.restore(log);
    expect(again.version).toBe(2);
    expect(again.doc.eq(first.doc)).toBe(true);
    expect(again.since(1)?.map((c) => c.batchId)).toEqual(["b1"]);
    const retry = again.receive({
      version: 0,
      steps: insert(start(), 1, "X"),
      clientId: "a",
      batchId: "a1",
    });
    expect(retry).toMatchObject({
      kind: "accepted",
      version: 0,
      steps: a.kind === "accepted" ? a.steps : [],
    });
    expect(again.version).toBe(2);
  });

  it("asks a client to resync when its version is too old or ahead", () => {
    const room = new BodyAuthority(start(), 0, { keep: 1 });
    room.receive({ version: 0, steps: insert(start(), 1, "X"), clientId: "a", batchId: "a1" });
    room.receive({ version: 1, steps: insert(room.doc, 1, "Y"), clientId: "a", batchId: "a2" });
    expect(room.receive({ version: 0, steps: [], clientId: "b", batchId: "b1" })).toMatchObject({
      kind: "resync",
      reason: "too_old",
    });
    expect(room.receive({ version: 9, steps: [], clientId: "b", batchId: "b2" })).toMatchObject({
      kind: "resync",
      reason: "ahead",
    });
  });
});

describe("§11a gates on the room core (a few seeds; nightly runs many)", () => {
  it.each([1, 2, 3, 4, 5, 6])("seed %i: 3 people and 1 agent converge with every gate", (seed) => {
    const report = runConvergence({ seed, lockFirstBlockFor: seed % 2 ? "p1" : undefined });
    expect(report.failures).toEqual([]);
    expect(report.stats.version).toBeGreaterThan(0);
  });

  it("a crowd: 10 people and 3 agents in three paragraphs", () => {
    const report = runConvergence({ seed: 7, people: 10, agents: 3, blocks: 3, ticks: 3000 });
    expect(report.failures).toEqual([]);
    expect(report.stats.rebased).toBeGreaterThan(0);
  });
});
