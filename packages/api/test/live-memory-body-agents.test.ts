/**
 * RFC-0058 D4 on Node (`MemoryLiveRooms` with the store's options and its observer, as
 * `cloudhal studio` wires them): what reaches a body people edit live besides their own batches.
 *
 * - An agent's `edit_body` (`mcp.write`) on another paragraph than the one a person types in is
 *   checked against the room's hashes, applied as steps the person hears by the agent, and saved
 *   with the person's typing by the next checkpoint: nothing is lost, and the audit has both.
 * - A REST save of the entry (an API key's `PUT`) while the person's typing is unsaved makes the
 *   room checkpoint first, so the save gets a 409; saved again on the new `rev`, it comes into the
 *   room as steps by its writer after `changed`, and the person's next typing keeps it.
 * - #699: a REST save that arrives while the room's own checkpoint is being stored waits for it in
 *   the room's queue and gets its 409; one the store stopped waiting for (its 2 s budget) commits
 *   first, and the room takes it in and keeps every word typed: as steps by its writer after
 *   `changed` (#702), once.
 *
 * Fake timers: the clock moves only when a test waits for a frame or an answer, never while the
 * store waits for the room.
 */
import { type Principal, roleScopes } from "@cloudhal/agent-runtime";
import type { ContentEntry, LiveActor } from "@cloudhal/core-contracts";
import {
  LIVE_OBSERVER_BUDGET_MS,
  LiveObserverSlot,
  SiteGraphStore,
  type SiteGraphStoreOptions,
  seedStarterSite,
} from "@cloudhal/core-ts";
import { bodySchema, CommitClient, stepsFromJSON } from "@cloudhal/core-ts/body-doc";
import { JOIN_TTL_MS, type RoomWriteAnswer, type RoomWriteRequest } from "@cloudhal/core-ts/live";
import { CATALOG_SUPPORTED } from "@cloudhal/core-ts/surfaces";
import { liveObserver } from "@cloudhal/mcp-server/tools";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApi } from "../src/app.ts";
import type { LiveJoin } from "../src/live/hub.ts";
import type { LivePeer } from "../src/live/memory-conns.ts";
import { MemoryLiveRooms } from "../src/live/memory-rooms.ts";
import { type RoomAt, untilRoom } from "./room-waits.ts";

const ADA: LiveActor = {
  kind: "human",
  id: "user_nodeagent01",
  name: "Ada",
  color: "#2f6fdb",
  client: "studio",
};
const BOT: LiveActor = { kind: "agent", id: "agent_nodebody01", name: "Bot", color: "#336699" };
const OLIVE = "user_nodeagent03";
const PEOPLE: Record<string, Principal> = {
  "olive-key": {
    actor: { kind: "human", id: OLIVE, name: "Olive" },
    scopes: roleScopes("owner"),
    keyId: "key_nodeagent001",
  },
};
const schema = bodySchema();

type Frame = Record<string, unknown> & {
  kind: string;
  seq?: number;
  version?: number;
  steps?: unknown[];
  clientId?: string;
  batchId?: string;
  actor?: { id: string };
  body?: { version: number; doc?: unknown };
};

const typing = (pos: number, text: string) =>
  stepsFromJSON([
    { stepType: "replace", from: pos, to: pos, slice: { content: [{ type: "text", text }] } },
  ]);

/** The test's room, set by `setup`. */
let room: RoomAt | undefined;

/**
 * Waits for `read`: the fake clock moves 10 ms a turn, then stands still until the room has done
 * what the turn started (`untilRoom`, #773).
 */
function until<T>(read: () => T | undefined | Promise<T | undefined>, ms = 40_000): Promise<T> {
  if (!room) throw new Error("no room");
  return untilRoom(room, read, ms);
}

/** Waits for a promise without letting it race the fake clock. */
async function settled<T>(p: T | Promise<T>): Promise<T> {
  let out: { v: T } | undefined;
  void Promise.resolve(p).then((v) => {
    out = { v };
  });
  return (await until(() => out)).v;
}

let rooms: MemoryLiveRooms | undefined;
beforeEach(() => {
  vi.useFakeTimers({
    now: Date.parse("2026-12-09T15:00:00Z"),
    toFake: ["setTimeout", "clearTimeout", "Date"],
  });
});
afterEach(() => {
  rooms?.close();
  room = undefined;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function setup() {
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
  const site = await seedStarterSite(store, { name: "Node", slug: "node-body-agents" });
  // The site at `bodies`, its settings row written directly.
  await sql.run(
    "INSERT INTO live_settings (site_id, live, max_agents, rev, updated_at, updated_by) VALUES (?, 'bodies', 50, 1, ?, ?)",
    [site.id, new Date().toISOString(), OLIVE],
  );
  const dee = { kind: "human" as const, id: "user_nodeagent09", name: "Dee" };
  const entry = await store.createContentEntry(
    {
      siteId: site.id,
      collection: "posts",
      slug: "node-body-agents",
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
  const live = new MemoryLiveRooms({ store: options });
  rooms = live;
  room = { live, siteId: site.id, node: { kind: "entry", id: entry.id } };
  // The store's calls to the room, seen by the tests that force an interleaving (#699).
  const asks: Array<() => void> = [];
  const tells: Array<() => void> = [];
  const { yieldTo, external } = live.mcp;
  if (!yieldTo || !external) throw new Error("no outside writes");
  slot.attach(
    liveObserver(
      {
        ...live.mcp,
        yieldTo: (...a) => {
          for (const f of asks.splice(0)) f();
          return yieldTo(...a);
        },
        external: (...a) => {
          for (const f of tells.splice(0)) f();
          return external(...a);
        },
      },
      sql,
    ),
  );
  /** The store asks the room before an outside write (`beforeWrite`). */
  const asked = () => new Promise<void>((r) => asks.push(r));
  /** An outside write committed: the store tells the room (`nodeChanged`). */
  const told = () => new Promise<void>((r) => tells.push(r));
  const target = { room: { siteId: site.id, kind: "entry" as const, nodeId: entry.id } };
  const frames: Frame[] = [];
  const peer: LivePeer = {
    send(text) {
      frames.push(JSON.parse(text) as Frame);
      return true;
    },
    close() {},
  };
  const join: LiveJoin = {
    actor: ADA,
    access: "edit",
    jti: crypto.randomUUID(),
    conn: crypto.randomUUID(),
    until: Date.now() + JOIN_TTL_MS,
    coordination: true,
    bodies: true,
  };
  live.attach(target, join, peer);
  const send = (frame: Record<string, unknown>) =>
    live.receive(target, join.conn, JSON.stringify({ schemaVersion: 1, ...frame }));
  send({ kind: "hello", lastSeq: 0 });
  const welcome = await until(() => frames.find((f) => f.kind === "welcome"));
  if (!welcome.body?.doc) throw new Error("no body in the welcome");
  const client = new CommitClient(
    "tab-ada",
    schema.nodeFromJSON(welcome.body.doc),
    welcome.body.version,
  );
  let read = 0;
  /** Ada's tab takes every body frame since the last time. */
  const deliver = () => {
    for (const f of frames.slice(read)) {
      if (f.kind === "accepted") {
        const { kind: _k, seq: _s, schemaVersion: _v, ...answer } = f;
        client.answer({ kind: "accepted", refused: 0, ...answer } as never);
      } else if (f.kind === "bodySteps")
        client.receive({
          version: f.version as number,
          steps: f.steps as unknown[],
          clientId: f.clientId ?? "room",
          batchId: f.batchId ?? `seq:${f.seq}`,
        });
    }
    read = frames.length;
  };
  /** Ada types `text` at `pos` and waits for the room's `accepted`. */
  const type = async (pos: number, text: string) => {
    client.apply(typing(pos, text));
    const batch = client.send();
    if (!batch) throw new Error("nothing to send");
    send({ kind: "steps", ...batch });
    await until(() => frames.find((f) => f.kind === "accepted" && f.batchId === batch.batchId));
    deliver();
  };
  const stored = async () => (await store.getContentEntry(entry.id)) as ContentEntry;
  const app = createApi({
    store,
    live: live.mcp,
    resolvePrincipal: async (c) => PEOPLE[c.req.header("x-test-user") ?? ""],
  });
  const put = (next: ContentEntry) =>
    app.request(`http://studio.test/api/sites/${site.id}/entries/${entry.id}`, {
      method: "PUT",
      headers: { "x-test-user": "olive-key", "content-type": "application/json" },
      body: JSON.stringify(next),
    });
  /** E8: Olive accepts (`ops`: some of) a body proposal over REST, as the run review does. */
  const accept = (proposalId: string, ops?: number[]) =>
    app.request(`http://studio.test/api/sites/${site.id}/proposals/${proposalId}/accept`, {
      method: "POST",
      headers: { "x-test-user": "olive-key", "content-type": "application/json" },
      body: JSON.stringify(ops ? { ops } : {}),
    });
  return {
    sql,
    live,
    store,
    site,
    entry,
    frames,
    client,
    deliver,
    type,
    stored,
    put,
    accept,
    asked,
    told,
  };
}

/**
 * Holds the room's own checkpoint at its store write (`updateContentEntry` with `via: "live"`)
 * until `release`; other writes go through. Only the first one is held.
 */
function holdCheckpoint() {
  const original = SiteGraphStore.prototype.updateContentEntry;
  const state = { started: false, released: false };
  let release = () => {};
  const gate = new Promise<void>((r) => {
    release = () => {
      state.released = true;
      r();
    };
  });
  vi.spyOn(SiteGraphStore.prototype, "updateContentEntry").mockImplementation(async function (
    this: SiteGraphStore,
    entry,
    options,
  ) {
    if (options?.writer?.via === "live" && !state.started) {
      state.started = true;
      await gate;
    }
    return original.call(this, entry, options);
  });
  return { state, release };
}

/** Counts the store writes accepting a proposal makes (`via: "proposal"`). */
function proposalWrites() {
  const original = SiteGraphStore.prototype.updateContentEntry;
  const seen = { count: 0 };
  vi.spyOn(SiteGraphStore.prototype, "updateContentEntry").mockImplementation(async function (
    this: SiteGraphStore,
    entry,
    options,
  ) {
    if (options?.writer?.via === "proposal") seen.count++;
    return original.call(this, entry, options);
  });
  return seen;
}

/**
 * Real I/O turns with the fake clock standing still: a window for an answer that must not come,
 * not a wait for work to finish. The room's queue is held by the test (its checkpoint), so the
 * room-queue wait (`untilRoom`) would wait behind it for good, and the question is in that queue
 * once `asked` resolves (the store asks in the same call). A slow runner only narrows the window;
 * it cannot fail the test (#773).
 */
async function ioTurns(n: number): Promise<void> {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
}

describe("agents and outside writes on a live body, on Node (D4)", () => {
  it("applies an agent's edit_body beside a person typing in another paragraph, losing nothing", async () => {
    const { sql, live, site, entry, frames, client, deliver, type, stored } = await setup();
    await type(1, "A");
    const blocks = entry.body.blocks ?? [];
    const node = { kind: "entry" as const, id: entry.id };
    const request: RoomWriteRequest = {
      requestId: "rw_nodebodyagent_0001",
      actor: BOT,
      writer: { actor: { kind: "agent", id: BOT.id, name: "Bot" }, scopes: ["*"] },
      client: "mcp test",
      tool: "edit_body",
      args: {
        siteId: site.id,
        entryId: entry.id,
        rev: entry.rev,
        ops: [{ op: "replace", block: blocks[1]?.id, ifHash: blocks[1]?.hash, markdown: "Dos." }],
      },
      formsWrite: false,
      at: { siteId: site.id, node },
      touch: { call: { tool: "edit_body", ops: 1 } },
    };
    const write = live.mcp.write;
    if (!write) throw new Error("no writes");
    const answer: RoomWriteAnswer = await settled(write(site.id, node, request));
    expect(answer).toMatchObject({ status: "applied", seq: 2 });
    // Ada hears the agent's edit as steps by the agent, and types on.
    const theirs = await until(() =>
      frames.find((f) => f.kind === "bodySteps" && f.actor?.id === BOT.id),
    );
    expect(theirs.clientId).toBe("mcp_agent");
    deliver();
    expect(client.doc.textContent).toBe("AOne.Dos.");
    // The agent reads the body as the room holds it.
    expect(
      await settled(live.mcp.readBody?.(site.id, node) ?? Promise.resolve(undefined)),
    ).toMatchObject({
      markdown: "AOne.\n\nDos.\n",
    });
    await type(2, "!");
    const saved = await until(async () => {
      const e = await stored();
      return e.body.value === "A!One.\n\nDos.\n" ? e : undefined;
    });
    if (saved.body.format !== "markdown") throw new Error("markdown");
    expect(saved.body.blocks?.map((b) => [b.id, b.by?.id, b.via])).toEqual([
      [blocks[0]?.id, ADA.id, "live"],
      [blocks[1]?.id, BOT.id, "live"],
    ]);
    const rows = await sql.all<{ actor_id: string; channel: string; tool: string }>(
      "SELECT actor_id, channel, tool FROM audit WHERE node_id = ? AND seq IS NOT NULL ORDER BY seq",
      [entry.id],
    );
    expect(rows.map((r) => [r.actor_id, r.channel, r.tool])).toContainEqual([
      BOT.id,
      "mcp",
      "edit_body",
    ]);
    expect(rows.filter((r) => r.actor_id === ADA.id).length).toBeGreaterThan(0);
  });

  it("checkpoints before a REST save over unsaved typing (409), then takes the save in as steps", async () => {
    const { entry, frames, client, deliver, type, stored, put } = await setup();
    await type(1, "A");
    // Olive's API key saves the entry as she read it: the room's unsaved typing would be lost.
    // Awaited with the fake clock standing still, never through `until`/`settled` (#699): they move
    // the clock while the save runs, and on a slow runner the time this save takes (the room's
    // checkpoint hashes and snapshots first) could pass 2 s. That is both the room's quiet window and
    // the store's budget for the room's answer (`LIVE_OBSERVER_BUDGET_MS`); past the budget the
    // store stops waiting and the save may commit before the checkpoint, a 200 (the tests below
    // force both orders). Nothing on this path waits for a timer.
    const first = await put({ ...entry, body: { format: "markdown", value: "One.\n\nDeux.\n" } });
    expect(first.status).toBe(409);
    const now = await stored();
    expect(now.body.value).toBe("AOne.\n\nTwo.\n");
    // Read again, saved again: it comes into the room as steps by Olive, after `changed`.
    const seen = frames.length;
    const again = await put({ ...now, body: { format: "markdown", value: "AOne.\n\nDeux.\n" } });
    expect(again.status).toBe(200);
    const theirs = await until(() =>
      frames.slice(seen).find((f) => f.kind === "bodySteps" && f.actor?.id === OLIVE),
    );
    const changed = frames.slice(seen).findIndex((f) => f.kind === "changed");
    expect(changed).toBeGreaterThanOrEqual(0);
    expect(changed).toBeLessThan(frames.slice(seen).indexOf(theirs));
    deliver();
    expect(client.doc.textContent).toBe("AOne.Deux.");
    // Ada types on; the next checkpoint keeps both.
    await type(1, "^");
    await until(async () =>
      (await stored()).body.value === "^AOne.\n\nDeux.\n" ? true : undefined,
    );
  });

  it("a REST save during the room's own checkpoint waits for it, then gets its 409 (#699)", async () => {
    const { entry, client, deliver, type, stored, put, asked } = await setup();
    const hold = holdCheckpoint();
    await type(1, "A");
    // The quiet window passes: the room's own checkpoint starts and is held at its store write.
    await until(() => (hold.state.started ? true : undefined));
    const asking = asked();
    const answer = put({ ...entry, body: { format: "markdown", value: "One.\n\nDeux.\n" } });
    // From here the fake clock stands still, so the store's 2 s wait for the room never runs out.
    await asking;
    // The room's queue holds the question behind its checkpoint: no answer while it is held.
    let answered = false;
    void Promise.resolve(answer).then(() => {
      answered = true;
    });
    await ioTurns(50);
    expect(answered).toBe(false);
    hold.release();
    const first = await answer;
    expect(first.status).toBe(409);
    expect((await stored()).body.value).toBe("AOne.\n\nTwo.\n");
    deliver();
    expect(client.doc.textContent).toBe("AOne.Two.");
  });

  it("a REST save the store stopped waiting for lands, and the room keeps every word typed (#699, #702)", async () => {
    const { entry, frames, client, deliver, type, stored, put, asked, told } = await setup();
    const hold = holdCheckpoint();
    await type(1, "A");
    await until(() => (hold.state.started ? true : undefined));
    const seen = frames.length;
    const asking = asked();
    const telling = told();
    const answer = put({ ...entry, body: { format: "markdown", value: "One.\n\nDeux.\n" } });
    await asking;
    // The room does not answer within the store's budget (§5: the write goes on as before rooms).
    // CI's 200 in #699: `settled` moved the clock past this budget while the checkpoint ran.
    await vi.advanceTimersByTimeAsync(LIVE_OBSERVER_BUDGET_MS);
    await telling;
    hold.release();
    expect((await answer).status).toBe(200);
    // The room's checkpoint met the new `rev`: it reloads, takes the save in as steps, and its
    // next checkpoint stores both.
    await until(async () =>
      (await stored()).body.value === "AOne.\n\nDeux.\n" ? true : undefined,
    );
    const theirs = await until(() =>
      frames.find((f) => f.kind === "bodySteps" && f.clientId === "outside"),
    );
    deliver();
    expect(client.doc.textContent).toBe("AOne.Deux.");
    // #702: the reload credits the save to Olive, as the stored blocks name her (not the room,
    // `sys_liveroom`), and says `changed` by her first. The store's own `nodeChanged` for that
    // `rev` (it told the room before the PUT answered) is an echo: no second `changed`, no steps
    // applied twice.
    expect(theirs.actor?.id).toBe(OLIVE);
    const since = frames.slice(seen);
    const changed = since.filter((f) => f.kind === "changed");
    expect(changed.map((f) => [f.actor?.id, f.via])).toEqual([[OLIVE, "api"]]);
    expect(since.indexOf(changed[0] as Frame)).toBeLessThan(since.indexOf(theirs));
    expect(since.filter((f) => f.kind === "bodySteps" && f.clientId === "outside")).toHaveLength(1);
  });

  it("accepts a run's body branch while a person types in that body: nothing lost, both kept (E8)", async () => {
    const { store, site, entry, frames, client, deliver, type, stored, accept } = await setup();
    await type(1, "A");
    // An agent's run filed a branch on the body (§6's `run_branch`): two blocks, one group each.
    const blocks = entry.body.blocks ?? [];
    const branch = await store.proposals.create({
      siteId: site.id,
      nodeId: entry.id,
      ops: [
        {
          op: "replace",
          block: blocks[1]?.id ?? "",
          ifHash: blocks[1]?.hash ?? "",
          markdown: "Dos.",
        },
        { op: "insert", after: blocks[1]?.id ?? null, markdown: "Tres." },
      ],
      actor: { kind: "agent", id: BOT.id, name: "Bot" },
      runId: "run_nodebranch01",
      landing: "run_branch",
    });
    const seen = frames.length;
    const writes = proposalWrites();
    // The review accepts both groups (`accept {ops}`) while Ada's "A" is only in the room. The
    // store asks the room first (§5's outside write): the room checkpoints Ada's typing, and the
    // accept, which read the body before that, reads it again and writes on the new `rev`.
    const answer = await accept(branch.id, [0, 1]);
    expect(writes.count).toBe(2);
    const decided = (await answer.json()) as { proposal?: { status: string } };
    expect([answer.status, decided.proposal?.status]).toEqual([200, "accepted"]);
    const now = await stored();
    expect(now.body.value).toBe("AOne.\n\nDos.\n\nTres.\n");
    // The room took the accept in as steps by the agent (the proposal's author), after `changed`.
    const theirs = await until(() =>
      frames.slice(seen).find((f) => f.kind === "bodySteps" && f.clientId === "outside"),
    );
    expect(theirs.actor?.id).toBe(BOT.id);
    const changed = frames.slice(seen).findIndex((f) => f.kind === "changed");
    expect(changed).toBeGreaterThanOrEqual(0);
    expect(changed).toBeLessThan(frames.slice(seen).indexOf(theirs));
    deliver();
    expect(client.doc.textContent).toBe("AOne.Dos.Tres.");
    // Ada types on; the next checkpoint keeps her words and the accepted ones.
    await type(2, "!");
    await until(async () =>
      (await stored()).body.value === "A!One.\n\nDos.\n\nTres.\n" ? true : undefined,
    );
  });

  it("an accept whose block the person is typing in is stale, and the typing stays (E8)", async () => {
    const { store, site, entry, client, deliver, type, stored, accept } = await setup();
    const blocks = entry.body.blocks ?? [];
    const branch = await store.proposals.create({
      siteId: site.id,
      nodeId: entry.id,
      ops: [
        {
          op: "replace",
          block: blocks[1]?.id ?? "",
          ifHash: blocks[1]?.hash ?? "",
          markdown: "Dos.",
        },
      ],
      actor: { kind: "agent", id: BOT.id, name: "Bot" },
      runId: "run_nodebranch02",
      landing: "run_branch",
    });
    // Ada types in the block the branch replaces; it is only in the room when the accept comes.
    await type(7, "!");
    const answer = await accept(branch.id);
    expect([answer.status, ((await answer.json()) as { error?: string }).error]).toEqual([
      409,
      "stale",
    ]);
    expect((await store.proposals.get(branch.id))?.status).toBe("stale");
    expect((await stored()).body.value).toBe("One.\n\n!Two.\n");
    deliver();
    expect(client.doc.textContent).toBe("One.!Two.");
  });
});
