/**
 * RFC-0058 D6 on Node (`MemoryLiveRooms` with the store's options): in an entry's room at
 * `bodies`, a person is sent full carets only in their viewport and the ten nearest, everyone else
 * on their block, and at most one presence batch every 100 ms however fast others move.
 * Fake timers: the clock moves only when the test moves it.
 */
import type { LiveActor, LivePresence } from "@cloudhal/core-contracts";
import { SiteGraphStore, type SiteGraphStoreOptions, seedStarterSite } from "@cloudhal/core-ts";
import { bodySchema } from "@cloudhal/core-ts/body-doc";
import { JOIN_TTL_MS, NEAREST_CARETS, PRESENCE_GAP_MS } from "@cloudhal/core-ts/live";
import { CATALOG_SUPPORTED } from "@cloudhal/core-ts/surfaces";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveJoin } from "../src/live/hub.ts";
import type { LivePeer } from "../src/live/memory-conns.ts";
import { MemoryLiveRooms } from "../src/live/memory-rooms.ts";
import { type RoomAt, untilRoom } from "./room-waits.ts";

const PEOPLE = 14;
const PARAGRAPHS = 30;
const human = (i: number): LiveActor => ({
  kind: "human",
  id: `user_nodecaret${String(i).padStart(3, "0")}`,
  name: `Person ${i}`,
  color: "#2f6fdb",
  client: "studio",
});

type Frame = Record<string, unknown> & {
  kind: string;
  seq?: number;
  upsert?: LivePresence[];
  remove?: { actorId: string }[];
  presence?: LivePresence[];
  body?: { version: number; doc?: unknown };
};

interface TestPeer extends LivePeer {
  readonly frames: { at: number; frame: Frame }[];
}

function peer(): TestPeer {
  const p: TestPeer = {
    frames: [],
    send(text) {
      p.frames.push({ at: Date.now(), frame: JSON.parse(text) as Frame });
      return true;
    },
    close() {},
  };
  return p;
}

let rooms: MemoryLiveRooms | undefined;
/** The test's room, set by `setup`. */
let room: RoomAt | undefined;

/**
 * Waits for a frame: the fake clock moves 10 ms a turn, then stands still until the room has done
 * what the turn started (`untilRoom`, #773).
 */
function until<T>(read: () => T | undefined, ms = 40_000): Promise<T> {
  if (!room) throw new Error("no room");
  return untilRoom(room, read, ms);
}
beforeEach(() => {
  vi.useFakeTimers({
    now: Date.parse("2026-12-11T09:00:00Z"),
    toFake: ["setTimeout", "clearTimeout", "Date"],
  });
});
afterEach(() => {
  rooms?.close();
  room = undefined;
  vi.useRealTimers();
});

async function setup() {
  const sql = await BetterSqlite3Driver.open(":memory:");
  await migrate(sql, migrations);
  const options: SiteGraphStoreOptions = {
    sql,
    blobs: new MemoryBlobStore(),
    catalog: CATALOG_SUPPORTED,
  };
  const store = new SiteGraphStore(options);
  const site = await seedStarterSite(store, { name: "Node", slug: "node-carets" });
  const dee = { kind: "human" as const, id: "user_nodecaret999", name: "Dee" };
  const value = Array.from({ length: PARAGRAPHS }, (_, i) => `Paragraph ${i}.`).join("\n\n");
  const entry = await store.createContentEntry(
    {
      siteId: site.id,
      collection: "posts",
      slug: "node-carets",
      locale: "en",
      status: "draft",
      title: "Carets",
      body: { format: "markdown", value: `${value}\n` },
      fields: {},
      tags: [],
      author: dee,
    },
    { writer: { actor: dee, via: "studio" } },
  );
  const target = { room: { siteId: site.id, kind: "entry" as const, nodeId: entry.id } };
  rooms = new MemoryLiveRooms({ store: options });
  const live = rooms;
  room = { live, siteId: site.id, node: { kind: "entry", id: entry.id } };
  /** A person's tab: joined at `bodies`, said hello, holding the body. */
  const open = async (actor: LiveActor) => {
    const p = peer();
    const j: LiveJoin = {
      actor,
      access: "edit",
      jti: crypto.randomUUID(),
      conn: crypto.randomUUID(),
      until: Date.now() + JOIN_TTL_MS,
      coordination: true,
      bodies: true,
    };
    live.attach(target, j, p);
    const send = (frame: Record<string, unknown>) =>
      live.receive(target, j.conn, JSON.stringify({ schemaVersion: 1, ...frame }));
    send({ kind: "hello", lastSeq: 0 });
    const welcome = await until(() => p.frames.find((f) => f.frame.kind === "welcome")?.frame);
    if (!welcome.body?.doc) throw new Error("no body in the welcome");
    return { actor, peer: p, send, welcome };
  };
  return { site, entry, open };
}

type Tab = Awaited<ReturnType<Awaited<ReturnType<typeof setup>>["open"]>>;

/** The body's top-level blocks: their ids and where each starts. */
function blocksOf(doc: unknown): { ids: string[]; starts: number[] } {
  const node = bodySchema().nodeFromJSON(doc);
  const ids: string[] = [];
  const starts: number[] = [];
  node.forEach((child, offset) => {
    ids.push(child.attrs.blockId as string);
    starts.push(offset);
  });
  return { ids, starts };
}

/** What a tab holds of the room's presence: its welcome, then its deltas in order. */
function held(frames: readonly { frame: Frame }[]): Map<string, LivePresence> {
  const state = new Map<string, LivePresence>();
  for (const { frame } of frames) {
    if (frame.kind === "welcome") for (const p of frame.presence ?? []) state.set(p.actor.id, p);
    if (frame.kind !== "presenceDelta") continue;
    for (const k of frame.remove ?? []) state.delete(k.actorId);
    for (const p of frame.upsert ?? []) state.set(p.actor.id, p);
  }
  return state;
}

describe("viewport-filtered carets in a Node room (D6)", () => {
  it("sends full carets near the viewport, the rest per block, at most ten batches a second", async () => {
    const { site, entry, open } = await setup();
    const tabs: Tab[] = [];
    for (let i = 0; i < PEOPLE; i++) tabs.push(await open(human(i)));
    const [viewer, ...others] = tabs as [Tab, ...Tab[]];
    const { ids, starts } = blocksOf(viewer.welcome.body?.doc);
    expect(ids.every((id) => typeof id === "string")).toBe(true);
    const at = (b: number, k = 0) => ({
      siteId: site.id,
      node: { kind: "entry", id: entry.id },
      field: "body",
      block: ids[b],
      range: { anchor: (starts[b] as number) + 1 + k, head: (starts[b] as number) + 1 + k },
    });
    const say = (tab: Tab, b: number, k = 0, viewport?: [number, number]) =>
      tab.send({
        kind: "presence",
        at: at(b, k),
        activity: "editing",
        ...(viewport ? { viewport: { from: ids[viewport[0]], to: ids[viewport[1]] } } : {}),
      });

    // The viewer sees blocks 0–1; the 13 others sit on blocks 2, 4, … 26.
    say(viewer, 0, 0, [0, 1]);
    others.forEach((tab, i) => {
      say(tab, 2 * (i + 1));
    });
    await vi.advanceTimersByTimeAsync(PRESENCE_GAP_MS * 3);
    const state = held(viewer.peer.frames);
    const full = others.filter((t) => state.get(t.actor.id)?.at.range !== undefined);
    const folded = others.filter((t) => state.get(t.actor.id)?.at.range === undefined);
    expect(full.map((t) => state.get(t.actor.id)?.at.block)).toEqual(
      ids.slice(2, 2 + 2 * NEAREST_CARETS).filter((_, i) => i % 2 === 0),
    );
    expect(folded.map((t) => state.get(t.actor.id)?.at.block)).toEqual([ids[22], ids[24], ids[26]]);
    // Another viewer with no viewport gets every caret.
    const second = held((others[0] as Tab).peer.frames);
    expect([...second.values()].filter((p) => p.at.range).length).toBe(PEOPLE);

    // Everyone moves every 50 ms for two seconds: the viewer still gets a batch at most every
    // 100 ms, and a far caret typing along in its block never reaches it.
    const from = viewer.peer.frames.length;
    for (let step = 1; step <= 40; step++) {
      others.forEach((tab, i) => {
        say(tab, 2 * (i + 1), step % 8);
      });
      await vi.advanceTimersByTimeAsync(50);
    }
    const batches = viewer.peer.frames.slice(from).filter((f) => f.frame.kind === "presenceDelta");
    expect(batches.length).toBeGreaterThan(5);
    for (let i = 1; i < batches.length; i++)
      expect((batches[i]?.at as number) - (batches[i - 1]?.at as number)).toBeGreaterThanOrEqual(
        PRESENCE_GAP_MS,
      );
    const far = new Set(folded.map((t) => t.actor.id));
    const upserted = batches.flatMap((b) => b.frame.upsert ?? []).map((p) => p.actor.id);
    expect(upserted.filter((id) => far.has(id))).toEqual([]);
  });
});
