/**
 * RFC-0058 A4: `WorkspaceRoom` and `SiteLobby` around the room core, on the fake runtime
 * (`live-fakes.ts`): joining, presence, the lobby's roll-up, agents' touches and runs, the caps,
 * stalled sockets on the alarm, and waking from hibernation without clients noticing.
 * `live-rooms-workerd.test.ts` runs the main paths on workerd.
 */
import type { LiveActor, LiveLocator } from "@cloudhal/core-contracts";
import {
  LOBBY_CONNECTION_CAP,
  PERSON_REMOVE_MS,
  PERSON_STALL_MS,
  ROOM_PEOPLE_CAP,
} from "@cloudhal/core-ts/live";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectLobby, connectRoom, lobbyState, roomState, touchRoom } from "../src/live-client.ts";
import { SiteLobby } from "../src/site-lobby.ts";
import { WorkspaceRoom } from "../src/workspace-room.ts";
import {
  FakeNamespace,
  type FakeSocket,
  fakeRuntime,
  joinAs,
  type TestFrame,
} from "./live-fakes.ts";

const SITE = "site_01HZX8K3Q9";
const PAGE = "page_01J0CD34EF";
const ref = { siteId: SITE, kind: "page", nodeId: PAGE } as const;
const NAME = `${SITE}:page:${PAGE}`;
const RUN = "run_01J0GH78JK";

const person = (id: string, name: string): LiveActor => ({
  kind: "human",
  id,
  name,
  color: "#2f6fdb",
  client: "studio",
});
const ADA = person("user_01HZX9AA11", "Ada Lovelace — ünïcode");
const BOB = person("user_01HZX9BB22", "Bob");
const AGENT: LiveActor = {
  kind: "agent",
  id: "key_01J0EF56GH",
  name: "Copy editor",
  color: "#8a3ffc",
  principal: { kind: "human", id: "user_01HZX9AA11", name: "Ada" },
  mode: "edits",
  runId: RUN,
  client: "mcp Claude",
};
const at = (extra: Partial<LiveLocator> = {}): LiveLocator => ({
  siteId: SITE,
  node: { kind: "page", id: PAGE },
  ...extra,
});

/** A generated session secret per run (never a fixed one in code). */
const SECRET = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
  b.toString(16).padStart(2, "0"),
).join("");

function setup() {
  const lobbies = new FakeNamespace(
    (state, env) => new SiteLobby(state, env as never, fakeRuntime),
  );
  lobbies.env = { BETTER_AUTH_SECRET: SECRET };
  const rooms = new FakeNamespace(
    (state, env) => new WorkspaceRoom(state, env as never, fakeRuntime),
  );
  rooms.env = { LOBBIES: lobbies.asNamespace(), BETTER_AUTH_SECRET: SECRET };
  return { rooms, lobbies, ns: rooms.asNamespace(), lns: lobbies.asNamespace() };
}

async function join(rooms: DurableObjectNamespace, actor: LiveActor): Promise<FakeSocket> {
  const res = await connectRoom(rooms, ref, joinAs(actor), SECRET);
  expect(res.status).toBe(101);
  const ws = res.webSocket as unknown as FakeSocket;
  ws.accept();
  ws.addEventListener("message", () => {});
  return ws;
}

const send = (ws: FakeSocket, frame: Record<string, unknown>) =>
  ws.send(JSON.stringify({ schemaVersion: 1, ...frame }));
const ofKind = (ws: FakeSocket, kind: string) => ws.frames().filter((f) => f.kind === kind);
const lastOf = (ws: FakeSocket, kind: string) => ofKind(ws, kind).at(-1) as TestFrame;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-07T15:00:00Z") });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("WorkspaceRoom", () => {
  it("joins people, answers hello, batches presence and tells the lobby", async () => {
    const { ns, lns, rooms } = setup();
    const ada = await join(ns, ADA);
    send(ada, { kind: "hello" });
    expect(lastOf(ada, "welcome")).toMatchObject({ seq: 0 });
    expect(lastOf(ada, "welcome").presence[0]?.actor.name).toBe(ADA.name);
    const bob = await join(ns, BOB);
    await vi.advanceTimersByTimeAsync(60);
    // Ada's welcome had Ada; her own view of the room (D6) goes on from it.
    const delta = lastOf(ada, "presenceDelta");
    expect(delta.upsert.map((p) => p.actor.id)).toEqual([BOB.id]);

    // No live body here: Bob's move comes in the room's next 50 ms batch (D6's 100 ms is bodies').
    send(bob, { kind: "presence", at: at({ field: "title" }), activity: "editing" });
    await vi.advanceTimersByTimeAsync(60);
    expect(lastOf(ada, "presenceDelta").upsert).toMatchObject([
      { actor: { id: BOB.id }, at: { field: "title" }, activity: "editing" },
    ]);

    // The lobby has the node, at node level only.
    const lobby = (await lobbyState(lns, SITE)) as { nodes: { presence: { at: object }[] }[] };
    expect(lobby.nodes).toHaveLength(1);
    expect(lobby.nodes[0]?.presence.every((p) => !("field" in p.at))).toBe(true);

    // A request naming another room is refused; every request must name one.
    const room = rooms.object(NAME);
    const other = new Request("https://workspace-room/state", {
      headers: { "cloudhal-room": `${SITE}:page:page_01J0OTHER0` },
    });
    expect((await room.fetch(other)).status).toBe(409);
    expect((await room.fetch(new Request("https://workspace-room/state"))).status).toBe(400);
    const bad = await ns.get(ns.idFromName(NAME)).fetch("https://workspace-room/connect", {
      headers: { upgrade: "websocket", "cloudhal-room": NAME, "cloudhal-actor": "e30" },
    });
    expect(bad.status).toBe(401);
  });

  it("shows agents from touches and keeps them while their run is open", async () => {
    const { ns } = setup();
    const ada = await join(ns, ADA);
    await vi.advanceTimersByTimeAsync(60);
    const touch = {
      actor: AGENT,
      at: at({ block: "blk_a1b2c3d4" }),
      call: { tool: "edit_body", ops: 3 },
      run: { runId: RUN, label: "Launch post" },
    };
    expect(await touchRoom(ns, touch)).toBe(true);
    expect(await touchRoom(ns, touch)).toBe(true);
    await vi.advanceTimersByTimeAsync(60);
    expect(lastOf(ada, "presenceDelta").upsert).toMatchObject([
      { actor: { id: AGENT.id }, activity: "editing", step: "edit_body · 3 ops" },
    ]);
    const state = (await roomState(ns, ref)) as { runs: unknown[]; presence: unknown[] };
    expect(state.runs).toEqual([{ runId: RUN, label: "Launch post" }]);
    expect(state.presence).toHaveLength(2);
    // A touch elsewhere, or a stalled activity, is refused.
    expect(await touchRoom(ns, { ...touch, call: { tool: "get_page", activity: "stalled" } })).toBe(
      false,
    );
  });

  it("stalls and closes a socket that stops pinging, found on the alarm", async () => {
    const { ns, rooms } = setup();
    const ada = await join(ns, ADA);
    const bob = await join(ns, BOB);
    await vi.advanceTimersByTimeAsync(60);
    const state = rooms.states.get(NAME);
    // Bob keeps pinging (answered by the runtime, the room asleep); Ada falls silent.
    for (let t = 0; t < PERSON_REMOVE_MS; t += 20_000) {
      bob.send("ping");
      await vi.advanceTimersByTimeAsync(20_000);
      if (state?.alarmAt && state.alarmAt <= Date.now()) {
        state.alarmAt = null;
        state.object?.alarm?.();
      }
    }
    await vi.advanceTimersByTimeAsync(60);
    const stalled = ofKind(bob, "presenceDelta").flatMap((f) => f.upsert);
    expect(stalled.some((p) => p.actor.id === ADA.id && p.activity === "stalled")).toBe(true);
    expect(stalled.some((p) => p.actor.id === BOB.id && p.activity === "stalled")).toBe(false);
    expect(ada.closed).toBe(true);
    expect(ofKind(bob, "presenceDelta").at(-1)?.remove).toEqual([
      { actorId: ADA.id, node: { kind: "page", id: PAGE } },
    ]);
    expect(PERSON_STALL_MS).toBeLessThan(PERSON_REMOVE_MS);
  });

  it("wakes from hibernation with everyone in place and seq going on", async () => {
    const { ns, rooms } = setup();
    const ada = await join(ns, ADA);
    send(ada, { kind: "presence", at: at({ field: "summary" }), activity: "editing" });
    await touchRoom(ns, { actor: AGENT, at: at(), call: { tool: "get_page" } });
    await vi.advanceTimersByTimeAsync(1_100);
    const before = lastOf(ada, "presenceDelta").seq as number;
    const sent = ada.received.length;

    rooms.hibernate(NAME);
    await vi.advanceTimersByTimeAsync(60);
    // Nothing is sent again on the wake.
    expect(ada.received).toHaveLength(sent);

    const bob = await join(ns, BOB);
    send(bob, { kind: "hello" });
    const welcome = lastOf(bob, "welcome");
    expect(welcome.seq).toBeGreaterThanOrEqual(before);
    expect(welcome.presence).toMatchObject([
      { actor: { id: ADA.id }, at: { field: "summary" }, activity: "editing" },
      { actor: { id: BOB.id } },
      { actor: { id: AGENT.id }, activity: "viewing" },
    ]);
    // Ada's socket, opened before the wake, still works.
    send(ada, { kind: "presence", at: at({ field: "title" }), activity: "editing" });
    await vi.advanceTimersByTimeAsync(60);
    const next = lastOf(bob, "presenceDelta");
    expect(next.seq).toBeGreaterThan(before);
    expect(next.upsert.some((p) => p.actor.id === ADA.id && p.at.field === "title")).toBe(true);
  });

  it("tells the person past the cap that the room is full", async () => {
    const { ns } = setup();
    for (let i = 0; i < ROOM_PEOPLE_CAP; i++)
      await join(ns, person(`user_${String(i).padStart(8, "0")}`, `P${i}`));
    const res = await connectRoom(ns, ref, joinAs(BOB, "view"), SECRET);
    const ws = res.webSocket as unknown as FakeSocket;
    ws.addEventListener("message", () => {});
    expect(ws.frames()).toEqual([{ schemaVersion: 1, kind: "notice", code: "full" }]);
    expect(ws.closeCode).toBe(1013);
  });
});

describe("SiteLobby", () => {
  it("sends lists the site's presence, removes who left, and survives hibernation", async () => {
    const { ns, lns, lobbies } = setup();
    const listRes = await connectLobby(lns, SITE, joinAs(BOB, "view"), SECRET);
    const list = listRes.webSocket as unknown as FakeSocket;
    list.addEventListener("message", () => {});
    send(list, { kind: "hello" });
    expect(lastOf(list, "welcome")).toMatchObject({ seq: 0, presence: [] });

    const ada = await join(ns, ADA);
    await vi.advanceTimersByTimeAsync(120);
    expect(lastOf(list, "presenceDelta").upsert).toMatchObject([{ actor: { id: ADA.id } }]);

    lobbies.hibernate(SITE);
    ada.close(1000);
    await vi.advanceTimersByTimeAsync(1_200);
    expect(lastOf(list, "presenceDelta").remove).toEqual([
      { actorId: ADA.id, node: { kind: "page", id: PAGE } },
    ]);
    const after = lastOf(list, "presenceDelta").seq as number;
    expect(after).toBeGreaterThan(1);
    expect(lobbies.states.get(SITE)?.kvMap.has(`node:page:${PAGE}`)).toBe(false);
  });

  it("caps connections at 500 and refuses a roll-up of another site", async () => {
    const { lns, lobbies } = setup();
    for (let i = 0; i < LOBBY_CONNECTION_CAP; i++)
      await connectLobby(lns, SITE, joinAs(BOB, "view"), SECRET);
    const res = await connectLobby(lns, SITE, joinAs(BOB, "view"), SECRET);
    const ws = res.webSocket as unknown as FakeSocket;
    ws.addEventListener("message", () => {});
    expect(ws.frames()).toEqual([{ schemaVersion: 1, kind: "notice", code: "full" }]);
    expect(ws.closeCode).toBe(1013);

    const lobby = lobbies.object(SITE);
    const rollup = {
      siteId: "site_01OTHER000",
      node: { kind: "page", id: PAGE },
      presence: [],
      runs: [],
    };
    const post = (siteHeader: string) =>
      lobby.fetch(
        new Request("https://site-lobby/rollup", {
          method: "POST",
          headers: { "cloudhal-site": siteHeader },
          body: JSON.stringify(rollup),
        }),
      );
    expect((await post(SITE)).status).toBe(409);
    expect((await post("site_01OTHER000")).status).toBe(409);
  });
});
