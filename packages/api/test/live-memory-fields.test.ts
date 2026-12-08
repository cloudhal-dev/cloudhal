/**
 * RFC-0058 C4a on Node (`MemoryLiveRooms` with the store's options, `cloudhal studio`): people's
 * `fieldSet` frames go through the node's room, are checked by its register, land last writer wins
 * with `field_moved` inside 5 s, share the register with agents' `update_entry`, and are committed
 * with one audit row each (`channel: "studio"`). On Node a change is durable once it is in the
 * store, so its `fieldDelta` follows the commit and a stop before it loses nothing anyone saw.
 */
import type {
  ContentEntry,
  FieldDefinition,
  LiveActor,
  LiveFieldChange,
  Site,
} from "@cloudhal/core-contracts";
import { SiteGraphStore, type SiteGraphStoreOptions, seedStarterSite } from "@cloudhal/core-ts";
import { JOIN_TTL_MS, type RoomWriteRequest, valueHash } from "@cloudhal/core-ts/live";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { afterEach, describe, expect, it } from "vitest";
import type { LiveJoin } from "../src/live/hub.ts";
import type { LivePeer } from "../src/live/memory-conns.ts";
import { MemoryLiveRooms } from "../src/live/memory-rooms.ts";

const human = (id: string, name: string): LiveActor => ({
  kind: "human",
  id,
  name,
  color: "#2f6fdb",
  client: "studio",
});
const ADA = human("user_nodefield01", "Ada");
const BOB = human("user_nodefield02", "Bob");
const BOT: LiveActor = { kind: "agent", id: "agent_nodefield01", name: "Bot", color: "#336699" };

const PRICE = {
  key: "price",
  type: "number",
  labels: { en: { label: "Price" } },
  localized: false,
  minimum: 0.5,
} as FieldDefinition;

type Frame = {
  kind: string;
  code?: string;
  fields?: unknown[];
  field?: string;
  value?: unknown;
  issues?: { code: string }[];
};

interface TestPeer extends LivePeer {
  readonly frames: Frame[];
}

function peer(): TestPeer {
  const p: TestPeer = {
    frames: [],
    send(text) {
      p.frames.push(JSON.parse(text) as Frame);
      return true;
    },
    close() {},
  };
  return p;
}

let rooms: MemoryLiveRooms | undefined;
afterEach(() => rooms?.close());

async function setup() {
  const sql = await BetterSqlite3Driver.open(":memory:");
  await migrate(sql, migrations);
  const options: SiteGraphStoreOptions = { sql, blobs: new MemoryBlobStore() };
  const store = new SiteGraphStore(options);
  const seeded = await seedStarterSite(store, { name: "Node", slug: "node-fields" });
  const site = (await store.getSite(seeded.id)) as Site;
  const posts = { ...site.collections?.posts, fields: [PRICE] } as never;
  await store.updateSite({ ...site, collections: { ...site.collections, posts } });
  // Someone not in the room: an agent's write is never held back for its owner being present.
  const author = { kind: "human" as const, id: "user_nodefield09", name: "Dee" };
  const entry = await store.createContentEntry(
    {
      siteId: site.id,
      collection: "posts",
      slug: "fields",
      locale: "en",
      status: "draft",
      title: "Node",
      body: { format: "markdown", value: "One.\n" },
      fields: { price: 10 },
      tags: [],
      author,
    },
    { writer: { actor: author, via: "studio" } },
  );
  let offset = 0;
  rooms = new MemoryLiveRooms({ store: options, now: () => Date.now() + offset });
  const target = { room: { siteId: site.id, kind: "entry" as const, nodeId: entry.id } };
  /** A person's tab on the article: joined and said hello. */
  const open = (actor: LiveActor, join: Partial<LiveJoin> = {}) => {
    const p = peer();
    const j: LiveJoin = {
      actor,
      access: "edit",
      jti: crypto.randomUUID(),
      conn: crypto.randomUUID(),
      until: Date.now() + JOIN_TTL_MS,
      coordination: true,
      ...join,
    };
    (rooms as MemoryLiveRooms).attach(target, j, p);
    const send = (frame: Record<string, unknown>) =>
      (rooms as MemoryLiveRooms).receive(
        target,
        j.conn,
        JSON.stringify({ schemaVersion: 1, ...frame }),
      );
    send({ kind: "hello" });
    const set = async (field: string, value: unknown, base: unknown) =>
      send({ kind: "fieldSet", field, value, baseHash: await valueHash(base) });
    return { peer: p, send, set };
  };
  return {
    sql,
    store,
    entry,
    open,
    later: (ms: number) => {
      offset += ms;
    },
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until<T>(read: () => T | undefined, ms = 5_000): Promise<T> {
  for (let waited = 0; waited < ms; waited += 20) {
    const found = read();
    if (found !== undefined) return found;
    await sleep(20);
  }
  throw new Error("not in time");
}

/** The change of `field` the peer was sent in a `fieldDelta`, with `value`. */
const delta = (p: TestPeer, field: string, value: unknown) => () =>
  p.frames
    .filter((f) => f.kind === "fieldDelta")
    .flatMap((f) => f.fields as LiveFieldChange[])
    .find((c) => c.field === field && JSON.stringify(c.value) === JSON.stringify(value));

const saved = (p: TestPeer, field: string) => () =>
  p.frames.find((f) => f.kind === "notice" && f.code === "saved" && f.fields?.includes(field));

describe("live fields in a Node room (C4a)", () => {
  it("lands two people's sets on different fields, one CAS, audited per op", async () => {
    const { sql, store, entry, open } = await setup();
    const ada = open(ADA);
    const bob = open(BOB);
    await ada.set("title", "Node, renamed", "Node");
    await bob.set("fields.price", 12, 10);
    for (const p of [ada.peer, bob.peer]) {
      await until(delta(p, "title", "Node, renamed"));
      await until(delta(p, "fields.price", 12));
      await until(saved(p, "title"));
      await until(saved(p, "fields.price"));
    }
    const stored = (await store.getContentEntry(entry.id)) as ContentEntry;
    expect(stored).toMatchObject({ title: "Node, renamed", fields: { price: 12 } });
    expect(stored.rev).toBe(entry.rev + 1);
    const rows = await sql.all<{ actor_id: string; channel: string; tool: string }>(
      "SELECT actor_id, channel, tool FROM audit WHERE node_id = ? AND seq IS NOT NULL ORDER BY seq",
      [entry.id],
    );
    expect(rows).toEqual([
      { actor_id: ADA.id, channel: "studio", tool: "field_set" },
      { actor_id: BOB.id, channel: "studio", tool: "field_set" },
    ]);
  });

  it("tells the sender alone field_moved inside 5 s, and lets the last writer win after", async () => {
    const { store, entry, open, later } = await setup();
    const ada = open(ADA);
    const bob = open(BOB);
    await ada.set("title", "Ada's", "Node");
    await until(delta(bob.peer, "title", "Ada's"));
    // Bob had not seen Ada's title: refused, and told what it is now.
    await bob.set("title", "Bob's", "Node");
    const moved = await until(() => bob.peer.frames.find((f) => f.code === "field_moved"));
    expect(moved).toMatchObject({ kind: "notice", field: "title", value: "Ada's" });
    expect(ada.peer.frames.some((f) => f.code === "field_moved")).toBe(false);
    // Six seconds on, Ada's change is no longer fresh: last writer wins.
    later(6_000);
    await bob.set("title", "Bob's", "Node");
    await until(delta(ada.peer, "title", "Bob's"));
    await until(saved(ada.peer, "title"));
    expect((await store.getContentEntry(entry.id))?.title).toBe("Bob's");
  });

  it("refuses an invalid typed value and ignores viewers and sites below coordination", async () => {
    const { store, entry, open } = await setup();
    const ada = open(ADA);
    await ada.set("fields.price", 0.1, 10);
    const rejected = await until(() => ada.peer.frames.find((f) => f.kind === "rejected"));
    expect(rejected.issues).toEqual([expect.objectContaining({ field: "fields.price" })]);
    const viewer = open(BOB, { access: "view" });
    const below = open(human("user_nodefield03", "Cem"), { coordination: false });
    await viewer.set("title", "Viewer's", "Node");
    await below.set("title", "Below's", "Node");
    await sleep(500);
    for (const p of [ada.peer, viewer.peer, below.peer])
      expect(p.frames.filter((f) => f.kind === "fieldDelta" || f.kind === "rejected")).toEqual(
        p === ada.peer ? [rejected] : [],
      );
    expect(await store.getContentEntry(entry.id)).toMatchObject({ title: "Node", rev: entry.rev });
  });

  it("sends no fieldDelta before the commit: a stop before it loses nothing anyone saw", async () => {
    const { store, entry, open } = await setup();
    const ada = open(ADA);
    await ada.set("title", "Unsaved", "Node");
    await sleep(10);
    expect(ada.peer.frames.some((f) => f.kind === "fieldDelta")).toBe(false);
    rooms?.close();
    expect((await store.getContentEntry(entry.id))?.title).toBe("Node");
  });

  it("shares the register with an agent's update_entry: field_moved, then last writer wins", async () => {
    const { store, entry, open, later } = await setup();
    const ada = open(ADA);
    await ada.set("title", "Ada's", "Node");
    await until(saved(ada.peer, "title"));
    const write = (rooms as MemoryLiveRooms).mcp.write;
    if (!write) throw new Error("no writes");
    const request = (n: number): RoomWriteRequest => ({
      requestId: `rw_nodefield_${n}_0000000`,
      actor: BOT,
      writer: { actor: { kind: "agent", id: BOT.id, name: BOT.name }, scopes: ["*"] },
      client: "mcp test",
      tool: "update_entry",
      args: { siteId: entry.siteId, entryId: entry.id, rev: entry.rev, title: `Bot's ${n}` },
      formsWrite: false,
      at: { siteId: entry.siteId, node: { kind: "entry", id: entry.id } },
      touch: { call: { tool: "update_entry" } },
    });
    const node = { kind: "entry" as const, id: entry.id };
    // The agent read the article before Ada's change: refused while it is fresh.
    const first = await write(entry.siteId, node, request(1));
    expect(first).toMatchObject({
      status: "refused",
      error: { code: "conflict", details: { code: "field_moved", field: "title" } },
      notices: [{ code: "field_moved", field: "title", value: "Ada's" }],
    });
    later(6_000);
    expect(await write(entry.siteId, node, request(2))).toMatchObject({ status: "applied" });
    await until(delta(ada.peer, "title", "Bot's 2"));
    expect((await store.getContentEntry(entry.id))?.title).toBe("Bot's 2");
  });
});
