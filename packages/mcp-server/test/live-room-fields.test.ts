/**
 * RFC-0058 C4a: people's live fields in a room's one log, as a Durable Object runs it (`log`
 * durability over an op log in its storage, here in memory). A set's `fieldDelta` waits until its
 * op is in room storage, a field is saved once a checkpoint holding it landed, a room rebuilt from
 * its log applies an acknowledged set again exactly once, and §10's human write limit and others'
 * exclusive claims refuse a set.
 */
import type { ContentEntry, LiveActor, LiveFieldSetFrame } from "@cloudhal/core-contracts";
import { SiteGraphStore, type SiteGraphStoreOptions, seedStarterSite } from "@cloudhal/core-ts";
import { Coordination, PERSON_OPS_BURST, PresenceRoom, valueHash } from "@cloudhal/core-ts/live";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import {
  fieldFrames,
  fieldSetInRoom,
  type OpLogStorage,
  RoomWrites,
  unsavedFrames,
} from "../src/live-room.ts";
import { memoryLog } from "./live-room-fixture.ts";

const ADA: LiveActor = {
  kind: "human",
  id: "user_roomfield01",
  name: "Ada",
  color: "#2f6fdb",
  client: "studio",
};
const BOT: LiveActor = {
  kind: "agent",
  id: "agent_roomfield01",
  name: "Bot",
  color: "#336699",
  mode: "auto",
};

describe("live fields in a room's log (C4a)", () => {
  let sql: BetterSqlite3Driver;
  let options: SiteGraphStoreOptions;
  let store: SiteGraphStore;
  let entry: ContentEntry;
  let skew = 0;
  /** A frozen clock for tests that count tokens (the human write limit refills with time). */
  let frozen: number | undefined;
  const now = () => (frozen ?? Date.now()) + skew;

  beforeEach(async () => {
    sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    options = { sql, blobs: new MemoryBlobStore() };
    store = new SiteGraphStore(options);
    const siteId = (await seedStarterSite(store, { name: "Fields", slug: "fields" })).id;
    const dee = { kind: "human" as const, id: "user_roomfield09", name: "Dee" };
    entry = await store.createContentEntry(
      {
        siteId,
        collection: "posts",
        slug: "fields",
        locale: "en",
        status: "draft",
        title: "Fields",
        body: { format: "markdown", value: "One.\n" },
        fields: {},
        tags: [],
        author: dee,
      },
      { writer: { actor: dee, via: "studio" } },
    );
    skew = 0;
    frozen = undefined;
  });

  /** A Durable Object's room: presence, coordination and writes over `storage`. */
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
    const sender = { actor: ADA, connId: "conn-ada", access: "edit" as const, coordination: true };
    const set = async (field: string, value: unknown, base: unknown) => {
      const frame: LiveFieldSetFrame = {
        schemaVersion: 1,
        kind: "fieldSet",
        field,
        value,
        baseHash: await valueHash(base),
      };
      return fieldSetInRoom(side, sender, frame);
    };
    const frames = () => fieldFrames(writes, () => presence.nextSeq());
    return { side, writes, set, frames };
  }

  const auditRows = () =>
    sql.all<{ seq: number; actor_id: string; channel: string; tool: string }>(
      "SELECT seq, actor_id, channel, tool FROM audit WHERE node_id = ? AND seq IS NOT NULL ORDER BY id",
      [entry.id],
    );

  it("sends a set's fieldDelta once its op is in room storage, and saved after the checkpoint", async () => {
    const log = memoryLog();
    const r = room(log.storage);
    expect(await r.set("title", "Fields, live", "Fields")).toBeUndefined();
    // Applied in memory, not durable yet: nothing goes out.
    expect(r.frames()).toEqual([]);
    expect(log.kept.entries.size).toBe(0);
    // The batch writes the log first; then the change goes out.
    r.writes.flushFields();
    expect([...log.kept.entries.values()]).toMatchObject([
      { tool: "field_set", args: { field: "title", value: "Fields, live" }, actor: { id: ADA.id } },
    ]);
    expect(r.frames()).toMatchObject([
      { kind: "fieldDelta", fields: [{ field: "title", value: "Fields, live", actor: ADA }] },
    ]);
    // Two quiet seconds later the checkpoint stores it: saved.
    skew += 2_100;
    await r.writes.tick();
    expect(r.frames()).toMatchObject([{ kind: "notice", code: "saved", fields: ["title"] }]);
    expect(await store.getContentEntry(entry.id)).toMatchObject({
      title: "Fields, live",
      rev: entry.rev + 1,
    });
    expect(await auditRows()).toEqual([
      { seq: 1, actor_id: ADA.id, channel: "studio", tool: "field_set" },
    ]);
  });

  it("applies an acknowledged set once after a crash, and shows it to a rejoining tab", async () => {
    const log = memoryLog();
    const before = room(log.storage);
    await before.set("summary", "Kept through a crash", null);
    before.writes.flushFields();
    expect(before.frames()).toHaveLength(1);
    // A set never flushed was never sent: the crash may lose it.
    await before.set("title", "Lost", "Fields");
    // The room is rebuilt from its storage; its next tick loads the node and applies the log.
    const after = room(log.storage);
    await after.writes.tick();
    expect(after.frames()).toMatchObject([
      { kind: "fieldDelta", fields: [{ field: "summary", value: "Kept through a crash" }] },
    ]);
    expect(unsavedFrames(after.writes, () => 1)).toMatchObject([
      { kind: "fieldDelta", fields: [{ field: "summary", value: "Kept through a crash" }] },
    ]);
    skew += 2_100;
    await after.writes.tick();
    expect(await store.getContentEntry(entry.id)).toMatchObject({
      title: "Fields",
      summary: "Kept through a crash",
      rev: entry.rev + 1,
    });
    expect(await auditRows()).toEqual([
      { seq: 1, actor_id: ADA.id, channel: "studio", tool: "field_set" },
    ]);
    expect(unsavedFrames(after.writes, () => 1)).toEqual([]);
  });

  it("slows a connection down past its burst and refuses a field under another's exclusive claim", async () => {
    // No refill between the sets, however slow the machine: 100 sets take well over 33 ms on CI.
    frozen = Date.now();
    const r = room(memoryLog().storage);
    for (let i = 0; i < PERSON_OPS_BURST; i++)
      expect(
        await r.set("summary", `Draft ${i}`, i === 0 ? null : `Draft ${i - 1}`),
      ).toBeUndefined();
    expect(await r.set("summary", "One too many", `Draft ${PERSON_OPS_BURST - 1}`)).toMatchObject({
      kind: "notice",
      code: "slow_down",
      retryAfterMs: expect.any(Number),
    });
    const fresh = room(memoryLog().storage);
    const at = { siteId: entry.siteId, node: { kind: "entry" as const, id: entry.id } };
    expect(
      fresh.side.coord.apply({
        actor: BOT,
        op: "claim",
        scope: [{ ...at, field: "title" }],
        intent: "Retitle",
        mode: "exclusive",
        ttlSec: 300,
        requestId: "req_roomfield01",
      }),
    ).toMatchObject({ status: "granted" });
    expect(await fresh.set("title", "Mine", "Fields")).toMatchObject({
      kind: "rejected",
      code: "claimed",
    });
    expect(await fresh.set("summary", "Not claimed", null)).toBeUndefined();
  });
});
