/**
 * RFC-0058 phase D's gate on Node rooms (#680), as `cloudhal studio` serves them: an observer and
 * three people's tabs on an article's `MemoryLiveRooms` room at `bodies` type through the
 * editor's `CommitClient` while an agent reads the live body and calls `edit_body` through `/mcp`
 * (the API's MCP mount, over the same rooms). The scenario and §11a's gates 1–7 are
 * `packages/core-ts/bench/live/phase-d`.
 *
 * Fake timers: the clock moves only when the gate waits (`wait`), 10 ms a turn with I/O between,
 * so the room's 50 ms batches, 250 ms op-log flushes and 2 s quiet checkpoints run on it and a run
 * takes the same turns on any runner. It never moves while a room's queue has work (#705): a room
 * job waits only on I/O (SQLite, WebCrypto on the thread pool), never on a timer, and a clock that
 * kept moving 10 ms per turn meanwhile could pass an agent's 10 s budget for the room's answer
 * (`ROOM_WRITE_BUDGET_MS`) on a runner whose thread pool lagged, failing gate 5 with
 * `room_unavailable` while the room was only awaiting its storage.
 *
 * Seeds: `LIVE_GATE_D_SEEDS` (how many; default 2) from `LIVE_GATE_D_FROM` (default 1).
 * `.github/workflows/live-spike.yml` runs more of them.
 */
import { AuditLog, type Principal } from "@cloudhal/agent-runtime";
import type { ContentEntry } from "@cloudhal/core-contracts";
import {
  LiveObserverSlot,
  SiteGraphStore,
  type SiteGraphStoreOptions,
  seedStarterSite,
} from "@cloudhal/core-ts";
import { FairQueue, FLUSH_MS, JOIN_TTL_MS, type Lane } from "@cloudhal/core-ts/live";
import { CATALOG_SUPPORTED } from "@cloudhal/core-ts/surfaces";
import { liveObserver } from "@cloudhal/mcp-server/tools";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Ledger } from "../../core-ts/bench/live/phase-d/ledger.ts";
import { Observer } from "../../core-ts/bench/live/phase-d/observer.ts";
import { lastCheckpoint, phaseDGate, until } from "../../core-ts/bench/live/phase-d/scenario.ts";
import {
  type BodyGateTarget,
  type CallResult,
  GATE_AUTHOR,
  GATE_PEOPLE,
  type GateFrame,
  toolErrorCode,
} from "../../core-ts/bench/live/phase-d/target.ts";
import { type PersonEdit, Typist } from "../../core-ts/bench/live/phase-d/typist.ts";
import {
  personEdit,
  prng,
  textPositions,
  wordMaker,
} from "../../core-ts/src/body-doc/gates/edits.ts";
import { RoomBody } from "../../mcp-server/src/live-room-body.ts";
import { RoomWrites } from "../../mcp-server/src/live-room-writes.ts";
import { ROOM_WRITE_BUDGET_MS } from "../../mcp-server/src/live-writes.ts";
import { createApi } from "../src/app.ts";
import type { LiveJoin } from "../src/live/hub.ts";
import { MemoryLiveRooms } from "../src/live/memory-rooms.ts";
import { type RoomAt, settleRoom } from "./room-waits.ts";

const OWNER = "user_gatedowner1";
const AGENT: Principal = {
  actor: { kind: "agent", id: "agent_gated00001", name: "Writer" },
  scopes: ["*"],
  mode: "auto",
  person: { id: OWNER, userId: OWNER, role: "owner", name: "Olive" },
};

const SEEDS = Number(process.env.LIVE_GATE_D_SEEDS ?? 2);
const FROM = Number(process.env.LIVE_GATE_D_FROM ?? 1);

const closers: (() => Promise<void> | void)[] = [];
/** Jobs in the rooms' queues (`FairQueue`), waiting or running: the rooms' own work (#705). */
let roomJobs = 0;
beforeEach(() => {
  vi.useFakeTimers({
    now: Date.parse("2026-12-11T12:00:00Z"),
    toFake: ["setTimeout", "clearTimeout", "Date"],
  });
  roomJobs = 0;
  const run = FairQueue.prototype.run;
  vi.spyOn(FairQueue.prototype, "run").mockImplementation(function <T>(
    this: FairQueue,
    lane: Lane,
    work: () => Promise<T>,
  ) {
    roomJobs++;
    const done = run.call(this, lane, work) as Promise<T>;
    const settled = () => {
      roomJobs--;
    };
    done.then(settled, settled);
    return done;
  });
});
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** One real I/O turn; the fake clock stands still. */
const ioTurn = () => new Promise((r) => setImmediate(r));

/**
 * The fake clock moves `ms`, 10 ms a turn, and only while no room has work queued (#705): what a
 * room job waits for is I/O, which these waits let finish however many turns it takes, so a room
 * budget is crossed only by the room's own timers. After each turn, one I/O turn for what is on
 * its way to the room and not in its queue yet (the agent's MCP call over `app.request`; waiting
 * for that call to end would wait on the room's timers too), then the room-queue wait for what the
 * turn started in the gate's room (`settleRoom`, #773), once it is seeded.
 */
async function wait(ms: number, room: () => RoomAt | undefined): Promise<void> {
  for (let waited = 0; waited < ms; waited += 10) {
    while (roomJobs > 0) await ioTurn();
    await vi.advanceTimersByTimeAsync(10);
    await ioTurn();
    const at = room();
    if (at) await settleRoom(at);
  }
}

async function nodeTarget(): Promise<BodyGateTarget> {
  const sql = await BetterSqlite3Driver.open(":memory:");
  await migrate(sql, migrations);
  const slot = new LiveObserverSlot();
  const options: SiteGraphStoreOptions = {
    sql,
    blobs: new MemoryBlobStore(),
    catalog: CATALOG_SUPPORTED,
    live: slot,
  };
  const store = new SiteGraphStore(options);
  const rooms = new MemoryLiveRooms({ store: options });
  closers.push(() => rooms.close());
  slot.attach(liveObserver(rooms.mcp, sql));
  const app = createApi({
    store,
    live: rooms.mcp,
    resolvePrincipal: async (c) => (c.req.header("x-test-key") === "agent" ? AGENT : undefined),
    mcp: { stateKey: "gate-d-node-test-key-at-least-32-bytes", audit: new AuditLog(sql) },
  });
  const client = new Client({ name: "Claude", version: "1.0.0" });
  const connected = client.connect(
    new StreamableHTTPClientTransport(new URL("http://studio.test/mcp"), {
      requestInit: { headers: { "x-test-key": "agent" } },
      fetch: async (url, init) => app.request(String(url), init),
    }),
  );
  let done = false;
  void connected.finally(() => {
    done = true;
  });
  while (!done) await wait(10, () => undefined);
  await connected;
  closers.push(() => client.close());
  let entry: ContentEntry | undefined;
  const gateRoom = (): RoomAt | undefined =>
    entry && { live: rooms, siteId: entry.siteId, node: { kind: "entry", id: entry.id } };
  const room = () => ({
    room: { siteId: entry?.siteId ?? "", kind: "entry" as const, nodeId: entry?.id ?? "" },
  });
  return {
    agentId: AGENT.actor.id,
    async seed(markdown) {
      const site = await seedStarterSite(store, { name: "Gate", slug: "gate-d" });
      // The site at `bodies`, its settings row written directly.
      await sql.run(
        "INSERT INTO live_settings (site_id, live, max_agents, rev, updated_at, updated_by) VALUES (?, 'bodies', 50, 1, ?, ?)",
        [site.id, new Date().toISOString(), OWNER],
      );
      entry = await store.createContentEntry(
        {
          siteId: site.id,
          collection: "posts",
          slug: "gate-d",
          locale: "en",
          status: "draft",
          title: "Gate D",
          body: { format: "markdown", value: markdown },
          fields: {},
          tags: [],
          author: GATE_AUTHOR,
        },
        { writer: { actor: GATE_AUTHOR, via: "studio" } },
      );
      return entry;
    },
    async join(actor, onFrame) {
      const join: LiveJoin = {
        actor,
        access: "edit",
        jti: crypto.randomUUID(),
        conn: crypto.randomUUID(),
        until: Date.now() + JOIN_TTL_MS,
        coordination: true,
        bodies: true,
      };
      const target = room();
      let open = true;
      rooms.attach(target, join, {
        send(text) {
          if (open) onFrame(JSON.parse(text));
          return open;
        },
        close() {
          open = false;
        },
      });
      return {
        send: (frame) => {
          if (open)
            rooms.receive(target, join.conn, JSON.stringify({ schemaVersion: 1, ...frame }));
        },
        close: () => {
          if (!open) return;
          open = false;
          rooms.leave(target, join.conn, true);
        },
      };
    },
    async call(tool, args): Promise<CallResult> {
      const res = await client.callTool({ name: tool, arguments: args });
      const text = (res.content as { text?: string }[])[0]?.text ?? "";
      const data = (res.structuredContent ?? {}) as Record<string, unknown>;
      return res.isError
        ? { error: true, text, data, code: toolErrorCode(text) }
        : { error: false, text, data };
    },
    async stored() {
      const id = entry?.id ?? "";
      const now = (await store.getContentEntry(id)) as ContentEntry;
      const audit = await sql.all<{ seq: number; actor_id: string; tool: string }>(
        "SELECT seq, actor_id, tool FROM audit WHERE node_id = ? AND seq IS NOT NULL ORDER BY seq",
        [id],
      );
      const proposals = await sql.all<{ id: string; actor: string }>(
        "SELECT id, actor FROM body_proposals WHERE node_id = ?",
        [id],
      );
      return { entry: now, audit, proposals };
    },
    wait: (ms) => wait(ms, gateRoom),
    now: () => Date.now(),
  };
}

describe("phase D gate on Node rooms (RFC-0058 #680)", () => {
  for (let seed = FROM; seed < FROM + SEEDS; seed++)
    it(`§11a gates 1–7 on a live body: three people, an observer and an agent, seed ${seed}`, async () => {
      const t = await nodeTarget();
      const report = await phaseDGate(t, { seed });
      console.log(JSON.stringify(report));
      expect(report.failures).toEqual([]);
      // The run exercised what it judges (counts the seed fixes, not the runner's speed).
      expect(report.batches).toBeGreaterThan(0);
      expect(report.checkpoints).toBeGreaterThan(0);
      expect(report.agent.calls).toBeGreaterThan(0);
    }, 120_000);
});

/**
 * Holds the first snapshot a store makes from here on for `turns` real I/O turns, then makes it:
 * inside a room, the segment's opening snapshot (`SegmentSnapshots.opening`), so a room job that
 * awaits slow storage.
 */
function holdFirstSnapshot(turns: number) {
  const original = SiteGraphStore.prototype.createSnapshot;
  const state = { held: false, released: false };
  vi.spyOn(SiteGraphStore.prototype, "createSnapshot").mockImplementation(async function (
    this: SiteGraphStore,
    ...args: Parameters<SiteGraphStore["createSnapshot"]>
  ) {
    if (!state.held) {
      state.held = true;
      for (let i = 0; i < turns; i++) await ioTurn();
      state.released = true;
    }
    return original.apply(this, args);
  });
  return state;
}

/** `call`'s answer, the gate's clock moving meanwhile as it does while the agent waits. */
async function answered<T>(t: BodyGateTarget, call: Promise<T>): Promise<T> {
  let out: { ok: true; value: T } | { ok: false; error: unknown } | undefined;
  call.then(
    (value) => {
      out = { ok: true, value };
    },
    (error: unknown) => {
      out = { ok: false, error };
    },
  );
  while (!out) await t.wait(10);
  if (!out.ok) throw out.error;
  return out.value;
}

describe("the gate's clock while a Node room awaits I/O (#705)", () => {
  it("an agent's edit_body whose room job waits long on storage is answered within its budget", async () => {
    const t = await nodeTarget();
    const entry = await t.seed("One.\n\nTwo.\n");
    let welcomed = false;
    const ada = await t.join(GATE_PEOPLE[0], (f: GateFrame) => {
      if (f.kind === "welcome") welcomed = true;
    });
    ada.send({ kind: "hello", lastSeq: 0 });
    while (!welcomed) await t.wait(10);
    const at = { siteId: entry.siteId, entryId: entry.id };
    const read = await answered(t, t.call("get_body", at));
    const [block] = read.data.blocks as { id: string; hash: string }[];
    if (!block) throw new Error("no block read");
    // The agent's write opens the room's session segment: its snapshot is made inside the room's
    // queue, and that storage takes 5,000 I/O turns. A clock moving 10 ms per turn meanwhile (the
    // gate's `wait` before #705) passes the 10 s budget and the call fails `room_unavailable`.
    const hold = holdFirstSnapshot(5_000);
    const began = t.now();
    const res = await answered(
      t,
      t.call("edit_body", {
        ...at,
        rev: read.data.rev,
        ops: [{ op: "replace", block: block.id, ifHash: block.hash, markdown: "One more." }],
      }),
    );
    expect(res.error ? res.text : "answered").toBe("answered");
    expect(hold).toEqual({ held: true, released: true });
    expect(t.now() - began).toBeLessThan(ROOM_WRITE_BUDGET_MS);
    ada.close();
  }, 60_000);
});

/** The gate's `personEdit` with its choices scripted: `pick(doc)` is the place, `kind` the edit. */
function scripted(
  kind: "type" | "split",
  pick: (doc: Parameters<PersonEdit>[0]) => number,
): PersonEdit {
  return (doc, _rand, word) => {
    const positions = textPositions(doc);
    const at = (positions.indexOf(pick(doc)) + 0.5) / positions.length;
    // personEdit's draws: the kind (< 0.6 types, 0.8–0.9 splits), the place, a second word (no).
    const draws = kind === "type" ? [0.1, at, 0.9] : [0.85, at];
    return personEdit(doc, () => draws.shift() ?? 0.99, word);
  };
}

describe("the gate's last checkpoint on Node rooms (#707)", () => {
  it("people leave only once the room stored their last steps, so a later naming step reaches them too", async () => {
    const t = await nodeTarget();
    const entry = await t.seed("One.\n\nTwo.\n");
    const ledger = new Ledger();
    const observer = new Observer(t, ledger, { sample: false });
    const progress = () => `${observer.history?.version}|${ledger.savedVersions.length}`;
    const wait = async (label: string, done: () => boolean) => {
      if (!(await until(t, done, progress))) throw new Error(`stalled: ${label}`);
    };
    await observer.join();
    await wait("the observer's welcome", () => observer.history !== undefined);
    let edit: PersonEdit = scripted("type", () => 1);
    const ada = new Typist({
      actor: GATE_PEOPLE[0],
      rand: prng(707),
      word: wordMaker(),
      ledger,
      t,
      seed: 707,
      entry,
      edit: (doc, rand, word) => edit(doc, rand, word),
      mix: { edit: 1, presence: 0, drop: 0 },
    });
    await ada.join();
    await wait("Ada's welcome", () => ada.welcomed);
    const people = [ada];
    // A word, checkpointed after the room's 2 s of quiet.
    await ada.act();
    await lastCheckpoint({ people, observer, ledger, wait, stored: () => t.stored() });
    const checkpoints = ledger.savedVersions.length;
    expect(checkpoints).toBeGreaterThan(0);
    // Then a split at the start of the second block: the empty half keeps the block's id and
    // "Two." moves to a new block with none. The stored markdown is the same, so the last
    // checkpoint's text is the document's, but the room has a step to store and, once it is
    // stored, gives "Two." its new id as a naming step.
    edit = scripted("split", (doc) => doc.child(0).nodeSize + 1);
    await ada.act();
    await wait("the split answered", () => !ada.busy);
    await lastCheckpoint({ people, observer, ledger, wait, stored: () => t.stored() });
    ada.close();
    // Seed 3 (#707): the gate let people leave on the text alone; the room's quiet checkpoint
    // landed after they left and before the observer did, and its naming step reached the
    // observer and the late tab, never the people.
    await t.wait(2_500);
    const h = observer.history;
    if (!h) throw new Error("no history");
    expect(ledger.savedVersions.length).toBeGreaterThan(checkpoints);
    // The room named a block after storing the split (`blockId` only: the text is the same) …
    expect(h.written).toBeLessThan(h.version);
    // … and Ada heard it before she left: gate 1 holds.
    expect(ada.client?.version).toBe(h.version);
    expect(JSON.stringify(ada.doc?.toJSON())).toBe(JSON.stringify(h.doc.toJSON()));
    observer.close();
  }, 60_000);
});

/**
 * `t` as workerd delivers frames at worst (#710): each frame is a message of its own, in order per
 * socket, so the frames after a `saved` notice in the room's batch may still be on their way when
 * the gate next looks. Here every frame a socket gets after `saved` waits for the gate's next
 * `wait`, on every socket at once: the gate always looks between them.
 */
function savedAlone(t: BodyGateTarget): BodyGateTarget {
  let held: (() => void)[] = [];
  const holding = new Set<object>();
  return {
    ...t,
    async join(actor, onFrame) {
      const socket = {};
      return t.join(actor, (f) => {
        if (holding.has(socket)) {
          held.push(() => onFrame(f));
          return;
        }
        onFrame(f);
        if (f.kind === "notice" && f.code === "saved") holding.add(socket);
      });
    },
    async wait(ms) {
      const release = held;
      held = [];
      holding.clear();
      for (const deliver of release) deliver();
      await t.wait(ms);
    },
  };
}

describe("the gate's last checkpoint when its naming comes as frames of its own (#710)", () => {
  it("people leave only once they hold the ids the store gave the blocks", async () => {
    const t = savedAlone(await nodeTarget());
    const entry = await t.seed("One.\n\nTwo.\n");
    const ledger = new Ledger();
    const observer = new Observer(t, ledger, { sample: false });
    const progress = () => `${observer.history?.version}|${ledger.savedVersions.length}`;
    const wait = async (label: string, done: () => boolean) => {
      if (!(await until(t, done, progress))) throw new Error(`stalled: ${label}`);
    };
    await observer.join();
    await wait("the observer's welcome", () => observer.history !== undefined);
    const ada = new Typist({
      actor: GATE_PEOPLE[0],
      rand: prng(710),
      word: wordMaker(),
      ledger,
      t,
      seed: 710,
      entry,
      // A split at the start of the second block: "Two." moves to a new block with no id.
      edit: scripted("split", (doc) => doc.child(0).nodeSize + 1),
      mix: { edit: 1, presence: 0, drop: 0 },
    });
    const people = [ada];
    await ada.join();
    await wait("Ada's welcome", () => ada.welcomed);
    await ada.act();
    await wait("the split answered", () => !ada.busy);
    // The room's quiet checkpoint stores the split, says `saved`, then names "Two." in a frame of
    // its own. Seed 1 on workerd (#710): everyone was level at the checkpoint's version and the
    // people left before the naming reached them; the observer and the late tab had it.
    await lastCheckpoint({ people, observer, ledger, wait, stored: () => t.stored() });
    ada.close();
    await t.wait(100);
    const h = observer.history;
    if (!h) throw new Error("no history");
    // The room named a block after its last checkpoint (`blockId` only) …
    expect(h.written).toBeLessThan(h.version);
    expect(ledger.savedVersions.at(-1)).toBe(h.written);
    // … and Ada heard it before she left: gate 1 holds.
    expect(ada.client?.version).toBe(h.version);
    expect(JSON.stringify(ada.doc?.toJSON())).toBe(JSON.stringify(h.doc.toJSON()));
    observer.close();
  }, 60_000);
});

describe("an agent's steps on Node rooms (#730)", () => {
  it("people hear an agent's committed steps in the room's next batch, before its reply", async () => {
    const t = await nodeTarget();
    const entry = await t.seed("One.\n\nTwo.\n");
    let welcomed = false;
    const heard: string[] = [];
    const ada = await t.join(GATE_PEOPLE[0], (f: GateFrame) => {
      if (f.kind === "welcome") welcomed = true;
      if (f.kind === "bodySteps") heard.push(String(f.clientId));
    });
    ada.send({ kind: "hello", lastSeq: 0 });
    while (!welcomed) await t.wait(10);
    const at = { siteId: entry.siteId, entryId: entry.id };
    const read = await answered(t, t.call("get_body", at));
    const [block] = read.data.blocks as { id: string; hash: string }[];
    if (!block) throw new Error("no block read");
    // The agent's write reaches the room's queue more than `FLUSH_MS` after its call touched the
    // room's presence (seed 15 on CI: a slower runner's I/O between the two), so the batch that
    // touch asked for has gone out by then, empty.
    const write = RoomWrites.prototype.write;
    vi.spyOn(RoomWrites.prototype, "write").mockImplementation(async function (
      this: RoomWrites,
      ...args: Parameters<RoomWrites["write"]>
    ) {
      const until = Date.now() + FLUSH_MS + 10;
      while (Date.now() < until) await ioTurn();
      return write.apply(this, args);
    });
    // When the room commits the agent's batch (in its queue: the clock stands still meanwhile).
    let committedAt: number | undefined;
    const commit = RoomBody.prototype.commitAgent;
    vi.spyOn(RoomBody.prototype, "commitAgent").mockImplementation(function (
      this: RoomBody,
      ...args: Parameters<RoomBody["commitAgent"]>
    ) {
      committedAt = Date.now();
      return commit.apply(this, args);
    });
    let replied = false;
    const call = t.call("edit_body", {
      ...at,
      rev: read.data.rev,
      ops: [{ op: "replace", block: block.id, ifHash: block.hash, markdown: "One more." }],
    });
    void call.finally(() => {
      replied = true;
    });
    while (committedAt === undefined) await t.wait(10);
    // Nothing else changes in the room from here: the agent's steps go out in its next batch,
    // within `FLUSH_MS`. Before #730 they waited in the room until the agent was answered (once
    // its op was stored, 250 ms on), and a gate that let people leave on that answer left them a
    // step behind the room (seed 15).
    while (Date.now() < committedAt + FLUSH_MS) await t.wait(10);
    expect(heard).toEqual(["mcp_agent"]);
    expect(replied).toBe(false);
    const res = await answered(t, call);
    expect(res.error ? res.text : "answered").toBe("answered");
    ada.close();
  }, 60_000);
});
