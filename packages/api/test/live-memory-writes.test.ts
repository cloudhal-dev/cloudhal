/**
 * RFC-0058 B4a on Node (`MemoryLiveRooms` with the store's options, `cloudhal studio`): agents'
 * writes are sequenced by the node's room and committed together, one CAS per 250 ms batch, with
 * one audit row per op; a call is answered once its op is in the store.
 */
import type { ContentEntry, LiveActor } from "@cloudhal/core-contracts";
import { SiteGraphStore, type SiteGraphStoreOptions, seedStarterSite } from "@cloudhal/core-ts";
import type { RoomWriteRequest } from "@cloudhal/core-ts/live";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { MemoryLiveRooms } from "../src/live/memory-rooms.ts";

const agent = (n: number): LiveActor => ({
  kind: "agent",
  id: `agent_nodewrite0${n}`,
  name: `Agent ${n}`,
  color: "#336699",
});

let rooms: MemoryLiveRooms | undefined;
afterEach(() => rooms?.close());

async function setup() {
  const sql = await BetterSqlite3Driver.open(":memory:");
  await migrate(sql, migrations);
  const options: SiteGraphStoreOptions = { sql, blobs: new MemoryBlobStore() };
  const store = new SiteGraphStore(options);
  const siteId = (await seedStarterSite(store, { name: "Node", slug: "node" })).id;
  const ada = { kind: "human" as const, id: "user_nodewrite01", name: "Ada" };
  const entry = await store.createContentEntry(
    {
      siteId,
      collection: "posts",
      slug: "node",
      locale: "en",
      status: "draft",
      title: "Node",
      body: { format: "markdown", value: "One.\n\nTwo.\n" },
      fields: {},
      tags: [],
      author: ada,
    },
    { writer: { actor: ada, via: "studio" } },
  );
  return { sql, options, store, siteId, entry };
}

function edit(siteId: string, entry: ContentEntry, n: number, block: number, text: string) {
  const b = entry.body.blocks?.[block];
  const actor = agent(n);
  const request: RoomWriteRequest = {
    requestId: `rw_node_${n}_${block}_0000000`,
    actor,
    writer: { actor: { kind: "agent", id: actor.id, name: actor.name }, scopes: ["*"] },
    client: "mcp test",
    tool: "edit_body",
    args: {
      siteId,
      entryId: entry.id,
      rev: entry.rev,
      ops: [{ op: "replace", block: b?.id, ifHash: b?.hash, markdown: text }],
    },
    formsWrite: false,
    at: { siteId, node: { kind: "entry", id: entry.id } },
    touch: { call: { tool: "edit_body", ops: 1 } },
  };
  return request;
}

describe("MemoryLiveRooms writes", () => {
  it("without the store's options, rooms take no writes (they go to the store)", () => {
    rooms = new MemoryLiveRooms();
    expect(rooms.mcp.write).toBeUndefined();
  });

  it("commits two agents' ops with one CAS, answers after the commit, audits each op", async () => {
    const { sql, options, store, siteId, entry } = await setup();
    rooms = new MemoryLiveRooms({ store: options });
    const write = rooms.mcp.write;
    if (!write) throw new Error("no writes");
    const node = { kind: "entry" as const, id: entry.id };
    const [a, b] = await Promise.all([
      write(siteId, node, edit(siteId, entry, 1, 0, "Uno.")),
      write(siteId, node, edit(siteId, entry, 2, 1, "Dos.")),
    ]);
    expect(a).toMatchObject({ status: "applied", seq: 1, pending: false });
    expect(b).toMatchObject({ status: "applied", seq: 2, pending: false });
    const saved = (await store.getContentEntry(entry.id)) as ContentEntry;
    expect(saved.body.value).toBe("Uno.\n\nDos.\n");
    expect(saved.rev).toBe(entry.rev + 1);
    if (a.status === "applied") expect(a.result.rev).toBe(saved.rev);
    const rows = await sql.all<{ actor_id: string; seq: number; channel: string; tool: string }>(
      "SELECT actor_id, seq, channel, tool FROM audit WHERE node_kind = 'entry' AND node_id = ? AND seq IS NOT NULL ORDER BY seq",
      [entry.id],
    );
    expect(rows).toEqual([
      { actor_id: agent(1).id, seq: 1, channel: "mcp", tool: "edit_body" },
      { actor_id: agent(2).id, seq: 2, channel: "mcp", tool: "edit_body" },
    ]);
    // The write showed in the room's presence in the same request.
    const view = await rooms.mcp.room(siteId, node);
    expect(view.presence.map((p) => p.actor.id).sort()).toEqual([agent(1).id, agent(2).id]);
  });

  it("answers a retried request as the first time, without applying it again", async () => {
    const { options, store, siteId, entry } = await setup();
    rooms = new MemoryLiveRooms({ store: options });
    const write = rooms.mcp.write;
    if (!write) throw new Error("no writes");
    const node = { kind: "entry" as const, id: entry.id };
    const request = edit(siteId, entry, 1, 0, "Uno.");
    const first = await write(siteId, node, request);
    const again = await write(siteId, node, request);
    expect(again).toEqual(first);
    expect((await store.getContentEntry(entry.id))?.rev).toBe(entry.rev + 1);
  });
});
