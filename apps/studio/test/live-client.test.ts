// RFC-0058 A7: Studio's live client against a fake socket, a fake EventSource, a fake fetch and a
// fake clock. The constants it mirrors are pinned to `@cloudhal/core-ts/live` here.

import type { LivePresence } from "@cloudhal/core-contracts";
import * as core from "@cloudhal/core-ts/live";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDLE_AFTER_MS, LiveConnection, type LiveDeps } from "../src/lib/live-client.ts";
import type { LiveEvent } from "../src/lib/live-coord.ts";
import { boardOrder, moveChanges, workSummary } from "../src/lib/live-coord.ts";
import {
  CLIENT_PING_MS,
  EDITOR_SCHEMA_FINGERPRINT,
  LOBBY_POLL_MS,
  PING_TEXT,
  PONG_TEXT,
  PRESENCE_GAP_MS,
} from "../src/lib/live-frames.ts";
import { byActor, nowRows, others, rootRun } from "../src/lib/live-presence.ts";

class FakeSocket {
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  readonly url: string;
  constructor(url: string) {
    this.url = url;
    FakeSocket.all.push(this);
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  frame(frame: object | string) {
    this.onmessage?.({ data: typeof frame === "string" ? frame : JSON.stringify(frame) });
  }
  drop() {
    this.readyState = 3;
    this.onclose?.({});
  }
  frames(): Record<string, unknown>[] {
    return this.sent.filter((s) => s !== PING_TEXT).map((s) => JSON.parse(s));
  }
}

class FakeEvents {
  static all: FakeEvents[] = [];
  closed = false;
  listeners = new Map<string, (event: { data: string }) => void>();
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  readonly url: string;
  constructor(url: string) {
    this.url = url;
    FakeEvents.all.push(this);
  }
  addEventListener(type: string, listener: (event: { data: string }) => void) {
    this.listeners.set(type, listener);
  }
  close() {
    this.closed = true;
  }
}

class FakeDocument {
  visibilityState = "visible";
  listener: (() => void) | undefined;
  addEventListener(_type: string, listener: () => void) {
    this.listener = listener;
  }
  removeEventListener() {
    this.listener = undefined;
  }
  set(state: "visible" | "hidden") {
    this.visibilityState = state;
    this.listener?.();
  }
}

interface Call {
  url: string;
  method: string;
  body?: unknown;
}

type Answer = { status: number; body?: unknown } | Error;

/** A fetch that answers by `METHOD path` (without the query) from `answers`, recording calls. */
function fakeFetch(answers: Record<string, Answer | (() => Answer)>) {
  const calls: Call[] = [];
  const fetch = async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({
      url,
      method,
      ...(typeof init?.body === "string" ? { body: JSON.parse(init.body) } : {}),
    });
    const entry = answers[`${method} ${url.split("?")[0]}`];
    const answer = typeof entry === "function" ? entry() : entry;
    if (!answer) return { ok: false, status: 404, json: async () => ({}) } as Response;
    if (answer instanceof Error) throw answer;
    return {
      ok: answer.status >= 200 && answer.status < 300,
      status: answer.status,
      json: async () => answer.body,
    } as Response;
  };
  return { fetch, calls };
}

const ROOM = "/api/sites/s1/live/page/p1";
const LOBBY = "/api/sites/s1/live";
const joined = { status: 200, body: { token: "t1", fingerprint: EDITOR_SCHEMA_FINGERPRINT } };

function presence(id: string, extra: Partial<LivePresence["actor"]> = {}, node = "p1") {
  return {
    actor: { kind: "human", id, name: id.toUpperCase(), color: "#123456", ...extra },
    at: { siteId: "s1", node: { kind: "page", id: node } },
    activity: "viewing",
    since: "2026-12-07T10:00:00.000Z",
  } as LivePresence;
}

function deps(fetch: LiveDeps["fetch"], more: Partial<LiveDeps> = {}): LiveDeps {
  return {
    fetch,
    WebSocket: FakeSocket as unknown as LiveDeps["WebSocket"],
    EventSource: FakeEvents as unknown as LiveDeps["EventSource"],
    origin: "https://studio.test",
    random: () => 0,
    ...more,
  };
}

const flush = () => vi.advanceTimersByTimeAsync(0);

let conn: LiveConnection | undefined;

async function room(more: Partial<LiveDeps> = {}, answers: Record<string, Answer> = {}) {
  const net = fakeFetch({ [`POST ${ROOM}/join`]: joined, ...answers });
  conn = new LiveConnection(
    { siteId: "s1", node: { kind: "page", id: "p1" } },
    deps(net.fetch, more),
  );
  conn.start();
  await flush();
  return { conn, net, socket: FakeSocket.all.at(-1) as FakeSocket };
}

/** A room whose socket opened and was welcomed (status `live`). */
async function liveRoom(more: Partial<LiveDeps> = {}) {
  const r = await room(more);
  r.socket.open();
  r.socket.frame({ schemaVersion: 1, kind: "welcome", seq: 1, presence: [presence("u2")] });
  return r;
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
  FakeEvents.all = [];
});

afterEach(() => {
  conn?.stop();
  conn = undefined;
  vi.useRealTimers();
});

describe("constants", () => {
  it("mirror @cloudhal/core-ts/live", () => {
    expect(EDITOR_SCHEMA_FINGERPRINT).toBe(core.EDITOR_SCHEMA_FINGERPRINT);
    expect(CLIENT_PING_MS).toBe(core.CLIENT_PING_MS);
    expect(PING_TEXT).toBe(core.PING_TEXT);
    expect(PONG_TEXT).toBe(core.PONG_TEXT);
    expect(PRESENCE_GAP_MS).toBe(core.PRESENCE_GAP_MS);
    expect(LOBBY_POLL_MS).toBe(core.LOBBY_POLL_MS);
  });
});

describe("a room", () => {
  it("joins, says hello on the socket and applies welcome and deltas in seq order", async () => {
    const { conn, net, socket } = await room();
    expect(net.calls[0]).toEqual({
      url: `${ROOM}/join`,
      method: "POST",
      body: { fingerprint: EDITOR_SCHEMA_FINGERPRINT },
    });
    expect(socket.url).toBe(`wss://studio.test${ROOM}?token=t1`);
    expect(conn.snapshot().status).toBe("connecting");
    socket.open();
    expect(socket.frames()).toEqual([{ schemaVersion: 1, kind: "hello" }]);

    socket.frame({ schemaVersion: 1, kind: "welcome", seq: 4, presence: [presence("u2")] });
    expect(conn.snapshot().status).toBe("live");
    expect(conn.snapshot().presence.map((p) => p.actor.id)).toEqual(["u2"]);

    socket.frame({ schemaVersion: 1, kind: "presenceDelta", seq: 5, upsert: [presence("u3")] });
    expect(conn.snapshot().presence.map((p) => p.actor.id)).toEqual(["u2", "u3"]);
    // A delta at or below the seq seen is old news.
    socket.frame({
      schemaVersion: 1,
      kind: "presenceDelta",
      seq: 5,
      remove: [{ actorId: "u2", node: { kind: "page", id: "p1" } }],
    });
    expect(conn.snapshot().presence).toHaveLength(2);
    socket.frame({
      schemaVersion: 1,
      kind: "presenceDelta",
      seq: 6,
      remove: [{ actorId: "u2", node: { kind: "page", id: "p1" } }],
    });
    expect(conn.snapshot().presence.map((p) => p.actor.id)).toEqual(["u3"]);
  });

  it("pings every 20 s and ignores the pong", async () => {
    const { conn, socket } = await liveRoom();
    const before = conn.snapshot();
    await vi.advanceTimersByTimeAsync(CLIENT_PING_MS);
    expect(socket.sent.filter((s) => s === PING_TEXT)).toHaveLength(1);
    socket.frame(PONG_TEXT);
    expect(conn.snapshot()).toBe(before);
  });

  it.each([
    [409, "off"],
    [503, "off"],
    [403, "off"],
  ])("a %i join keeps Studio on REST (%s), with no socket", async (status, expected) => {
    const { conn } = await room({}, { [`POST ${ROOM}/join`]: { status, body: {} } });
    expect(conn.snapshot().status).toBe(expected);
    expect(FakeSocket.all).toHaveLength(0);
  });

  it("asks for a reload when the server speaks another editor schema", async () => {
    const { conn } = await room(
      {},
      { [`POST ${ROOM}/join`]: { status: 200, body: { token: "t1", fingerprint: "live-b.1" } } },
    );
    expect(conn.snapshot().status).toBe("reload");
    expect(FakeSocket.all).toHaveLength(0);
  });

  it("ends on a live_off or reload notice and does not reconnect", async () => {
    const off = await liveRoom();
    off.socket.frame({ schemaVersion: 1, kind: "notice", code: "live_off" });
    off.socket.drop();
    expect(off.conn.snapshot()).toMatchObject({ status: "off", presence: [] });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(FakeSocket.all).toHaveLength(1);
    off.conn.stop();

    const reload = await liveRoom();
    reload.socket.frame({ schemaVersion: 1, kind: "notice", code: "reload" });
    expect(reload.conn.snapshot().status).toBe("reload");
  });

  it("joins again at once on rejoin, staying live, and says hello with the last seq", async () => {
    const { conn, net, socket } = await liveRoom();
    socket.frame({ schemaVersion: 1, kind: "notice", code: "rejoin" });
    await flush();
    expect(net.calls.filter((c) => c.url.endsWith("/join"))).toHaveLength(2);
    expect(conn.snapshot().status).toBe("live");
    const next = FakeSocket.all[1] as FakeSocket;
    expect(socket.readyState).toBe(3);
    next.open();
    expect(next.frames()[0]).toEqual({ schemaVersion: 1, kind: "hello", lastSeq: 1 });
  });

  it("backs off with jitter, says Reconnecting… then Offline after three failures", async () => {
    let up = true;
    const net = fakeFetch({
      [`POST ${ROOM}/join`]: () => (up ? joined : new Error("network")),
    });
    conn = new LiveConnection(
      { siteId: "s1", node: { kind: "page", id: "p1" } },
      deps(net.fetch, { random: () => 0 }),
    );
    conn.start();
    await flush();
    const socket = FakeSocket.all[0] as FakeSocket;
    socket.open();
    socket.frame({ schemaVersion: 1, kind: "welcome", seq: 1, presence: [] });
    up = false;
    socket.drop();
    expect(conn.snapshot().status).toBe("reconnecting");
    const joins = () => net.calls.filter((c) => c.url.endsWith("/join")).length;
    // 1 s, then 2 s, then 4 s (random 0: the shortest first wait, doubling).
    await vi.advanceTimersByTimeAsync(999);
    expect(joins()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(joins()).toBe(2);
    expect(conn.snapshot().status).toBe("reconnecting");
    await vi.advanceTimersByTimeAsync(2_000);
    expect(joins()).toBe(3);
    expect(conn.snapshot().status).toBe("offline");
    up = true;
    await vi.advanceTimersByTimeAsync(8_000);
    const back = FakeSocket.all.at(-1) as FakeSocket;
    back.open();
    back.frame({ schemaVersion: 1, kind: "welcome", seq: 2, presence: [] });
    expect(conn.snapshot().status).toBe("live");
  });

  it("falls back to server-sent events when the socket never opens twice", async () => {
    const { conn, net } = await room({}, { [`POST ${ROOM}/frames`]: { status: 202 } });
    (FakeSocket.all[0] as FakeSocket).drop();
    await vi.advanceTimersByTimeAsync(1_000);
    (FakeSocket.all[1] as FakeSocket).drop();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(FakeSocket.all).toHaveLength(2);
    expect(conn.snapshot().status).toBe("connecting");
    const events = FakeEvents.all[0] as FakeEvents;
    expect(events.url).toBe(`${ROOM}?token=t1`);
    events.listeners.get("connection")?.({ data: JSON.stringify({ conn: "c1" }) });
    await flush();
    const posted = net.calls.filter((c) => c.url.startsWith(`${ROOM}/frames`));
    expect(posted).toEqual([
      {
        url: `${ROOM}/frames?conn=c1`,
        method: "POST",
        body: { schemaVersion: 1, kind: "hello" },
      },
    ]);
    events.onmessage?.({
      data: JSON.stringify({ schemaVersion: 1, kind: "welcome", seq: 1, presence: [] }),
    });
    expect(conn.snapshot().status).toBe("live");
  });

  it("sends presence at most ten times a second, once per change", async () => {
    const { conn, socket } = await liveRoom();
    const sent = () => socket.frames().filter((f) => f.kind === "presence");
    conn.report({ field: "title" }, "editing");
    expect(sent()).toEqual([
      {
        schemaVersion: 1,
        kind: "presence",
        at: { siteId: "s1", node: { kind: "page", id: "p1" }, field: "title" },
        activity: "editing",
      },
    ]);
    conn.report({ field: "path" }, "editing");
    conn.report({ field: "sections", pointer: "/sections/0" }, "editing");
    expect(sent()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(PRESENCE_GAP_MS);
    // Only the latest of the held reports goes up.
    expect(sent()).toHaveLength(2);
    expect(sent()[1]).toMatchObject({ at: { field: "sections", pointer: "/sections/0" } });
    await vi.advanceTimersByTimeAsync(1_000);
    conn.report({ field: "sections", pointer: "/sections/0" }, "editing");
    expect(sent()).toHaveLength(2);
  });

  it("sends the body caret and the viewport with presence (D6), once per change", async () => {
    const { conn, socket } = await liveRoom();
    const sent = () => socket.frames().filter((f) => f.kind === "presence");
    const viewport = { from: "blk_aaaaaaaa", to: "blk_cccccccc" };
    conn.view(viewport);
    expect(sent()).toEqual([
      {
        schemaVersion: 1,
        kind: "presence",
        at: { siteId: "s1", node: { kind: "page", id: "p1" } },
        activity: "viewing",
        viewport,
      },
    ]);
    const range = { anchor: 12, head: 15 };
    conn.report({ field: "body", block: "blk_bbbbbbbb", range }, "editing");
    await vi.advanceTimersByTimeAsync(PRESENCE_GAP_MS);
    expect(sent().at(-1)).toEqual({
      schemaVersion: 1,
      kind: "presence",
      at: {
        siteId: "s1",
        node: { kind: "page", id: "p1" },
        field: "body",
        block: "blk_bbbbbbbb",
        range,
      },
      activity: "editing",
      viewport,
    });
    // The same viewport again sends nothing; none on screen leaves it out.
    conn.view({ ...viewport });
    await vi.advanceTimersByTimeAsync(PRESENCE_GAP_MS);
    expect(sent()).toHaveLength(2);
    conn.view(undefined);
    await vi.advanceTimersByTimeAsync(PRESENCE_GAP_MS);
    expect(sent()).toHaveLength(3);
    expect(sent().at(-1)).not.toHaveProperty("viewport");
  });

  it("holds presence for slow_down's retryAfterMs", async () => {
    const { conn, socket } = await liveRoom();
    const sent = () => socket.frames().filter((f) => f.kind === "presence");
    socket.frame({ schemaVersion: 1, kind: "notice", code: "slow_down", retryAfterMs: 500 });
    conn.report({ field: "title" }, "editing");
    await vi.advanceTimersByTimeAsync(499);
    expect(sent()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent()).toHaveLength(1);
    expect(conn.snapshot().status).toBe("live");
  });

  it("says idle after a minute in a background tab, and back on return", async () => {
    const document = new FakeDocument();
    const { conn, socket } = await liveRoom({ document });
    const sent = () => socket.frames().filter((f) => f.kind === "presence");
    conn.report({ field: "title" }, "editing");
    document.set("hidden");
    await vi.advanceTimersByTimeAsync(IDLE_AFTER_MS - 1);
    expect(sent()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent().at(-1)).toMatchObject({ activity: "idle" });
    document.set("visible");
    await vi.advanceTimersByTimeAsync(PRESENCE_GAP_MS);
    expect(sent().at(-1)).toMatchObject({ activity: "editing", at: { field: "title" } });
  });
});

describe("the lobby", () => {
  const view = {
    live: "presence",
    seq: 3,
    nodes: [{ node: { kind: "page", id: "p1" }, presence: [presence("u2")] }],
    runs: [{ runId: "r1", label: "Fix links" }],
    pollMs: 5_000,
  };

  it("polls the roll-up when the lobby is full", async () => {
    const net = fakeFetch({
      [`POST ${LOBBY}/join`]: joined,
      [`GET ${LOBBY}`]: { status: 200, body: view },
    });
    conn = new LiveConnection({ siteId: "s1" }, deps(net.fetch));
    conn.start();
    await flush();
    const socket = FakeSocket.all[0] as FakeSocket;
    expect(socket.url).toBe(`wss://studio.test${LOBBY}?token=t1`);
    socket.open();
    socket.frame({ schemaVersion: 1, kind: "notice", code: "full" });
    socket.drop();
    await flush();
    expect(conn.snapshot().status).toBe("live");
    expect(conn.snapshot().presence.map((p) => p.actor.id)).toEqual(["u2"]);
    expect(conn.snapshot().runs).toEqual([{ runId: "r1", label: "Fix links" }]);
    const gets = () => net.calls.filter((c) => c.method === "GET").length;
    expect(gets()).toBe(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(gets()).toBe(2);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it("polls without a join where there are no sockets, and stops on 409", async () => {
    let status = 200;
    const net = fakeFetch({ [`GET ${LOBBY}`]: () => ({ status, body: view }) });
    conn = new LiveConnection({ siteId: "s1" }, deps(net.fetch, { WebSocket: undefined }));
    conn.start();
    await flush();
    expect(net.calls.map((c) => c.method)).toEqual(["GET"]);
    expect(conn.snapshot().status).toBe("live");
    status = 409;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(conn.snapshot().status).toBe("off");
  });

  it("fetches run labels when an unknown run shows up", async () => {
    const net = fakeFetch({
      [`POST ${LOBBY}/join`]: joined,
      [`GET ${LOBBY}`]: { status: 200, body: view },
    });
    conn = new LiveConnection({ siteId: "s1" }, deps(net.fetch));
    conn.start();
    await flush();
    const socket = FakeSocket.all[0] as FakeSocket;
    socket.open();
    const agent = presence("a1", { kind: "agent", runId: "r1" });
    socket.frame({ schemaVersion: 1, kind: "welcome", seq: 1, presence: [agent] });
    await flush();
    expect(net.calls.filter((c) => c.method === "GET")).toHaveLength(1);
    expect(conn.snapshot().runs).toEqual([{ runId: "r1", label: "Fix links" }]);
  });
});

describe("a room's coordination (RFC-0058 B6)", () => {
  const claim = (id: string, actorId = "a1") => ({
    id,
    actor: { kind: "agent", id: actorId, name: "Writer", color: "#123456", runId: "run_r1" },
    scope: [{ siteId: "s1", node: { kind: "page", id: "p1" }, pointer: "/sections/0" }],
    intent: "Rewrite the hero",
    mode: "soft",
    expiresAt: "2026-12-08T10:00:00.000Z",
    fence: { rev: 3 },
  });
  const item = (id: string, order: number, state = "planned") => ({
    id,
    scope: [{ siteId: "s1", node: { kind: "page", id: "p1" }, pointer: `/sections/${order}` }],
    intent: `Item ${id}`,
    state,
    createdBy: { kind: "agent", id: "a1", name: "Planner", color: "#123456" },
    order,
  });

  it("knows the level and access from the join, and the claims and board by seq", async () => {
    const { conn, socket } = await room(
      {},
      {
        [`POST ${ROOM}/join`]: {
          status: 200,
          body: { ...joined.body, live: "coordination", access: "edit" },
        },
      },
    );
    socket.open();
    socket.frame({
      schemaVersion: 1,
      kind: "welcome",
      seq: 3,
      presence: [],
      claims: [claim("clm_one")],
      workItems: [item("wki_a", 0), item("wki_b", 1)],
    });
    expect(conn.snapshot()).toMatchObject({
      status: "live",
      level: "coordination",
      access: "edit",
    });
    expect(conn.snapshot().claims.map((c) => c.id)).toEqual(["clm_one"]);
    socket.frame({
      schemaVersion: 1,
      kind: "claimDelta",
      seq: 4,
      upsert: [claim("clm_two")],
      remove: ["clm_one"],
    });
    expect(conn.snapshot().claims.map((c) => c.id)).toEqual(["clm_two"]);
    socket.frame({
      schemaVersion: 1,
      kind: "workDelta",
      seq: 5,
      upsert: [item("wki_a", 0, "done")],
      remove: ["wki_b"],
    });
    expect(conn.snapshot().workItems).toEqual([
      expect.objectContaining({ id: "wki_a", state: "done" }),
    ]);
    // Old news (a seq already seen) changes nothing, whatever its kind.
    socket.frame({
      schemaVersion: 1,
      kind: "claimDelta",
      seq: 5,
      upsert: [claim("clm_old")],
      remove: [],
    });
    socket.frame({
      schemaVersion: 1,
      kind: "presenceDelta",
      seq: 4,
      upsert: [presence("u9")],
      remove: [],
    });
    expect(conn.snapshot().claims.map((c) => c.id)).toEqual(["clm_two"]);
    expect(conn.snapshot().presence).toEqual([]);
  });

  it("tells the person's notices and refusals, and sends Release as a frame", async () => {
    const { conn, socket } = await liveRoom();
    const events: LiveEvent[] = [];
    const off = conn.onEvent((e) => events.push(e));
    socket.frame({
      schemaVersion: 1,
      kind: "notice",
      seq: 2,
      code: "taken_over",
      claimId: "clm_one",
      by: { kind: "human", id: "u7", name: "Ada", color: "#123456" },
    });
    socket.frame({
      schemaVersion: 1,
      kind: "rejected",
      seq: 3,
      code: "claim_conflict",
      issues: [{ code: "claim_conflict" }],
    });
    // Agents' notices and phase A's own codes are not the person's to read.
    socket.frame({
      schemaVersion: 1,
      kind: "notice",
      seq: 4,
      code: "preempted",
      claimId: "clm_x",
      blocks: ["blk_aaaaaaaa"],
    });
    expect(events).toEqual([
      {
        kind: "notice",
        code: "taken_over",
        claimId: "clm_one",
        by: expect.objectContaining({ name: "Ada" }),
      },
      { kind: "rejected", code: "claim_conflict", issues: [{ code: "claim_conflict" }] },
    ]);
    off();
    expect(conn.send({ kind: "release", claimId: "clm_one" })).toBe(true);
    expect(socket.frames().at(-1)).toEqual({
      schemaVersion: 1,
      kind: "release",
      claimId: "clm_one",
    });
  });

  it("hands the document's frames to onDoc, and a refusal it shows is no toast too", async () => {
    const { conn, socket } = await liveRoom();
    const events: LiveEvent[] = [];
    conn.onEvent((e) => events.push(e));
    const docs: string[] = [];
    conn.onDoc((f) => {
      docs.push(f.kind);
      return f.kind === "notice" && (f as { code?: string }).code === "field_moved";
    }, false);
    socket.frame({ schemaVersion: 1, kind: "fieldDelta", seq: 2, fields: [] });
    socket.frame({
      schemaVersion: 1,
      kind: "notice",
      seq: 3,
      code: "field_moved",
      field: "title",
      value: "x",
      hash: "h",
      by: { kind: "human", id: "u7", name: "Ada", color: "#123456" },
    });
    socket.frame({
      schemaVersion: 1,
      kind: "rejected",
      seq: 4,
      code: "claim_conflict",
      issues: [{ code: "claim_conflict" }],
    });
    expect(docs).toEqual(["fieldDelta", "notice", "rejected"]);
    expect(events.map((e) => e.kind)).toEqual(["rejected"]);
  });

  it("joins again for a document listener that came after the welcome", async () => {
    const { conn, net } = await liveRoom();
    const joins = () => net.calls.filter((c) => c.url === `${ROOM}/join`).length;
    expect(joins()).toBe(1);
    // One that keeps no copy of the document needs no welcome of its own.
    conn.onDoc(() => undefined, false);
    await flush();
    expect(joins()).toBe(1);
    const kinds: string[] = [];
    conn.onDoc((f) => {
      kinds.push(f.kind);
      return undefined;
    });
    await flush();
    expect(joins()).toBe(2);
    const socket = FakeSocket.all.at(-1) as FakeSocket;
    socket.open();
    socket.frame({ schemaVersion: 1, kind: "welcome", seq: 1, version: 9, presence: [] });
    expect(kinds).toEqual(["welcome"]);
  });

  it("sums up the board and moves items among the open ones", () => {
    const items = [
      item("wki_c", 2, "done"),
      item("wki_a", 0),
      item("wki_b", 1, "active"),
      item("wki_d", 3, "abandoned"),
    ] as never[];
    const agents = [
      presence("a1", { kind: "agent" }),
      presence("a2", { kind: "agent" }),
      presence("u1"),
    ];
    expect(workSummary(items, agents)).toEqual({ done: 1, total: 3, agents: 2 });
    expect(boardOrder(items).map((i: { id: string }) => i.id)).toEqual([
      "wki_a",
      "wki_b",
      "wki_c",
      "wki_d",
    ]);
    expect(moveChanges(items, "wki_b", "up")).toEqual([
      { id: "wki_b", order: 0 },
      { id: "wki_a", order: 1 },
    ]);
    // The first open item cannot move up; done and cancelled items are not moved past.
    expect(moveChanges(items, "wki_a", "up")).toEqual([]);
    expect(moveChanges(items, "wki_b", "down")).toEqual([]);
    // Equal orders still swap: the one moved down gets one more.
    const tied = [item("wki_x", 4), item("wki_y", 4)] as never[];
    expect(moveChanges(tied, "wki_x", "down")).toEqual([
      { id: "wki_y", order: 4 },
      { id: "wki_x", order: 5 },
    ]);
  });
});

describe("live presence for display", () => {
  const agent = (id: string, runId: string, node = "p1") =>
    presence(id, { kind: "agent", runId }, node);

  it("leaves the person out and keeps one entry per actor, people first", () => {
    const self = presence("me");
    const busy = { ...presence("u2", {}, "p2"), activity: "editing" } as LivePresence;
    const list = byActor(others([self, presence("u2"), busy, agent("a1", "r1")], "me"));
    expect(list.map((p) => [p.actor.id, p.activity])).toEqual([
      ["u2", "editing"],
      ["a1", "viewing"],
    ]);
  });

  it("groups agents under their top-level run, cycle-safe", () => {
    const runs = [
      { runId: "r1", label: "Fix links" },
      { runId: "r2", parentRunId: "r1" },
      { runId: "x", parentRunId: "y" },
      { runId: "y", parentRunId: "x" },
    ];
    expect(rootRun("r2", new Map(runs.map((r) => [r.runId, r])))).toBe("r1");
    expect(["x", "y"]).toContain(rootRun("x", new Map(runs.map((r) => [r.runId, r]))));
    const { loose, runs: rows } = nowRows(
      [presence("u2"), agent("a1", "r1"), agent("a2", "r2", "p2"), agent("a2", "r2", "p3")],
      runs,
    );
    expect(loose.map((p) => p.actor.id)).toEqual(["u2"]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ runId: "r1", label: "Fix links" });
    expect(rows[0]?.agents.map((p) => p.actor.id)).toEqual(["a1", "a2"]);
    expect(rows[0]?.nodes.map((n) => n.id)).toEqual(["p1", "p2", "p3"]);
  });
});
