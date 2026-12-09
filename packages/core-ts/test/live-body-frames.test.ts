/**
 * RFC-0058 phase D1: the `live-frame` contract's body frames against what the collab core really
 * makes. Steps from real transforms (every step type prosemirror-transform registers), a body as a
 * document, and the authority's answers as `accepted`, `bodySteps` and `rejected {resync}` all pass
 * the precompiled validator. A client's `steps` frame is read, and no room acts on it yet; a
 * store write through `via: "live"` (the room's own checkpoint) is never told back to a room.
 */
import { isValid } from "@cloudhal/core-contracts";
import { Node as PMNode, type Schema } from "@tiptap/pm/model";
import {
  AddNodeMarkStep,
  DocAttrStep,
  RemoveNodeMarkStep,
  type Step,
  Transform,
} from "@tiptap/pm/transform";
import { describe, expect, it, vi } from "vitest";
import {
  BodyAuthority,
  bodyExtensions,
  bodySchema,
  createMarkdownCodec,
  withBlockIds,
} from "../src/body-doc/index.ts";
import { isEditFrame, parseClientFrame } from "../src/live/index.ts";
import { LiveNotifier } from "../src/store/live-notify.ts";
import { block, clock, person, presenceFrame, room } from "./live-fixtures.ts";

const codec = createMarkdownCodec(bodyExtensions());
const schema: Schema = bodySchema();
const IDS = ["blk_7Hq2LmN9", "blk_3Kd8PqR2", "blk_9Wx4TzB6", "blk_4Rt6YuI8", "blk_2Df5GhJ7"];
const BODY = [
  "# Spring menu",
  "",
  "Book a table for **two**, or [call us](https://example.com/call).",
  "",
  "- soup",
  "- bread",
  "",
  "| dish | price |",
  "| --- | --- |",
  "| soup | 6 |",
  "",
  '::callout{tone="info" title="Note"}',
  "",
].join("\n");

function body(): PMNode {
  return PMNode.fromJSON(schema, withBlockIds(codec.load(BODY).doc, IDS));
}

const frame = (data: unknown) => isValid("live-frame", data);
const stepsFrame = (steps: unknown[], version = 0, n = 1) => ({
  schemaVersion: 1,
  kind: "steps",
  version,
  steps,
  clientId: "studio-7f3a",
  batchId: `studio-7f3a:a1b2c3d4e5f6:${n}`,
});

/** One transform touching text, marks, structure and attributes. */
function edits(doc: PMNode): Step[] {
  const tr = new Transform(doc);
  tr.insert(31, schema.text("four or "));
  tr.addMark(14, 18, schema.marks.italic?.create() as never);
  tr.removeMark(0, tr.doc.content.size, schema.marks.bold as never);
  tr.split(31, 1, [{ type: schema.nodes.paragraph as never, attrs: { blockId: null } }]);
  tr.setNodeMarkup(0, undefined, { ...doc.child(0).attrs, level: 2 });
  tr.setNodeAttribute(0, "level", 3);
  tr.wrap(tr.doc.resolve(15).blockRange() as never, [{ type: schema.nodes.blockquote as never }]);
  tr.delete(1, 8);
  return tr.steps;
}

describe("the body frames match the collab core (RFC-0058 D1)", () => {
  it("a batch of real steps, of every registered step type, is a steps frame", () => {
    const doc = body();
    const link = schema.marks.link?.create({ href: "https://example.com" }) as never;
    const json = [
      ...edits(doc),
      new AddNodeMarkStep(1, link),
      new RemoveNodeMarkStep(1, link),
      new DocAttrStep("lang", null),
    ].map((s) => s.toJSON());
    expect(new Set(json.map((s) => s.stepType))).toEqual(
      new Set([
        "replace",
        "replaceAround",
        "addMark",
        "removeMark",
        "addNodeMark",
        "removeNodeMark",
        "attr",
        "docAttr",
      ]),
    );
    const steps = stepsFrame(json, 4);
    expect(frame(steps)).toBe(true);
    const parsed = parseClientFrame(JSON.stringify(steps));
    expect(parsed).toEqual({ ok: true, frame: steps });
    expect(parsed.ok && isEditFrame(parsed.frame)).toBe(true);
  });

  it("a body document is welcome's body", () => {
    const doc = body().toJSON();
    expect(
      frame({ schemaVersion: 1, kind: "welcome", seq: 0, presence: [], body: { version: 0, doc } }),
    ).toBe(true);
    expect(
      frame({ schemaVersion: 1, kind: "welcome", seq: 3, presence: [], body: { version: 9 } }),
    ).toBe(true);
  });

  it("the authority's answers are accepted, bodySteps and rejected frames", () => {
    let refuse = false;
    const authority = new BodyAuthority(body(), 0, {
      policy: () => (refuse ? { ok: false } : { ok: true }),
    });
    const ada = person("user_01HZX9AA11");
    // Bea commits first; Ada's batch, made on version 0, is rebased over it.
    const bea = new Transform(authority.doc).insert(14, schema.text("Please ")).steps;
    const first = authority.receive({
      version: 0,
      steps: bea.map((s) => s.toJSON()),
      clientId: "studio-2c9e",
      batchId: "studio-2c9e:0f1e2d3c4b5a:1",
    });
    const mine = edits(body()).map((s) => s.toJSON());
    const answer = authority.receive({ ...stepsFrame(mine, 0, 2) });
    expect(answer.kind).toBe("accepted");
    for (const [i, a] of [first, answer].entries()) {
      if (a.kind !== "accepted") throw new Error("not accepted");
      const { kind: _, ...rest } = a;
      expect(frame({ schemaVersion: 1, kind: "accepted", seq: 10 + i, ...rest })).toBe(true);
      expect(
        frame({
          schemaVersion: 1,
          kind: "bodySteps",
          seq: 20 + i,
          version: a.version,
          steps: a.steps,
          actor: ada,
          clientId: a.clientId,
          batchId: a.batchId,
        }),
      ).toBe(true);
    }
    // A check refuses the batch whole: an accepted frame with no steps.
    refuse = true;
    const refused = authority.receive(stepsFrame(mine.slice(0, 2), authority.version, 3));
    expect(refused).toMatchObject({ kind: "accepted", steps: [], refused: 2, code: "refused" });
    const { kind: _, ...rest } = refused;
    expect(frame({ schemaVersion: 1, kind: "accepted", seq: 30, ...rest })).toBe(true);
    // A batch from a version the room does not know: resync.
    const ahead = authority.receive(stepsFrame(mine, authority.version + 5, 4));
    expect(ahead).toMatchObject({ kind: "resync", reason: "ahead" });
    if (ahead.kind !== "resync") throw new Error("not resync");
    const rejected = {
      schemaVersion: 1,
      kind: "rejected",
      seq: 31,
      code: "resync",
      issues: [{ code: ahead.reason }],
      batchId: "studio-7f3a:a1b2c3d4e5f6:4",
    };
    expect(frame(rejected)).toBe(true);
  });

  it("refuses an oversized batch and a step outside the contract", () => {
    const one = {
      stepType: "replace",
      from: 14,
      to: 14,
      slice: { content: [{ type: "text", text: "a" }] },
    };
    const tooMany = stepsFrame(Array.from({ length: 1001 }, () => one));
    expect(parseClientFrame(tooMany)).toEqual({ ok: false, problem: "invalid_frame" });
    const big = { ...one, slice: { content: [{ type: "text", text: "x".repeat(300_000) }] } };
    expect(parseClientFrame(JSON.stringify(stepsFrame([big])))).toEqual({
      ok: false,
      problem: "too_large",
    });
    for (const step of [
      { ...one, stepType: "replaceText" },
      { ...one, actor: person("user_01HZX9AA11") },
      { stepType: "attr", pos: 0, attr: "level" },
    ])
      expect(parseClientFrame(stepsFrame([step]))).toEqual({ ok: false, problem: "invalid_frame" });
  });
});

describe("PresenceRoom and phase D frames", () => {
  it("answers steps not_yet and reads a presence viewport, changing nothing else", () => {
    const r = room(clock());
    r.join("c1", person("user_01HZX9AA11"));
    r.flush();
    const steps = stepsFrame(edits(body()).map((s) => s.toJSON()));
    expect(r.receive("c1", steps)).toEqual({ ok: false, problem: "not_yet" });
    const viewport = { from: IDS[0], to: IDS[2] };
    const presence = { ...presenceFrame(block(IDS[1] as string)), viewport };
    expect(r.receive("c1", presence)).toEqual({ ok: true });
    const { frames } = r.flush();
    expect(frames.every((f) => !JSON.stringify(f).includes("viewport"))).toBe(true);
    expect(r.receive("c1", { ...presence, viewport: { from: 0, to: 2 } })).toEqual({
      ok: false,
      problem: "invalid_frame",
    });
  });
});

describe("BodyBlock.via live (RFC-0058 D1)", () => {
  it("a room's own checkpoint is not told back to a room; other writes are", async () => {
    const observer = { beforeWrite: vi.fn(async () => true), nodeChanged: vi.fn(async () => []) };
    const notifier = new LiveNotifier(observer);
    const page = { siteId: "site_01HZX8K3Q9", id: "page_01J0CD34EF", rev: 3 } as never;
    const actor = person("user_01HZX9AA11");
    await notifier.around("page", page, { writer: { actor, via: "live" } }, async () => page);
    expect(observer.beforeWrite).not.toHaveBeenCalled();
    expect(observer.nodeChanged).not.toHaveBeenCalled();
    await notifier.around("page", page, { writer: { actor, via: "studio" } }, async () => page);
    expect(observer.nodeChanged).toHaveBeenCalledWith(expect.objectContaining({ via: "studio" }));
  });
});
