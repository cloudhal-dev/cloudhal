/**
 * RFC-0058 B4a: `WorkspaceRoom`'s room-sequenced writes on the fake runtime (`live-fakes.ts`),
 * over a SQLite store registered as the admin Worker registers D1 (`room-store.ts`): `POST /write`
 * answers once the op log is in the room's storage, an eviction before the checkpoint loses no
 * acknowledged write (the rebuilt room applies its log and commits), and a retried request is
 * never applied twice.
 */
import type { ContentEntry, LiveActor } from "@cloudhal/core-contracts";
import { SiteGraphStore, type SiteGraphStoreOptions, seedStarterSite } from "@cloudhal/core-ts";
import type { RoomWriteRequest } from "@cloudhal/core-ts/live";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { roomStub } from "../src/live-client.ts";
import { ROOM_HEADER, ROOM_ORIGIN, ROOM_PATHS, roomName } from "../src/live-protocol.ts";
import { writeRoom } from "../src/live-write-client.ts";
import { setRoomStore } from "../src/room-store.ts";
import { WorkspaceRoom } from "../src/workspace-room.ts";
import { FakeNamespace, fakeRuntime } from "./live-fakes.ts";

const AGENT: LiveActor = {
  kind: "agent",
  id: "agent_roomwrite01",
  name: "Writer",
  color: "#8a3ffc",
  client: "mcp Claude",
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
});
afterEach(() => {
  vi.useRealTimers();
  setRoomStore(() => undefined);
});

async function setup() {
  const sql = await BetterSqlite3Driver.open(":memory:");
  await migrate(sql, migrations);
  const options: SiteGraphStoreOptions = { sql, blobs: new MemoryBlobStore() };
  const store = new SiteGraphStore(options);
  const siteId = (await seedStarterSite(store, { name: "Room", slug: "room" })).id;
  const ada = { kind: "human" as const, id: "user_roomwrite01", name: "Ada" };
  const entry = await store.createContentEntry(
    {
      siteId,
      collection: "posts",
      slug: "room",
      locale: "en",
      status: "draft",
      title: "Room",
      body: { format: "markdown", value: "One.\n\nTwo.\n" },
      fields: {},
      tags: [],
      author: ada,
    },
    { writer: { actor: ada, via: "studio" } },
  );
  setRoomStore(() => options);
  const rooms = new FakeNamespace(
    (state, env) => new WorkspaceRoom(state, env as never, fakeRuntime),
  );
  const ref = { siteId, kind: "entry", nodeId: entry.id } as const;
  return { sql, store, entry, rooms, ns: rooms.asNamespace(), ref, name: roomName(ref) };
}

function edit(entry: ContentEntry, text: string): RoomWriteRequest {
  const b = entry.body.blocks?.[0];
  return {
    requestId: "rw_room_write_000000001",
    actor: AGENT,
    writer: { actor: { kind: "agent", id: AGENT.id, name: AGENT.name }, scopes: ["*"] },
    client: "mcp Claude",
    tool: "edit_body",
    args: {
      siteId: entry.siteId,
      entryId: entry.id,
      rev: entry.rev,
      ops: [{ op: "replace", block: b?.id, ifHash: b?.hash, markdown: text }],
    },
    formsWrite: false,
    at: { siteId: entry.siteId, node: { kind: "entry", id: entry.id } },
    touch: { call: { tool: "edit_body", ops: 1 } },
  };
}

describe("WorkspaceRoom writes", () => {
  it("answers once the op is in its storage, and commits it after an eviction", async () => {
    const { sql, store, entry, rooms, ns, ref, name } = await setup();
    const request = edit(entry, "Uno.");
    const answer = await writeRoom(ns, ref, request);
    expect(answer).toMatchObject({ status: "applied", seq: 1, pending: true });
    if (answer.status === "applied") expect(answer.result.rev).toBe(entry.rev);
    // Durable in the room's storage, not yet in the store.
    const kv = rooms.states.get(name)?.kvMap as Map<string, unknown>;
    expect([...kv.keys()].filter((k) => k.startsWith("oplog:e:"))).toHaveLength(1);
    expect((await store.getContentEntry(entry.id))?.rev).toBe(entry.rev);
    // The room's memory goes before its checkpoint (its timers with it: the fake keeps the old
    // object alive otherwise); the rebuilt room commits the log.
    vi.clearAllTimers();
    rooms.hibernate(name);
    await vi.waitFor(
      async () => expect((await store.getContentEntry(entry.id))?.rev).toBe(entry.rev + 1),
      { timeout: 6_000, interval: 100 },
    );
    expect((await store.getContentEntry(entry.id))?.body.value).toBe("Uno.\n\nTwo.\n");
    await vi.waitFor(() =>
      expect([...kv.keys()].filter((k) => k.startsWith("oplog:e:"))).toHaveLength(0),
    );
    // The same request again (a retry after a lost answer) is refused, not applied twice.
    const retried = await writeRoom(ns, ref, request);
    expect(retried.status).toBe("refused");
    expect((await store.getContentEntry(entry.id))?.rev).toBe(entry.rev + 1);
    const rows = await sql.all<{ seq: number; actor_id: string }>(
      "SELECT seq, actor_id FROM audit WHERE node_id = ? AND seq IS NOT NULL",
      [entry.id],
    );
    expect(rows).toEqual([{ seq: 1, actor_id: AGENT.id }]);
  }, 15_000);

  it("refuses what is not a write, and writes without a registered store", async () => {
    const { entry, ns, ref } = await setup();
    const post = (body: unknown) =>
      roomStub(ns, ref).fetch(`${ROOM_ORIGIN}${ROOM_PATHS.write}`, {
        method: "POST",
        headers: { [ROOM_HEADER]: roomName(ref), "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    expect((await post({ tool: "publish" })).status).toBe(400);
    setRoomStore(() => undefined);
    const res = await post(edit(entry, "Uno."));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: "room_store_missing" });
    await expect(writeRoom(ns, ref, edit(entry, "Uno."))).rejects.toThrow(/503/);
  });
});
