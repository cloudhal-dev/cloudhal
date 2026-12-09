/**
 * RFC-0058 phase D2: the production body authority. Refusal is a suffix (schema, profile, size,
 * policy), the policy hook sees the actor and the blocks, refusal streaks are served first,
 * answers are remembered per client, and checkpoints keep untouched bytes with each block's
 * provenance from its last step.
 */
import type { Actor, BodyBlock } from "@cloudhal/core-contracts";
import { Node as PMNode } from "@tiptap/pm/model";
import { AttrStep, type Step, Transform } from "@tiptap/pm/transform";
import { describe, expect, it } from "vitest";
import {
  BodyAuthority,
  bodyCodec,
  bodySchema,
  loadBodyAuthority,
  type PolicyInput,
  REFUSAL_STREAK,
  type StepBatch,
  splitMarkdown,
  withBlockIds,
} from "../src/body-doc/index.ts";

const codec = bodyCodec();
const schema = bodySchema();
const ids = (n: number) => Array.from({ length: n }, (_, i) => `blk_${String(i).padStart(8, "0")}`);
const ADA: Actor = { kind: "human", id: "usr_ada00001" };
const BEA: Actor = { kind: "human", id: "usr_bea00001" };
const BOT: Actor = { kind: "agent", id: "agt_bot00001" };

function docOf(markdown: string, blockIds?: string[]): PMNode {
  const loaded = codec.load(markdown);
  return PMNode.fromJSON(schema, blockIds ? withBlockIds(loaded.doc, blockIds) : loaded.doc);
}

const json = (steps: readonly Step[]) => steps.map((s) => s.toJSON());
let n = 0;
const batch = (version: number, steps: readonly Step[], clientId = "a"): StepBatch => ({
  version,
  steps: json(steps),
  clientId,
  batchId: `${clientId}:t:${++n}`,
});
const typing = (doc: PMNode, pos: number, text: string) =>
  new Transform(doc).insert(pos, schema.text(text)).steps;

describe("refusal is a suffix", () => {
  const start = () => docOf("abc\n\ndef\n", ids(2));

  it("a step that breaks the schema refuses itself and the rest of its batch", () => {
    const room = new BodyAuthority(start());
    const ok = typing(room.doc, 1, "X");
    const bad = new AttrStep(0, "blockId", "not an id");
    const after = typing(ok[0]?.apply(room.doc).doc as PMNode, 6, "Y");
    const answer = room.receive(batch(0, [...ok, bad, ...after]));
    expect(answer).toMatchObject({ kind: "accepted", refused: 2, code: "schema" });
    expect(answer.kind === "accepted" && answer.steps).toHaveLength(1);
    expect(room.doc.textContent).toBe("Xabcdef");
    // A heading level the editor does not offer is the schema's too.
    const h = docOf("# Title\n", ids(1));
    const heading = new BodyAuthority(h);
    expect(heading.receive(batch(0, [new AttrStep(0, "level", 9)]))).toMatchObject({
      refused: 1,
      code: "schema",
    });
  });

  it("a step that breaks the profile is refused: a block that would split, a link off the list", () => {
    const room = new BodyAuthority(start());
    const split = typing(room.doc, 2, "\n\n# not a heading");
    expect(room.receive(batch(0, split))).toMatchObject({ refused: 1, code: "profile" });
    const link = schema.marks.link?.create({ href: "javascript:alert(1)" });
    const tr = new Transform(room.doc).addMark(1, 3, link as never);
    expect(room.receive(batch(0, tr.steps))).toMatchObject({ refused: 1, code: "profile" });
    const asset = schema.marks.link?.create({ href: "asset:ast_12345678" });
    const fine = new Transform(room.doc).addMark(1, 3, asset as never);
    expect(room.receive(batch(0, fine.steps))).toMatchObject({ refused: 0, version: 0 });
    // One line is never two blocks, whatever it says.
    for (const line of ["# a", "- a", "| a | b |", "<div>", "[a]: b", "> q", "1. x", "***"])
      expect(splitMarkdown(line).units.length).toBeLessThanOrEqual(1);
  });

  it("growth past the size limit is refused; a body over it can still shrink", () => {
    const room = new BodyAuthority(start(), 0, { limits: { chars: 12 } });
    const grow = typing(room.doc, 1, "0123456789");
    expect(room.receive(batch(0, grow))).toMatchObject({ refused: 1, code: "too_large" });
    const small = typing(room.doc, 1, "12");
    expect(room.receive(batch(0, small))).toMatchObject({ refused: 0 });
    const over = new BodyAuthority(docOf("a long first block\n\nsecond\n", ids(2)), 0, {
      limits: { chars: 5 },
    });
    const shrink = new Transform(over.doc).delete(1, 6).steps;
    expect(over.receive(batch(0, shrink))).toMatchObject({ refused: 0 });
    const blocks = new BodyAuthority(start(), 0, { limits: { blocks: 2 } });
    const third = new Transform(blocks.doc).insert(
      blocks.doc.content.size,
      schema.nodes.paragraph?.create(null, schema.text("z")) as PMNode,
    ).steps;
    expect(blocks.receive(batch(0, third))).toMatchObject({ refused: 1, code: "too_large" });
  });

  it("more than 1,000 steps: the rest is refused as too large", () => {
    const room = new BodyAuthority(start());
    const tr = new Transform(room.doc);
    for (let i = 0; i < 1003; i++) tr.insert(1, schema.text("x"));
    const answer = room.receive(batch(0, tr.steps));
    expect(answer).toMatchObject({ refused: 3, code: "too_large" });
    expect(room.version).toBe(1000);
  });
});

describe("the policy hook", () => {
  it("is asked once per batch with the actor, the steps' blocks and the ids they touch", () => {
    const asked: PolicyInput[] = [];
    const room = new BodyAuthority(docOf("abc\n\ndef\n", ids(2)), 0, {
      policy: (input) => {
        asked.push(input);
        const from = input.steps.findIndex((s) => s.blocks.ids.includes("blk_00000001"));
        return from === -1 ? { ok: true } : { ok: false, code: "forbidden", from };
      },
    });
    const tr = new Transform(room.doc)
      .insert(1, schema.text("1"))
      .insert(7, schema.text("2"))
      .insert(2, schema.text("3"));
    const answer = room.receive(batch(0, tr.steps), { actor: ADA });
    expect(answer).toMatchObject({ refused: 2, code: "forbidden" });
    expect(answer.kind === "accepted" && answer.steps).toHaveLength(1);
    expect(asked).toHaveLength(1);
    expect(asked[0]?.actor).toEqual(ADA);
    expect(asked[0]?.ids).toEqual(["blk_00000000", "blk_00000001"]);
    expect(asked[0]?.steps.map((s) => s.blocks.indexes)).toEqual([[0], [1], [0]]);
    expect(asked[0]?.fresh).toBe(false);
    // A refusal with no `from` refuses the whole batch, with `refused` when it gives no code.
    const whole = new BodyAuthority(docOf("abc\n", ids(1)), 0, { policy: () => ({ ok: false }) });
    const r = whole.receive(batch(0, typing(whole.doc, 1, "x")));
    expect(r).toMatchObject({ kind: "accepted", steps: [], refused: 1, code: "refused" });
  });

  it("sees new blocks as fresh, and never runs on an outside write", () => {
    const seen: boolean[] = [];
    const room = new BodyAuthority(docOf("abc\n", ids(1)), 0, {
      policy: ({ fresh }) => {
        seen.push(fresh);
        return { ok: false, code: "forbidden" };
      },
    });
    const para = schema.nodes.paragraph?.create(null, schema.text("new")) as PMNode;
    const steps = new Transform(room.doc).insert(room.doc.content.size, para).steps;
    expect(room.receive(batch(0, steps))).toMatchObject({ refused: 1 });
    expect(seen).toEqual([true]);
    expect(room.receive(batch(0, steps), { actor: BEA, external: true })).toMatchObject({
      refused: 0,
    });
    expect(seen).toEqual([true]);
  });
});

describe("fairness and remembered answers", () => {
  it("serves a client with three refusals in a row first, until a batch of it goes through", () => {
    const room = new BodyAuthority(docOf("abc\n\ndef\n", ids(2)), 0, {
      policy: ({ batch: b }) => (b.clientId === "slow" && locked ? { ok: false } : { ok: true }),
    });
    let locked = true;
    for (let i = 0; i < REFUSAL_STREAK; i++)
      room.receive(batch(room.version, typing(room.doc, 1, "s"), "slow"));
    expect(room.streak("slow")).toBe(REFUSAL_STREAK);
    locked = false;
    const waiting = [
      { batch: batch(room.version, typing(room.doc, 6, "f"), "fast"), actor: ADA },
      { batch: batch(room.version, typing(room.doc, 1, "s"), "slow"), actor: BEA },
    ];
    const served = room.receiveMany(waiting);
    expect(served.map((s) => s.batch.clientId)).toEqual(["slow", "fast"]);
    expect(served[0]?.answer).toMatchObject({ version: 0, refused: 0 });
    expect(room.streak("slow")).toBe(0);
    const again = room.receiveMany([
      { batch: batch(room.version, typing(room.doc, 6, "f"), "fast") },
      { batch: batch(room.version, typing(room.doc, 1, "s"), "slow") },
    ]);
    expect(again.map((s) => s.batch.clientId)).toEqual(["fast", "slow"]);
  });

  it("answers a repeated batch the same way, per client, and forgets the oldest past its bound", () => {
    const room = new BodyAuthority(docOf("abc\n", ids(1)), 0, { answers: 2 });
    const b1 = batch(0, typing(room.doc, 1, "x"), "p");
    const first = room.receive(b1);
    expect(room.receive(b1)).toBe(first);
    // Another client naming the same batch id is not given p's answer.
    const other = room.receive({ ...b1, version: room.version, clientId: "q" });
    expect(other).not.toBe(first);
    expect(other).toMatchObject({ clientId: "q", version: 1 });
    room.receive(batch(room.version, typing(room.doc, 1, "y"), "p"));
    expect(room.receive(b1)).not.toBe(first);
  });
});

describe("checkpoints", () => {
  const STORED = [
    "* one",
    "* two",
    "",
    "Plain *words* here.",
    "",
    "|a|b|",
    "|-|-|",
    "|1|2|",
    "",
    "Last.",
    "",
  ].join("\n");
  const index = (): BodyBlock[] =>
    ids(4).map((id) => ({
      id,
      hash: "0".repeat(64),
      by: BOT,
      via: "mcp",
      at: "2026-12-01T00:00:00.000Z",
    }));

  it("keeps untouched blocks' bytes and stored provenance; changed blocks are the actor's", () => {
    let clock = 0;
    const room = loadBodyAuthority({
      markdown: STORED,
      blocks: index(),
      now: () => `2026-12-09T10:00:0${clock++}.000Z`,
    });
    expect(room.checkpoint().markdown).toBe(STORED);
    const pos = (i: number) => {
      let p = 0;
      for (let k = 0; k < i; k++) p += room.doc.child(k).nodeSize;
      return p;
    };
    room.receive(batch(0, typing(room.doc, pos(1) + 1, "Very ")), { actor: ADA });
    room.receive(batch(room.version, typing(room.doc, pos(3) + 1, "The ")), { actor: BEA });
    room.receive(batch(room.version, typing(room.doc, pos(3) + 1, "!")), { actor: ADA });
    const cp = room.checkpoint();
    expect(cp.version).toBe(3);
    // The list and the table keep their stored bytes (the codec writes `- one` and `| a | b |`).
    expect(cp.markdown.startsWith("* one\n* two\n\n")).toBe(true);
    expect(cp.markdown).toContain("\n\n|a|b|\n|-|-|\n|1|2|\n\n");
    expect(cp.markdown).toContain("Very Plain");
    expect(cp.markdown.endsWith("!The Last.\n")).toBe(true);
    expect(cp.blocks?.map((b) => [b.id, b.via, b.by?.id, b.at])).toEqual([
      ["blk_00000000", "mcp", BOT.id, "2026-12-01T00:00:00.000Z"],
      ["blk_00000001", "live", ADA.id, "2026-12-09T10:00:00.000Z"],
      ["blk_00000002", "mcp", BOT.id, "2026-12-01T00:00:00.000Z"],
      ["blk_00000003", "live", ADA.id, "2026-12-09T10:00:02.000Z"],
    ]);
    for (const b of cp.blocks ?? []) expect(cp.markdown).toContain(b.markdown);
    // The next checkpoint compares against this one: nothing changed, nothing rewritten.
    expect(room.checkpoint().markdown).toBe(cp.markdown);
  });

  it("gives new blocks and second copies of an id no id; restored steps keep their actors", () => {
    const room = loadBodyAuthority({ markdown: "abc\n", blocks: index().slice(0, 1) });
    const copy = room.doc.child(0);
    const para = schema.nodes.paragraph?.create(null, schema.text("new")) as PMNode;
    const steps = new Transform(room.doc).insert(room.doc.content.size, para).insert(0, copy).steps;
    room.receive(batch(0, steps), { actor: ADA });
    const cp = room.checkpoint();
    expect(cp.blocks?.map((b) => b.id)).toEqual(["blk_00000000", null, null]);
    const log = (room.since(0) ?? []).map((c) => ({
      steps: [c.step.toJSON()],
      clientId: c.clientId,
      batchId: c.batchId,
      ...(c.actor ? { actor: c.actor } : {}),
      at: "2026-12-09T11:00:00.000Z",
    }));
    const again = loadBodyAuthority({ markdown: "abc\n", blocks: index().slice(0, 1) });
    again.restore(log);
    expect(again.doc.eq(room.doc)).toBe(true);
    expect(again.checkpoint().blocks?.map((b) => [b.by?.id, b.at])).toEqual([
      [ADA.id, "2026-12-09T11:00:00.000Z"],
      [BOT.id, "2026-12-01T00:00:00.000Z"],
      [ADA.id, "2026-12-09T11:00:00.000Z"],
    ]);
  });
});
