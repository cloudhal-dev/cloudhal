/**
 * RFC-0058 D3: a live body in a room's log, as a Durable Object runs it (`log` durability over an
 * op log in its storage, here in memory). Two clients' batches commit in order, a stale one
 * rebased once; a checkpoint writes the body back with `via: "live"`, audit rows and `saved`; a
 * refused suffix is reported to its sender only; a room rebuilt from its storage commits its
 * logged batches again on the document it kept; a refused checkpoint keeps the document.
 * D4: an agent's `edit_body` beside a person typing, checked against the room's block hashes,
 * named by the ids `read` shows, logged as its batch and applied again after an eviction.
 */
import type {
  ContentEntry,
  LiveAcceptedFrame,
  LiveActor,
  LiveBodyStepsFrame,
  LiveStepsFrame,
} from "@cloudhal/core-contracts";
import { isValid } from "@cloudhal/core-contracts";
import {
  InvariantError,
  SiteGraphStore,
  type SiteGraphStoreOptions,
  seedStarterSite,
} from "@cloudhal/core-ts";
import {
  bodySchema,
  CommitClient,
  type StepBatch,
  stepsFromJSON,
} from "@cloudhal/core-ts/body-doc";
import type { RoomWriteRequest } from "@cloudhal/core-ts/live";
import { Coordination, PresenceRoom } from "@cloudhal/core-ts/live";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  bodyFrameReaches,
  bodyFrames,
  bodyHello,
  type NumberedBodyFrame,
  type OpLogStorage,
  RoomWrites,
  readyBody,
  stepsInRoom,
  writeInRoom,
} from "../src/live-room.ts";
import { memoryLog } from "./live-room-fixture.ts";

const person = (id: string, name: string): LiveActor => ({
  kind: "human",
  id,
  name,
  color: "#2f6fdb",
  client: "studio",
});
const ADA = person("user_roombody01", "Ada");
const BEA = person("user_roombody02", "Bea");
const BOT: LiveActor = {
  kind: "agent",
  id: "agt_roombody01",
  name: "Bot",
  color: "#77aa33",
  client: "mcp",
};
const schema = bodySchema();
type Doc = ReturnType<typeof schema.nodeFromJSON>;

/** A step that inserts `content` (JSON nodes) at `pos`. */
const insert = (pos: number, content: unknown[]) =>
  stepsFromJSON([{ stepType: "replace", from: pos, to: pos, slice: { content } }]);
const typing = (pos: number, text: string) => insert(pos, [{ type: "text", text }]);

describe("a live body in a room's log (D3)", () => {
  let sql: BetterSqlite3Driver;
  let options: SiteGraphStoreOptions;
  let store: SiteGraphStore;
  let entry: ContentEntry;
  let skew = 0;
  const now = () => 1_800_000_000_000 + skew;

  beforeEach(async () => {
    sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    options = { sql, blobs: new MemoryBlobStore() };
    store = new SiteGraphStore(options);
    const siteId = (await seedStarterSite(store, { name: "Bodies", slug: "bodies" })).id;
    const dee = { kind: "human" as const, id: "user_roombody09", name: "Dee" };
    entry = await store.createContentEntry(
      {
        siteId,
        collection: "posts",
        slug: "bodies",
        locale: "en",
        status: "draft",
        title: "Bodies",
        body: { format: "markdown", value: "One.\n\nTwo.\n" },
        fields: {},
        tags: [],
        author: dee,
      },
      { writer: { actor: dee, via: "studio" } },
    );
    skew = 0;
  });

  /** A Durable Object's room over `storage`, and its people. */
  function room(storage: OpLogStorage) {
    const node = { kind: "entry" as const, id: entry.id };
    const presence = new PresenceRoom({ siteId: entry.siteId, node, now });
    const coord = new Coordination({
      siteId: entry.siteId,
      node,
      now,
      nextSeq: () => presence.nextSeq(),
    });
    const writes = new RoomWrites({
      siteId: entry.siteId,
      node,
      store: options,
      storage,
      durability: "log",
      now,
      wake: () => {},
    });
    const side = { room: presence, coord, writes, at: { siteId: entry.siteId, node } };
    const sender = (actor: LiveActor, connId: string) => ({
      actor,
      connId,
      access: "edit" as const,
      coordination: true,
      bodies: true,
      formsWrite: false,
    });
    const send = (actor: LiveActor, connId: string, batch: StepBatch) =>
      stepsInRoom(side, sender(actor, connId), {
        schemaVersion: 1,
        kind: "steps",
        ...batch,
      } as LiveStepsFrame);
    // Every frame the room sends is a valid live frame.
    const frames = () => {
      const out = bodyFrames(writes, () => presence.nextSeq());
      for (const f of out)
        expect(isValid("live-frame", f.frame), JSON.stringify(f.frame)).toBe(true);
      return out;
    };
    let n = 0;
    /** An agent's `edit_body` with `ops`, through the room as the MCP server sends it. */
    const agentEdit = (ops: unknown[], rev = entry.rev) => {
      const request: RoomWriteRequest = {
        requestId: `rw_roombody_${++n}_000000000`,
        actor: BOT,
        writer: { actor: { kind: "agent", id: BOT.id, name: "Bot" }, scopes: ["*"] },
        client: "mcp test",
        tool: "edit_body",
        args: { siteId: entry.siteId, entryId: entry.id, rev, ops },
        formsWrite: false,
        at: { siteId: entry.siteId, node },
        touch: { call: { tool: "edit_body", ops: ops.length } },
      };
      return writeInRoom(side, request);
    };
    return { side, writes, coord, send, frames, sender, agentEdit };
  }

  /** A client opened from the room's `welcome`. */
  function client(writes: RoomWrites, id: string) {
    const hello = bodyHello(writes, { schemaVersion: 1, kind: "hello", lastSeq: 0 }, () => 1);
    const body = hello.body;
    if (!body?.doc) throw new Error("no body in the welcome");
    const welcome = { schemaVersion: 1, kind: "welcome", seq: 1, presence: [], body };
    expect(isValid("live-frame", welcome)).toBe(true);
    return new CommitClient(id, schema.nodeFromJSON(body.doc), body.version);
  }

  /** Hands each connection its frames. */
  function deliver(frames: NumberedBodyFrame[], clients: Record<string, CommitClient>) {
    for (const routed of frames)
      for (const [connId, c] of Object.entries(clients)) {
        if (!bodyFrameReaches(routed, connId)) continue;
        const f = routed.frame;
        if (f.kind === "accepted") {
          const { kind: _kind, seq: _seq, ...answer } = f as LiveAcceptedFrame;
          c.answer({ kind: "accepted", refused: 0, ...answer } as never);
        } else if (f.kind === "bodySteps") {
          const b = f as LiveBodyStepsFrame;
          c.receive({
            version: b.version,
            steps: b.steps,
            clientId: b.clientId ?? "room",
            batchId: b.batchId ?? `seq:${b.seq}`,
          });
        }
      }
  }

  const stored = async () => (await store.getContentEntry(entry.id)) as ContentEntry;

  it("commits two clients' batches, a stale one rebased once, and checkpoints them as live", async () => {
    const { writes, send, frames, sender } = room(memoryLog().storage);
    expect(await readyBody(writes, sender(ADA, "a"))).toBe(true);
    const a = client(writes, "ca");
    const b = client(writes, "cb");
    a.apply(typing(1, "A"));
    b.apply(typing(10, "B"));
    const batchA = a.send() as StepBatch;
    const batchB = b.send() as StepBatch;
    expect(await send(ADA, "a", batchA)).toBeUndefined();
    // Bea's batch was made on the version before Ada's: the room rebases it once.
    expect(await send(BEA, "b", batchB)).toBeUndefined();
    const out = frames();
    expect(out.map((f) => [f.frame.kind, f.to ?? `!${f.except}`])).toEqual([
      ["accepted", "a"],
      ["bodySteps", "!a"],
      ["accepted", "b"],
      ["bodySteps", "!b"],
    ]);
    // A batch's `accepted` and the others' `bodySteps` share a seq.
    expect(out[0]?.frame.seq).toBe(out[1]?.frame.seq);
    expect(out[2]?.frame.seq).toBe(out[3]?.frame.seq);
    deliver(out, { a, b });
    expect(a.doc.toJSON()).toEqual(b.doc.toJSON());
    expect(a.doc.textContent).toBe("AOne.TwoB.");
    // The log is written, then a checkpoint after 2 s of quiet: one CAS, the body as edited.
    skew += 300;
    await writes.tick();
    expect((await stored()).rev).toBe(entry.rev);
    skew += 2_000;
    await writes.tick();
    const saved = await stored();
    expect(saved.body.value).toBe("AOne.\n\nTwoB.\n");
    if (saved.body.format !== "markdown") throw new Error("markdown");
    expect(saved.body.blocks?.map((blk) => blk.via)).toEqual(["live", "live"]);
    expect(saved.body.blocks?.map((blk) => blk.by?.id)).toEqual([ADA.id, BEA.id]);
    // The stored ids are the ones the room gave its blocks.
    if (entry.body.format !== "markdown") throw new Error("markdown");
    expect(saved.body.blocks?.map((blk) => blk.id)).toEqual(entry.body.blocks?.map((x) => x.id));
    const rows = await sql.all<{ actor_id: string; channel: string; tool: string }>(
      "SELECT actor_id, channel, tool FROM audit WHERE node_id = ? AND seq IS NOT NULL ORDER BY id",
      [entry.id],
    );
    expect(rows.filter((r) => r.tool === "body_steps")).toEqual([
      { actor_id: ADA.id, channel: "studio", tool: "body_steps" },
      { actor_id: BEA.id, channel: "studio", tool: "body_steps" },
    ]);
    const notices = frames().filter((f) => f.frame.kind === "notice");
    expect(notices.map((f) => f.frame)).toEqual([
      expect.objectContaining({ code: "saved", version: writes.body.version }),
    ]);
  });

  it("applies an agent's edit_body beside a person typing in another paragraph (D4)", async () => {
    const { writes, send, frames, sender, agentEdit } = room(memoryLog().storage);
    await readyBody(writes, sender(ADA, "a"));
    const a = client(writes, "ca");
    a.apply(typing(1, "A"));
    await send(ADA, "a", a.send() as StepBatch);
    deliver(frames(), { a });
    if (entry.body.format !== "markdown") throw new Error("markdown");
    const [one, two] = entry.body.blocks ?? [];
    if (!one || !two) throw new Error("no blocks");
    // Ada's typing changed the first block: the hash the agent read before is stale.
    const stale = await agentEdit([
      { op: "replace", block: one.id, ifHash: one.hash, markdown: "Uno." },
    ]);
    expect(stale).toMatchObject({ status: "refused", error: { code: "conflict" } });
    // The second block is as the agent read it: the edit applies, as steps everyone hears.
    const call = agentEdit([{ op: "replace", block: two.id, ifHash: two.hash, markdown: "Dos." }]);
    // On `log` durability the call is answered once its op is in the log.
    skew += 300;
    await writes.tick();
    const answer = await call;
    expect(answer).toMatchObject({
      status: "applied",
      pending: true,
      result: { rev: entry.rev, changed: [two.id], added: [], removed: [] },
    });
    const out = frames();
    expect(out.map((f) => [f.frame.kind, f.to ?? `!${f.except ?? ""}`])).toEqual([
      ["bodySteps", "!"],
    ]);
    expect(out[0]?.frame).toMatchObject({ actor: { id: BOT.id } });
    deliver(out, { a });
    // Ada goes on typing on the document with the agent's edit in it.
    a.apply(typing(1, "!"));
    await send(ADA, "a", a.send() as StepBatch);
    deliver(frames(), { a });
    expect(a.doc.textContent).toBe("!AOne.Dos.");
    // What an agent reads now is the room's document.
    const read = await writes.body.read();
    expect(read).toMatchObject({ rev: entry.rev, markdown: "!AOne.\n\nDos.\n" });
    expect(read?.blocks.map((b) => b.id)).toEqual([one.id, two.id]);
    skew += 2_500;
    await writes.tick();
    const saved = await stored();
    expect(saved.body.value).toBe("!AOne.\n\nDos.\n");
    if (saved.body.format !== "markdown") throw new Error("markdown");
    expect(saved.body.blocks?.map((b) => [b.id, b.by?.id])).toEqual([
      [one.id, ADA.id],
      [two.id, BOT.id],
    ]);
    const rows = await sql.all<{ actor_id: string; channel: string; tool: string }>(
      "SELECT actor_id, channel, tool FROM audit WHERE node_id = ? AND seq IS NOT NULL ORDER BY seq",
      [entry.id],
    );
    expect(rows).toEqual([
      { actor_id: ADA.id, channel: "studio", tool: "body_steps" },
      { actor_id: BOT.id, channel: "mcp", tool: "edit_body" },
      { actor_id: ADA.id, channel: "studio", tool: "body_steps" },
    ]);
  });

  it("lets an agent name a paragraph people made by the id it read, and applies it again after an eviction (D4)", async () => {
    const log = memoryLog();
    const first = room(log.storage);
    await readyBody(first.writes, first.sender(ADA, "a"));
    const a = client(first.writes, "ca");
    // Ada makes a third paragraph: it has no id until a checkpoint.
    const end = (a.doc as Doc).content.size;
    a.apply(insert(end, [{ type: "paragraph", content: [{ type: "text", text: "Three." }] }]));
    await first.send(ADA, "a", a.send() as StepBatch);
    deliver(first.frames(), { a });
    const read = await first.writes.body.read();
    const made = read?.blocks[2];
    if (!made) throw new Error("no third block");
    expect(made.id).toMatch(/^blk_v/);
    const call = first.agentEdit([
      { op: "replace", block: made.id, ifHash: made.hash, markdown: "Tres." },
      { op: "insert", after: made.id, markdown: "Four." },
    ]);
    // The log is written; the room goes before its checkpoint.
    skew += 300;
    await first.writes.tick();
    const answer = await call;
    expect(answer).toMatchObject({ status: "applied", result: { changed: [made.id] } });
    if (answer.status !== "applied") throw new Error(answer.status);
    const added = answer.result.added as string[];
    expect(added).toHaveLength(1);
    skew += 1_000;
    const second = room(log.storage);
    await second.writes.tick();
    expect(await readyBody(second.writes, second.sender(ADA, "a"))).toBe(true);
    expect((await second.writes.body.read())?.markdown).toBe("One.\n\nTwo.\n\nTres.\n\nFour.\n");
    skew += 2_500;
    await second.writes.tick();
    const saved = await stored();
    expect(saved.body.value).toBe("One.\n\nTwo.\n\nTres.\n\nFour.\n");
    if (saved.body.format !== "markdown") throw new Error("markdown");
    expect(saved.body.blocks?.slice(2).map((b) => b.id)).toEqual([made.id, added[0]]);
  });

  it("refuses what the agent's per-op checks refuse, whole, with the store's code (D4)", async () => {
    const { writes, frames, sender, agentEdit } = room(memoryLog().storage);
    await readyBody(writes, sender(ADA, "a"));
    frames();
    const before = writes.body.version;
    const answer = await agentEdit([
      { op: "insert", after: null, markdown: "Zero." },
      { op: "insert", after: null, markdown: "::nope{}" },
    ]);
    expect(answer).toMatchObject({ status: "refused", error: { code: "unknown_component" } });
    expect(writes.body.version).toBe(before);
    expect(frames()).toEqual([]);
  });

  it("refuses a suffix the per-op checks refuse and tells its sender only", async () => {
    const { writes, send, frames, sender } = room(memoryLog().storage);
    await readyBody(writes, sender(ADA, "a"));
    const a = client(writes, "ca");
    const end = (a.doc as Doc).content.size + 1;
    const steps = [
      ...typing(1, "X"),
      ...insert(end, [{ type: "directiveLeaf", attrs: { name: "nope", props: {} } }]),
    ];
    const batch: StepBatch = {
      version: writes.body.version as number,
      steps: steps.map((s) => s.toJSON()),
      clientId: "ca",
      batchId: "ca:s:1",
    };
    await send(ADA, "a", batch);
    const [accepted, others] = frames();
    if (!accepted || !others) throw new Error("no frames");
    expect(accepted.to).toBe("a");
    expect(accepted.frame).toMatchObject({
      kind: "accepted",
      refused: 1,
      code: "unknown_component",
    });
    expect((accepted.frame as LiveAcceptedFrame).steps).toHaveLength(1);
    expect(others.except).toBe("a");
    expect((others.frame as LiveBodyStepsFrame).steps).toHaveLength(1);
  });

  it("rebuilds from its storage after an eviction and commits the logged batches again", async () => {
    const log = memoryLog();
    const first = room(log.storage);
    await readyBody(first.writes, first.sender(ADA, "a"));
    const a = client(first.writes, "ca");
    a.apply(typing(1, "A"));
    await first.send(ADA, "a", a.send() as StepBatch);
    deliver(first.frames(), { a });
    // A checkpoint, then more steps that are only in the op log when the room goes.
    skew += 2_500;
    await first.writes.tick();
    deliver(first.frames(), { a });
    a.apply(typing(a.doc.child(0).nodeSize + 1, "Z"));
    await first.send(ADA, "a", a.send() as StepBatch);
    deliver(first.frames(), { a });
    skew += 300;
    await first.writes.tick();
    expect(log.kept.entries.size).toBe(1);
    const before = a.doc.toJSON();
    // Evicted: a new object over the same storage.
    skew += 1_000;
    const second = room(log.storage);
    await second.writes.tick();
    expect(await readyBody(second.writes, second.sender(ADA, "a"))).toBe(true);
    const b = client(second.writes, "cb");
    expect(b.doc.toJSON()).toEqual(before);
    // The client of the earlier copy resyncs: its version is not this room's.
    const stale = bodyHello(
      second.writes,
      { schemaVersion: 1, kind: "hello", lastSeq: 0, bodyVersion: 5 },
      () => 1,
    );
    expect(stale.body?.doc).toBeDefined();
    skew += 2_500;
    await second.writes.tick();
    expect((await stored()).body.value).toBe("AOne.\n\nZTwo.\n");
  });

  it("catches a returning client up from its version, and keeps a refused checkpoint's document", async () => {
    const { writes, send, frames, sender } = room(memoryLog().storage);
    await readyBody(writes, sender(ADA, "a"));
    const a = client(writes, "ca");
    const v0 = writes.body.version as number;
    a.apply(typing(1, "A"));
    await send(ADA, "a", a.send() as StepBatch);
    frames();
    const back = bodyHello(
      writes,
      { schemaVersion: 1, kind: "hello", lastSeq: 0, bodyVersion: v0 },
      () => 9,
    );
    expect(back.body).toEqual({ version: v0 + 1 });
    expect(back.frames).toEqual([
      expect.objectContaining({ kind: "bodySteps", version: v0, seq: 9 }),
    ]);
    // The store refuses the checkpoint: the room keeps its document and tells everyone.
    const refuse = vi
      .spyOn(SiteGraphStore.prototype, "updateContentEntry")
      .mockRejectedValueOnce(new InvariantError("unknown_component", "refused for the test"));
    skew += 2_500;
    await writes.tick();
    refuse.mockRestore();
    expect(frames().map((f) => f.frame)).toContainEqual(
      expect.objectContaining({ code: "save_refused", version: v0 + 1 }),
    );
    expect(writes.body.version).toBe(v0 + 1);
    expect(writes.body.refusedSince).toBeDefined();
  });
});
