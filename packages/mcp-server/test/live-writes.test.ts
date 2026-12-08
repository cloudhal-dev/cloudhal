/**
 * RFC-0058 B4a: room-sequenced writes over a real MCP client ↔ server pair. The rooms are what
 * the Durable Object and Node's rooms hold (`PresenceRoom`, `Coordination`, `RoomWrites` through
 * `writeInRoom`), with an in-memory op log, so `pending`, the checkpoint and its audit rows show.
 */
import { AuditLog, type Principal } from "@cloudhal/agent-runtime";
import type { ContentEntry, Page } from "@cloudhal/core-contracts";
import {
  type LiveLevel,
  LiveSettingsStore,
  SiteGraphStore,
  type SiteGraphStoreOptions,
  seedStarterSite,
} from "@cloudhal/core-ts";
import type { RoomWriteRequest } from "@cloudhal/core-ts/live";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BuildObserver } from "../src/common.ts";
import { RoomWrites } from "../src/live-room.ts";
import { createCloudhalMcpServer } from "../src/server.ts";
import { liveRooms, memoryLog, type Rooms } from "./live-room-fixture.ts";

const person = { id: "user_owner00001", userId: "u1", role: "owner" as const, name: "Ada" };
const one = { kind: "agent" as const, id: "agent_writer0001", name: "One" };
const two = { kind: "agent" as const, id: "agent_writer0002", name: "Two" };

type Structured = Record<string, unknown>;

describe("room-sequenced writes (B4a)", () => {
  let sql: BetterSqlite3Driver;
  let options: SiteGraphStoreOptions;
  let store: SiteGraphStore;
  let siteId: string;
  let entry: ContentEntry;
  let rooms: Rooms;
  let settingsRev = 0;

  const level = async (to: LiveLevel) => {
    await new LiveSettingsStore(sql).save(siteId, to, settingsRev, person.id);
    settingsRev++;
  };

  beforeEach(async () => {
    sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    options = { sql, blobs: new MemoryBlobStore() };
    store = new SiteGraphStore(options);
    siteId = (await seedStarterSite(store, { name: "Live", slug: "live" })).id;
    const ada = { kind: "human" as const, id: person.id, name: "Ada" };
    entry = await store.createContentEntry(
      {
        siteId,
        collection: "posts",
        slug: "launch",
        locale: "en",
        status: "draft",
        title: "Launch",
        body: { format: "markdown", value: "One.\n\nTwo.\n\nThree.\n" },
        fields: {},
        tags: [],
        author: ada,
      },
      { writer: { actor: ada, via: "studio" } },
    );
    settingsRev = 0;
    rooms = liveRooms(options);
  });

  async function connect(actor: typeof one, build?: BuildObserver) {
    const principal: Principal = { actor, scopes: ["*"], mode: "auto", person };
    const server = createCloudhalMcpServer({
      store,
      principal,
      audit: new AuditLog(sql),
      stateKey: "live-test-key-at-least-thirty-two-bytes-long",
      live: rooms.rooms,
      ...(build ? { build } : {}),
    });
    const mcp = new Client({ name: "Claude", version: "1.0.0" });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await server.connect(st);
    await mcp.connect(ct);
    const call = async (name: string, args: Record<string, unknown>) => {
      const res = await mcp.callTool({ name, arguments: args });
      const text = (res.content as { text?: string }[])[0]?.text ?? "";
      return { error: res.isError === true, text, data: res.structuredContent as Structured };
    };
    return { call, mcp };
  }

  const blocks = () => entry.body.blocks ?? [];
  const replace = (i: number, markdown: string) => ({
    op: "replace",
    block: blocks()[i]?.id,
    ifHash: blocks()[i]?.hash,
    markdown,
  });

  it("below coordination, writes go to the store as before", async () => {
    await level("presence");
    const a = await connect(one);
    const res = await a.call("edit_body", {
      siteId,
      entryId: entry.id,
      rev: entry.rev,
      ops: [replace(0, "Uno.")],
    });
    expect(res.error).toBe(false);
    expect(res.data.rev).toBe(entry.rev + 1);
    expect(res.data).not.toHaveProperty("seq");
    expect(res.data).not.toHaveProperty("pending");
    expect(rooms.requests).toHaveLength(0);
    expect((await store.getContentEntry(entry.id))?.body.value).toBe("Uno.\n\nTwo.\n\nThree.\n");
  });

  it("at coordination, many agents' ops go through the room and land in one checkpoint", async () => {
    await level("coordination");
    const a = await connect(one);
    const b = await connect(two);
    const first = await a.call("edit_body", {
      siteId,
      entryId: entry.id,
      rev: entry.rev,
      ops: [replace(0, "Uno.")],
    });
    expect(first.error, first.text).toBe(false);
    expect(first.data).toMatchObject({ rev: entry.rev, seq: 1, pending: true });
    expect(first.data.changed).toEqual([blocks()[0]?.id]);
    expect((first.data.snapshot as { id: string }).id).toMatch(/^snap_/);
    // The second agent's call, with the rev it read, applies on top of the first.
    const second = await b.call("edit_body", {
      siteId,
      entryId: entry.id,
      rev: entry.rev,
      ops: [replace(2, "Tres.")],
    });
    expect(second.error, second.text).toBe(false);
    expect(second.data).toMatchObject({ rev: entry.rev, seq: 2, pending: true });
    expect(second.data.snapshot).toEqual(first.data.snapshot);
    expect(rooms.requests[0]).toMatchObject({
      tool: "edit_body",
      actor: { id: one.id, kind: "agent" },
      writer: { actor: { id: one.id }, mode: "auto" },
      formsWrite: true,
      at: { siteId, node: { kind: "entry", id: entry.id } },
      touch: { call: { tool: "edit_body" } },
    });
    // Nothing in the store until the checkpoint.
    expect((await store.getContentEntry(entry.id))?.rev).toBe(entry.rev);
    await rooms.advance(3_000);
    const saved = (await store.getContentEntry(entry.id)) as ContentEntry;
    expect(saved.rev).toBe(entry.rev + 1);
    expect(saved.body.value).toBe("Uno.\n\nTwo.\n\nTres.\n");
    expect(saved.body.blocks?.map((x) => x.id)).toEqual(blocks().map((x) => x.id));
    expect(saved.body.blocks?.[0]?.by?.id).toBe(one.id);
    expect(saved.body.blocks?.[2]?.by?.id).toBe(two.id);
    const rows = await sql.all<{ actor_id: string; seq: number; channel: string; reason: string }>(
      "SELECT actor_id, seq, channel, reason FROM audit WHERE node_kind = 'entry' AND node_id = ? AND seq IS NOT NULL ORDER BY seq",
      [entry.id],
    );
    expect(rows).toEqual([
      { actor_id: one.id, seq: 1, channel: "mcp", reason: "live checkpoint" },
      { actor_id: two.id, seq: 2, channel: "mcp", reason: "live checkpoint" },
    ]);
    // After the checkpoint a call with the room's own earlier rev still applies (it is the room's).
    const third = await a.call("edit_body", {
      siteId,
      entryId: entry.id,
      rev: entry.rev,
      ops: [{ op: "replace", block: blocks()[1]?.id, markdown: "Dos." }],
    });
    expect(third.error, third.text).toBe(false);
    expect(third.data).toMatchObject({ rev: entry.rev + 1, seq: 3, pending: true });
  });

  it("refuses a repeated call and a stale ifHash, with the tool's own codes", async () => {
    await level("coordination");
    const a = await connect(one);
    const args = { siteId, entryId: entry.id, rev: entry.rev, ops: [replace(0, "Uno.")] };
    expect((await a.call("edit_body", args)).error).toBe(false);
    const again = await a.call("edit_body", args);
    expect(again.error).toBe(true);
    expect(again.text).toMatch(/^conflict: this exact call was applied/);
    const b = await connect(two);
    const stale = await b.call("edit_body", args);
    expect(stale.error).toBe(true);
    expect(stale.text).toMatch(/^conflict:/);
    expect(rooms.writesOf({ kind: "entry", id: entry.id }).pending).toBe(1);
  });

  it("refuses a write over someone else's exclusive claim", async () => {
    await level("coordination");
    const a = await connect(one);
    const b = await connect(two);
    const claim = await a.call("claim_work", {
      siteId,
      target: { kind: "entry", id: entry.id },
      scope: [{ field: "body", block: blocks()[0]?.id }],
      intent: "Intro",
      mode: "exclusive",
      ttlSec: 300,
    });
    expect(claim.data).toMatchObject({ status: "granted" });
    const res = await b.call("edit_body", {
      siteId,
      entryId: entry.id,
      rev: entry.rev,
      ops: [replace(0, "Mine.")],
    });
    expect(res.error).toBe(true);
    expect(res.text).toMatch(/^conflict: someone else holds an exclusive claim/);
  });

  it("sequences update_entry's field writes; a slug change still goes to the store", async () => {
    await level("coordination");
    const a = await connect(one);
    const res = await a.call("update_entry", {
      siteId,
      entryId: entry.id,
      rev: entry.rev,
      title: "Launch day",
    });
    expect(res.error, res.text).toBe(false);
    expect(res.data).toMatchObject({ seq: 1, pending: true });
    expect((res.data.entry as ContentEntry).title).toBe("Launch day");
    expect((await store.getContentEntry(entry.id))?.title).toBe("Launch");
    await rooms.advance(3_000);
    const saved = (await store.getContentEntry(entry.id)) as ContentEntry;
    expect(saved.title).toBe("Launch day");
    const moved = await a.call("update_entry", {
      siteId,
      entryId: entry.id,
      rev: saved.rev,
      slug: "launch-day",
    });
    expect(moved.error, moved.text).toBe(false);
    expect(moved.data).not.toHaveProperty("seq");
    expect(rooms.requests).toHaveLength(1);
  });

  it("sequences patch_draft on a page, two agents' surfaces in one checkpoint", async () => {
    await level("coordination");
    const a = await connect(one);
    const b = await connect(two);
    const home = (await store.listPages(siteId)).find((p) => p.path === "/") as Page;
    const surface = (id: string, headline: string) => ({
      op: "add",
      path: "/sections/-",
      value: {
        id,
        kind: "surface",
        catalog: "blog@1",
        components: [{ id: "root", component: "Stack", children: [] }],
        data: { headline },
      },
    });
    const first = await a.call("patch_draft", {
      siteId,
      pageId: home.id,
      rev: home.rev,
      ops: [surface("sec_roomwrite001", "One")],
    });
    expect(first.error, first.text).toBe(false);
    expect(first.data).toMatchObject({ seq: 1, pending: true, page: { rev: home.rev } });
    const second = await b.call("patch_draft", {
      siteId,
      pageId: home.id,
      rev: home.rev,
      ops: [surface("sec_roomwrite002", "Two")],
    });
    expect(second.error, second.text).toBe(false);
    expect((second.data.page as Page).sections.map((x) => x.id)).toEqual(
      expect.arrayContaining(["sec_roomwrite001", "sec_roomwrite002"]),
    );
    expect((await store.getPage(home.id))?.rev).toBe(home.rev);
    await rooms.advance(3_000);
    const saved = (await store.getPage(home.id)) as Page;
    expect(saved.rev).toBe(home.rev + 1);
    expect(saved.sections.map((x) => x.id)).toEqual(
      expect.arrayContaining(["sec_roomwrite001", "sec_roomwrite002"]),
    );
  });

  it("answers after the commit on Node: pending false and the committed rev", async () => {
    rooms = liveRooms(options, "commit");
    await level("coordination");
    const a = await connect(one);
    const res = await a.call("edit_body", {
      siteId,
      entryId: entry.id,
      rev: entry.rev,
      ops: [replace(0, "Uno.")],
    });
    expect(res.error, res.text).toBe(false);
    expect(res.data).toMatchObject({ seq: 1, pending: false, rev: entry.rev + 1 });
    expect((await store.getContentEntry(entry.id))?.body.value).toBe("Uno.\n\nTwo.\n\nThree.\n");
  });

  it("sends a Build view server's patch_draft through the room and tells the view (C4b)", async () => {
    await level("coordination");
    const changed: { tool: string; page: Page; ops?: readonly unknown[] | undefined }[] = [];
    const rejected: { issues: readonly unknown[] }[] = [];
    const build: BuildObserver = {
      pageChanged: (c) => {
        changed.push(c);
      },
      patchRejected: (r) => {
        rejected.push(r);
      },
    };
    const a = await connect(one, build);
    const home = (await store.listPages(siteId)).find((p) => p.path === "/") as Page;
    const ops = [{ op: "replace", path: "/title", value: "Home, live" }];
    const res = await a.call("patch_draft", { siteId, pageId: home.id, rev: home.rev, ops });
    expect(res.error, res.text).toBe(false);
    expect(res.data).toMatchObject({ seq: 1, pending: true });
    expect(rooms.requests).toHaveLength(1);
    expect(changed).toMatchObject([{ tool: "patch_draft", page: { title: "Home, live" }, ops }]);
    const bad = await a.call("patch_draft", {
      siteId,
      pageId: home.id,
      rev: home.rev,
      ops: [{ op: "replace", path: "/sections/0/nope", value: 1 }],
    });
    expect(bad.error).toBe(true);
    expect(rooms.requests).toHaveLength(2);
    // Refused as `invalid_surface` in the room: the view sees the agent's issues, as outside one.
    expect(rejected).toMatchObject([{ issues: [expect.objectContaining({})] }]);
  });

  it("keeps the tools' replies compatible: new fields optional, old ones unchanged", async () => {
    const a = await connect(one);
    const { tools } = await a.mcp.listTools();
    for (const name of ["edit_body", "patch_draft", "update_entry"]) {
      const out = tools.find((t) => t.name === name)?.outputSchema as {
        properties: Record<string, unknown>;
        required?: string[];
        $defs?: Record<string, unknown>;
      };
      expect(Object.keys(out.properties)).toEqual(expect.arrayContaining(["seq", "pending"]));
      expect(out.properties.notices).toEqual({ $ref: "#/$defs/LiveNotices" });
      expect(out.$defs).toHaveProperty("LiveNotice");
      for (const field of ["seq", "pending", "notices"])
        expect(out.required ?? []).not.toContain(field);
    }
    const edit = tools.find((t) => t.name === "edit_body")?.outputSchema as {
      properties: Record<string, unknown>;
    };
    expect(Object.keys(edit.properties)).toEqual(
      expect.arrayContaining(["rev", "changed", "added", "removed", "words", "snapshot"]),
    );
  });
});

describe("a room's op log across an eviction (B4a)", () => {
  it("loses no acknowledged write and never applies a retried request twice", async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    const options: SiteGraphStoreOptions = { sql, blobs: new MemoryBlobStore() };
    const store = new SiteGraphStore(options);
    const siteId = (await seedStarterSite(store, { name: "Evict", slug: "evict" })).id;
    const ada = { kind: "human" as const, id: person.id, name: "Ada" };
    const entry = await store.createContentEntry(
      {
        siteId,
        collection: "posts",
        slug: "kept",
        locale: "en",
        status: "draft",
        title: "Kept",
        body: { format: "markdown", value: "One.\n\nTwo.\n" },
        fields: {},
        tags: [],
        author: ada,
      },
      { writer: { actor: ada, via: "studio" } },
    );
    const node = { kind: "entry" as const, id: entry.id };
    const log = memoryLog();
    const clock = { now: Date.now() };
    const open = () =>
      new RoomWrites({
        siteId,
        node,
        store: options,
        storage: log.storage,
        durability: "log",
        now: () => clock.now,
        wake: () => {},
      });
    const first = open();
    const block = entry.body.blocks?.[0];
    const request: RoomWriteRequest = {
      requestId: "rw_evict000000000001",
      actor: { kind: "agent", id: one.id, name: one.name, color: "#336699" },
      writer: { actor: one, scopes: ["*"] },
      client: "mcp test",
      tool: "edit_body",
      args: {
        siteId,
        entryId: entry.id,
        rev: entry.rev,
        ops: [{ op: "replace", block: block?.id, ifHash: block?.hash, markdown: "Uno." }],
      },
      formsWrite: false,
      at: { siteId, node },
    };
    const answered = first.write(request);
    await vi.waitFor(() => expect(first.pending).toBe(1));
    // The reply waits for the flush (250 ms on the room's clock).
    clock.now += 300;
    await first.tick();
    const answer = await answered;
    expect(answer).toMatchObject({ status: "applied", seq: 1, pending: true });
    // The same request again is answered as the first time, not applied again.
    expect(await first.write(request)).toEqual(answer);
    expect(first.pending).toBe(1);
    expect(log.kept.entries.size).toBe(1);

    // Evicted before the checkpoint: a new room rebuilds from its storage and commits.
    const second = open();
    expect(second.pending).toBe(1);
    clock.now += 3_000;
    await second.tick();
    const saved = (await store.getContentEntry(entry.id)) as ContentEntry;
    expect(saved.body.value).toBe("Uno.\n\nTwo.\n");
    expect(saved.rev).toBe(entry.rev + 1);
    expect(second.pending).toBe(0);
    expect(log.kept.entries.size).toBe(0);
    // The retried request reaching the rebuilt room is refused by its hash, not applied twice.
    const retried = await second.write(request);
    expect(retried.status).toBe("refused");
    expect((await store.getContentEntry(entry.id))?.body.value).toBe("Uno.\n\nTwo.\n");
    const rows = await sql.all<{ seq: number }>(
      "SELECT seq FROM audit WHERE node_id = ? AND seq IS NOT NULL",
      [entry.id],
    );
    expect(rows).toEqual([{ seq: 1 }]);
  });
});
