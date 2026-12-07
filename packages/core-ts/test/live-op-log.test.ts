/**
 * RFC-0058 §6a.3 (phase B4a): a room's op log, its checkpoint clock, the ids its ops mint, the
 * write request's parser, and the store's checkpoint options (`keepIndex`, `anchored`, a page's
 * dry run).
 */
import type { LiveActor } from "@cloudhal/core-contracts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import { type BlockWriter, ConflictError, SiteGraphStore, seedStarterSite } from "../src/index.ts";
import {
  CHECKPOINT_EVERY_OPS,
  CHECKPOINT_MAX_MS,
  CHECKPOINT_QUIET_MS,
  checkpointDue,
  checkpointWake,
  type LoggedOp,
  OpLog,
  parseRoomWrite,
  seededIds,
  WRITE_DUPLICATE_MS,
} from "../src/live/index.ts";

const AGENT: LiveActor = { kind: "agent", id: "agent_oplog00001", name: "A", color: "#336699" };

const op = (at: number, digest = `d${at}`): Omit<LoggedOp, "seq"> => ({
  at,
  requestId: `req_${at}_aaaaaaaa`,
  digest,
  actor: AGENT,
  writer: { actor: { kind: "agent", id: AGENT.id }, scopes: ["content:write"] },
  client: "mcp test",
  tool: "edit_body",
  args: { siteId: "site_x" },
  formsWrite: false,
});

describe("OpLog", () => {
  it("numbers ops after the node's audit seq, flushes and checkpoints them in order", () => {
    const log = new OpLog();
    log.start(4, 10);
    const a = log.append(op(1));
    const b = log.append(op(2));
    expect([a.seq, b.seq]).toEqual([11, 12]);
    expect(log.unflushed().map((e) => e.seq)).toEqual([11, 12]);
    log.flushed(11);
    expect(log.unflushed().map((e) => e.seq)).toEqual([12]);
    log.checkpointed(12, 5);
    expect(log.size).toBe(0);
    expect([log.rev, log.checkpointedSeq, log.flushedSeq]).toEqual([5, 12, 12]);
  });

  it("finds a duplicate in the log and among checkpointed ops, within the window", () => {
    const log = new OpLog();
    log.start(1);
    log.append(op(1000, "same"));
    expect(log.duplicate(AGENT.id, "same", 2000)).toEqual({ seq: 1 });
    expect(log.duplicate("agent_other00001", "same", 2000)).toBeUndefined();
    log.checkpointed(1, 2);
    expect(log.duplicate(AGENT.id, "same", 2000)).toEqual({ seq: 1 });
    expect(log.duplicate(AGENT.id, "same", 1000 + WRITE_DUPLICATE_MS + 1)).toBeUndefined();
  });

  it("restores what a runtime kept: only the entries past the checkpoint, all flushed", () => {
    const log = new OpLog();
    log.start(3);
    for (const t of [1, 2, 3]) log.append(op(t));
    log.checkpointed(1, 4);
    const meta = log.meta({ salt: "s", base: 3 });
    const again = new OpLog();
    again.restore(meta, [...log.pending(), { ...op(0), seq: 1 }]);
    expect(again.pending().map((e) => e.seq)).toEqual([2, 3]);
    expect([again.seq, again.flushedSeq, again.checkpointedSeq, again.rev]).toEqual([3, 3, 1, 4]);
    again.drop(new Set([2]));
    expect(again.pending().map((e) => e.seq)).toEqual([3]);
  });
});

describe("checkpoint clock", () => {
  it("is due after quiet, at 50 ops, at most every 30 s, and backs off after a refusal", () => {
    const base = { now: 10_000, pending: 1, firstPendingAt: 10_000, lastWriteAt: 10_000 };
    expect(checkpointDue(base)).toBeUndefined();
    expect(checkpointWake(base)).toBe(10_000 + CHECKPOINT_QUIET_MS);
    expect(checkpointDue({ ...base, now: 10_000 + CHECKPOINT_QUIET_MS })).toBe("quiet");
    expect(checkpointDue({ ...base, pending: CHECKPOINT_EVERY_OPS })).toBe("ops");
    const busy = {
      ...base,
      now: 10_000 + CHECKPOINT_MAX_MS,
      lastWriteAt: 9_999 + CHECKPOINT_MAX_MS,
    };
    expect(checkpointDue(busy)).toBe("max");
    expect(checkpointDue({ ...busy, retryAt: busy.now + 1 })).toBeUndefined();
    expect(checkpointWake({ ...busy, retryAt: busy.now + 1 })).toBe(busy.now + 1);
    expect(checkpointDue({ ...base, pending: 0 })).toBeUndefined();
  });
});

describe("seededIds", () => {
  it("mints the store's id shape, the same for the same seed and order", () => {
    const a = seededIds("salt:7");
    const b = seededIds("salt:7");
    const first = [a("blk"), a("blk"), a("sec")];
    expect([b("blk"), b("blk"), b("sec")]).toEqual(first);
    for (const id of first) expect(id).toMatch(/^[a-z]+_[0-9A-HJKMNP-TV-Z]{20}$/);
    expect(new Set(first).size).toBe(3);
    expect(seededIds("salt:8")("blk")).not.toBe(first[0]);
  });
});

describe("parseRoomWrite", () => {
  const good = {
    requestId: "rw_0123456789abcdef",
    actor: AGENT,
    writer: { actor: { kind: "agent", id: AGENT.id, name: "A" }, scopes: ["content:write"] },
    client: "mcp test",
    tool: "edit_body",
    args: { siteId: "site_x", entryId: "ent_x" },
    formsWrite: false,
    at: { siteId: "site_abcdefgh", node: { kind: "entry", id: "ent_abcdefgh" } },
  };

  it("reads a write and refuses what is not one", () => {
    expect(parseRoomWrite(good)).toEqual(good);
    expect(parseRoomWrite({ ...good, tool: "publish" })).toBeUndefined();
    expect(parseRoomWrite({ ...good, args: [] })).toBeUndefined();
    expect(parseRoomWrite({ ...good, requestId: "x" })).toBeUndefined();
    expect(parseRoomWrite({ ...good, role: "editor" })).toBeUndefined();
    expect(parseRoomWrite({ ...good, formsWrite: "yes" })).toBeUndefined();
    expect(parseRoomWrite({ ...good, at: { siteId: "x" } })).toBeUndefined();
    expect(parseRoomWrite({ ...good, writer: { ...good.writer, scopes: ["BAD SCOPE"] } })).toBe(
      undefined,
    );
  });
});

const WRITER: BlockWriter = { actor: { kind: "agent", id: "agent_oplog00001" }, via: "mcp" };

async function setup() {
  const sql = await BetterSqlite3Driver.open(":memory:");
  const store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
  await store.init();
  const site = await seedStarterSite(store, { name: "Log", slug: "log" });
  const entry = await store.createContentEntry(
    {
      siteId: site.id,
      collection: "posts",
      slug: "logged",
      locale: "en",
      status: "draft",
      title: "Logged",
      body: { format: "markdown", value: "First.\n\nSecond.\n" },
      fields: {},
      tags: [],
      author: WRITER.actor,
    },
    { writer: WRITER },
  );
  return { sql, store, site, entry };
}

describe("checkpoint writes", () => {
  it("keeps the ids a room gave blocks, and lands anchored statements in the same batch", async () => {
    const { sql, store, entry } = await setup();
    const planned = await store.updateContentEntry(
      { ...entry, body: { ...entry.body, value: "First.\n\nSecond, edited.\n\nThird.\n" } },
      { dryRun: true, writer: WRITER },
    );
    expect(planned.rev).toBe(entry.rev + 1);
    expect((await store.getContentEntry(entry.id))?.rev).toBe(entry.rev);
    const ids = (planned.body.blocks ?? []).map((b) => b.id);
    const marker = (hash: string) => [
      {
        sql: "INSERT INTO audit (at, actor_kind, actor_id, tool, decision, node_kind, node_id, seq, channel) SELECT ?, 'agent', ?, 'edit_body', 'allow', 'entry', ?, 7, 'mcp' WHERE EXISTS (SELECT 1 FROM nodes WHERE id = ? AND hash = ?)",
        params: [new Date().toISOString(), WRITER.actor.id, entry.id, entry.id, hash],
      },
    ];
    const saved = await store.updateContentEntry(
      { ...planned, rev: entry.rev },
      { keepIndex: true, anchored: marker, writer: WRITER },
    );
    expect((saved.body.blocks ?? []).map((b) => b.id)).toEqual(ids);
    const row = await sql.get<{ seq: number }>(
      "SELECT seq FROM audit WHERE node_id = ? AND seq = 7",
      [entry.id],
    );
    expect(row?.seq).toBe(7);
    // A stale CAS writes neither the node nor the anchored row.
    await expect(
      store.updateContentEntry(
        { ...planned, rev: entry.rev },
        { anchored: marker, writer: WRITER },
      ),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("does not keep a sent index that does not fit the body", async () => {
    const { store, entry } = await setup();
    const blocks = entry.body.blocks ?? [];
    const saved = await store.updateContentEntry(
      {
        ...entry,
        body: { ...entry.body, value: "First.\n\nChanged.\n", blocks },
      },
      { keepIndex: true, writer: WRITER },
    );
    expect(saved.body.blocks?.[1]?.hash).not.toBe(blocks[1]?.hash);
    expect(saved.body.blocks?.[0]?.id).toBe(blocks[0]?.id);
  });

  it("dry-runs a page write: checks run, nothing is stored", async () => {
    const { store, site } = await setup();
    const [page] = await store.listPages(site.id);
    if (!page) throw new Error("no page");
    const planned = await store.updatePage({ ...page, title: "Planned" }, { dryRun: true });
    expect(planned.title).toBe("Planned");
    expect((await store.getPage(page.id))?.title).toBe(page.title);
  });
});
