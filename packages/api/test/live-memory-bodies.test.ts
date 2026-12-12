/**
 * RFC-0058 D3 on Node (`MemoryLiveRooms` with the store's options, `cloudhal studio`): an entry's
 * body in its room at `bodies` (set on the join, below the API). An editor's join loads it and the
 * `welcome` carries it; two people's batches commit in order, a stale one rebased once, the
 * sender hearing `accepted` and the others `bodySteps`; a checkpoint after 2 s of quiet writes it
 * back as `via: "live"` and says `saved`; a refused suffix reaches its sender only; a room built
 * again after a restart starts a new count, and a returning client gets the whole document.
 * Fake timers: the clock moves only when a test waits for a frame.
 */
import type { ContentEntry, LiveActor } from "@cloudhal/core-contracts";
import { SiteGraphStore, type SiteGraphStoreOptions, seedStarterSite } from "@cloudhal/core-ts";
import {
  bodySchema,
  CommitClient,
  type StepBatch,
  stepsFromJSON,
} from "@cloudhal/core-ts/body-doc";
import { JOIN_TTL_MS } from "@cloudhal/core-ts/live";
import { CATALOG_SUPPORTED } from "@cloudhal/core-ts/surfaces";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveJoin } from "../src/live/hub.ts";
import type { LivePeer } from "../src/live/memory-conns.ts";
import { MemoryLiveRooms } from "../src/live/memory-rooms.ts";
import { type RoomAt, untilRoom } from "./room-waits.ts";

const human = (id: string, name: string): LiveActor => ({
  kind: "human",
  id,
  name,
  color: "#2f6fdb",
  client: "studio",
});
const ADA = human("user_nodebody001", "Ada");
const BEA = human("user_nodebody002", "Bea");
const schema = bodySchema();

type Frame = Record<string, unknown> & {
  kind: string;
  seq?: number;
  code?: string;
  version?: number;
  steps?: unknown[];
  refused?: number;
  clientId?: string;
  batchId?: string;
  body?: { version: number; doc?: unknown };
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

const insert = (pos: number, content: unknown[]) =>
  stepsFromJSON([{ stepType: "replace", from: pos, to: pos, slice: { content } }]);
const typing = (pos: number, text: string) => insert(pos, [{ type: "text", text }]);

let rooms: MemoryLiveRooms | undefined;
/** The test's entry, set by `setup`; its room is in `rooms`, which a restart builds again. */
let at: { siteId: string; node: { kind: "entry"; id: string } } | undefined;

/**
 * Waits for a frame: the fake clock moves 10 ms a turn, then stands still until the room has done
 * what the turn started (`untilRoom`, #773).
 */
function until<T>(read: () => T | undefined | Promise<T | undefined>, ms = 40_000): Promise<T> {
  const node = at;
  if (!node) throw new Error("no room");
  const room: RoomAt = {
    get live() {
      return rooms as MemoryLiveRooms;
    },
    ...node,
  };
  return untilRoom(room, read, ms);
}
beforeEach(() => {
  vi.useFakeTimers({
    now: Date.parse("2026-12-09T15:00:00Z"),
    toFake: ["setTimeout", "clearTimeout", "Date"],
  });
});
afterEach(() => {
  rooms?.close();
  at = undefined;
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
  const site = await seedStarterSite(store, { name: "Node", slug: "node-bodies" });
  const dee = { kind: "human" as const, id: "user_nodebody009", name: "Dee" };
  const entry = await store.createContentEntry(
    {
      siteId: site.id,
      collection: "posts",
      slug: "node-bodies",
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
  const target = { room: { siteId: site.id, kind: "entry" as const, nodeId: entry.id } };
  at = { siteId: site.id, node: { kind: "entry", id: entry.id } };
  const start = () => {
    rooms = new MemoryLiveRooms({ store: options });
    return rooms;
  };
  start();
  /** A person's tab on the entry: joined at `bodies`, said hello, and holds the body. */
  const open = async (actor: LiveActor, hello: Record<string, unknown> = {}) => {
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
    const live = rooms as MemoryLiveRooms;
    live.attach(target, j, p);
    const send = (frame: Record<string, unknown>) =>
      live.receive(target, j.conn, JSON.stringify({ schemaVersion: 1, ...frame }));
    send({ kind: "hello", lastSeq: 0, ...hello });
    const welcome = await until(() => p.frames.find((f) => f.kind === "welcome"));
    const body = welcome.body;
    if (!body?.doc) throw new Error("no body in the welcome");
    const client = new CommitClient(
      `tab-${actor.name}`,
      schema.nodeFromJSON(body.doc),
      body.version,
    );
    const steps = (batch: StepBatch) => send({ kind: "steps", ...batch });
    const leave = () => live.leave(target, j.conn, true);
    return { peer: p, client, steps, send, leave, welcome };
  };
  return { store, entry, open, start };
}

type Tab = Awaited<ReturnType<Awaited<ReturnType<typeof setup>>["open"]>>;

/** Hands a tab every body frame it got since `from` (its client takes them in order). */
function deliver(tab: Tab, from = 0): number {
  const frames = tab.peer.frames.slice(from);
  for (const f of frames) {
    if (f.kind === "accepted") {
      const { kind: _k, seq: _s, schemaVersion: _v, ...answer } = f;
      tab.client.answer({ kind: "accepted", refused: 0, ...answer } as never);
    } else if (f.kind === "bodySteps")
      tab.client.receive({
        version: f.version as number,
        steps: f.steps as unknown[],
        clientId: f.clientId ?? "room",
        batchId: f.batchId ?? `seq:${f.seq}`,
      });
  }
  return tab.peer.frames.length;
}

const count = (tab: Tab, kind: string) => tab.peer.frames.filter((f) => f.kind === kind).length;

describe("live bodies in a Node room (D3)", () => {
  it("commits two tabs' batches, a stale one rebased once, and checkpoints them after 2 s of quiet", async () => {
    const { store, entry, open } = await setup();
    const ada = await open(ADA);
    const bea = await open(BEA);
    expect(ada.welcome.body?.version).toBe(bea.welcome.body?.version);
    ada.client.apply(typing(1, "A"));
    bea.client.apply(typing(10, "B"));
    ada.steps(ada.client.send() as StepBatch);
    bea.steps(bea.client.send() as StepBatch);
    await until(() => (count(ada, "accepted") && count(bea, "accepted") ? true : undefined));
    await until(() => (count(ada, "bodySteps") && count(bea, "bodySteps") ? true : undefined));
    deliver(ada);
    deliver(bea);
    expect(ada.client.doc.toJSON()).toEqual(bea.client.doc.toJSON());
    expect(ada.client.doc.textContent).toBe("AOne.TwoB.");
    // Nobody waited for the store; it gets the body after 2 s of quiet, and both tabs hear `saved`.
    expect(((await store.getContentEntry(entry.id)) as ContentEntry).rev).toBe(entry.rev);
    const saved = await until(() => bea.peer.frames.find((f) => f.code === "saved"));
    expect(saved.version).toBe((ada.welcome.body?.version as number) + 2);
    const stored = (await store.getContentEntry(entry.id)) as ContentEntry;
    expect(stored.body.value).toBe("AOne.\n\nTwoB.\n");
    if (stored.body.format !== "markdown") throw new Error("markdown");
    expect(stored.body.blocks?.map((b) => [b.via, b.by?.id])).toEqual([
      ["live", ADA.id],
      ["live", BEA.id],
    ]);
  });

  it("reports a refused suffix to its sender only; the others get the committed prefix", async () => {
    const { open } = await setup();
    const ada = await open(ADA);
    const bea = await open(BEA);
    const end = ada.client.doc.content.size + 1;
    ada.client.apply([
      ...typing(1, "X"),
      ...insert(end, [{ type: "directiveLeaf", attrs: { name: "nope", props: {} } }]),
    ]);
    ada.steps(ada.client.send() as StepBatch);
    const accepted = await until(() => ada.peer.frames.find((f) => f.kind === "accepted"));
    expect(accepted).toMatchObject({ refused: 1, code: "unknown_component" });
    expect(accepted.steps).toHaveLength(1);
    const others = await until(() => bea.peer.frames.find((f) => f.kind === "bodySteps"));
    expect(others.steps).toHaveLength(1);
    expect(count(bea, "accepted")).toBe(0);
    deliver(ada);
    deliver(bea);
    expect(ada.client.doc.toJSON()).toEqual(bea.client.doc.toJSON());
    expect(ada.client.doc.textContent).toBe("XOne.Two.");
  });

  it("checkpoints when the last editor leaves, and a room built again starts a new count", async () => {
    const { store, entry, open, start } = await setup();
    const ada = await open(ADA);
    const v0 = ada.welcome.body?.version as number;
    ada.client.apply(typing(1, "A"));
    ada.steps(ada.client.send() as StepBatch);
    await until(() => (count(ada, "accepted") ? true : undefined));
    // The last editor leaves: the body is checkpointed at once, not after the quiet.
    ada.leave();
    const stored = await until(async () => {
      const e = (await store.getContentEntry(entry.id)) as ContentEntry;
      return e.rev !== entry.rev ? e : undefined;
    });
    expect(stored.body.value).toBe("AOne.\n\nTwo.\n");
    // A restart (Node's eviction): the room loads the stored body at a new count, so a tab of the
    // earlier room gets the whole document, never steps of another history.
    rooms?.close();
    start();
    const bea = await open(BEA, { bodyVersion: v0 + 1 });
    expect(bea.welcome.body?.version).not.toBe(v0 + 1);
    expect(bea.client.doc.textContent).toBe("AOne.Two.");
  });
});
