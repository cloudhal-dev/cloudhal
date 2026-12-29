/**
 * RFC-0058 A5 at the Durable Objects, on the fake runtime (`live-fakes.ts`): the signed actor
 * header (forged, another room's, expired, missing secret), join tokens taken once, the
 * fallback's `POST /frames`, the 15-minute rejoin and the frame rate. The routes in front are
 * `@cloudhal/api`'s (`packages/api/test/live-routes.test.ts`); `live-rooms-workerd.test.ts` runs
 * the forged header, the used token and the fallback on workerd.
 */
import type { LiveActor } from "@cloudhal/core-contracts";
import {
  CLIENT_FRAMES_PER_SECOND,
  JOIN_TTL_MS,
  liveKey,
  lobbyKey,
  REJOIN_NOTICE_MS,
  signActor,
} from "@cloudhal/core-ts/live";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectLobby, connectRoom, postRoomFrame } from "../src/live-client.ts";
import { SiteLobby } from "../src/site-lobby.ts";
import { WorkspaceRoom } from "../src/workspace-room.ts";
import { FakeNamespace, type FakeSocket, fakeRuntime, joinAs } from "./live-fakes.ts";

const SITE = "site_01HZX8K3Q9";
const PAGE = "page_01J0CD34EF";
const ref = { siteId: SITE, kind: "page", nodeId: PAGE } as const;
const NAME = `${SITE}:page:${PAGE}`;
const SECRET = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
  b.toString(16).padStart(2, "0"),
).join("");
const OTHER_SECRET = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
  b.toString(16).padStart(2, "0"),
).join("");

const person = (id: string, name: string): LiveActor => ({
  kind: "human",
  id,
  name,
  color: "#2f6fdb",
  client: "studio",
});
const ADA = person("user_01HZX9AA11", "Ada");
const BOB = person("user_01HZX9BB22", "Bob");
const at = (field?: string) => ({
  siteId: SITE,
  node: { kind: "page" as const, id: PAGE },
  ...(field ? { field } : {}),
});
const presence = (field: string) =>
  JSON.stringify({ schemaVersion: 1, kind: "presence", at: at(field), activity: "editing" });

function setup(secret = SECRET) {
  const lobbies = new FakeNamespace(
    (state, env) => new SiteLobby(state, env as never, fakeRuntime),
  );
  lobbies.env = { BETTER_AUTH_SECRET: secret };
  const rooms = new FakeNamespace(
    (state, env) => new WorkspaceRoom(state, env as never, fakeRuntime),
  );
  rooms.env = { LOBBIES: lobbies.asNamespace(), BETTER_AUTH_SECRET: secret };
  return { rooms, lobbies, ns: rooms.asNamespace(), lns: lobbies.asNamespace() };
}

function client(res: Response): FakeSocket {
  expect(res.status).toBe(101);
  const ws = res.webSocket as unknown as FakeSocket;
  ws.addEventListener("message", () => {});
  return ws;
}

const notices = (ws: FakeSocket) => ws.frames().filter((f) => f.kind === "notice");

/** Runs the room for `ms`, `pinger` pinging every 20 s and the alarm fired when due. */
async function runFor(rooms: FakeNamespace, ms: number, pinger: FakeSocket[]): Promise<void> {
  const state = rooms.states.get(NAME);
  for (let t = 0; t < ms; t += 20_000) {
    for (const ws of pinger) if (!ws.closed) ws.send("ping");
    await vi.advanceTimersByTimeAsync(Math.min(20_000, ms - t));
    if (state?.alarmAt && state.alarmAt <= Date.now()) {
      state.alarmAt = null;
      state.object?.alarm?.();
      await vi.advanceTimersByTimeAsync(60);
    }
  }
}

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-07T15:00:00Z") });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the signed actor header", () => {
  it("is refused when forged, for another room, expired, or the room has no secret", async () => {
    const { ns } = setup();
    // Signed under a key the room does not hold.
    expect((await connectRoom(ns, ref, joinAs(ADA), OTHER_SECRET)).status).toBe(401);
    // Signed for another room, sent to this one.
    const key = await liveKey(SECRET, "actor");
    const join = joinAs(ADA);
    const header = async (room: string, exp: number) =>
      signActor(key, { actor: ADA, access: "edit", room, exp, conn: join.conn, jti: join.jti });
    const send = async (value: string) =>
      ns.get(ns.idFromName(NAME)).fetch("https://workspace-room/connect", {
        headers: { upgrade: "websocket", "cloudhal-room": NAME, "cloudhal-actor": value },
      });
    expect(
      (await send(await header(`${SITE}:page:page_01J0OTHER0`, Date.now() + 60_000))).status,
    ).toBe(401);
    expect((await send(await header(NAME, Date.now() - 1))).status).toBe(401);
    // A header that was signed but tampered with.
    const good = await header(NAME, Date.now() + 60_000);
    // (always another character: a fixed ending would now and then be the signature's own)
    const at = good.length - 10;
    const other = good[at] === "A" ? "B" : "A";
    const forged = `${good.slice(0, at)}${other}${good.slice(at + 1)}`;
    expect((await send(forged)).status).toBe(401);
    expect((await send(good)).status).toBe(101);
    // A lobby takes only its own key's headers too.
    const { lns } = setup();
    expect((await connectLobby(lns, SITE, joinAs(BOB, "view"), OTHER_SECRET)).status).toBe(401);
    const lobbyHeader = await signActor(key, {
      actor: BOB,
      access: "view",
      room: NAME,
      exp: Date.now() + 60_000,
      conn: crypto.randomUUID(),
      jti: crypto.randomUUID(),
    });
    const lobbyRes = await lns.get(lns.idFromName(SITE)).fetch("https://site-lobby/connect", {
      headers: { upgrade: "websocket", "cloudhal-site": SITE, "cloudhal-actor": lobbyHeader },
    });
    expect(lobbyRes.status).toBe(401);
    expect(lobbyKey(SITE)).not.toBe(NAME);
    // Without a secret the objects admit no one.
    const bare = setup("");
    expect((await connectRoom(bare.ns, ref, joinAs(ADA), SECRET)).status).toBe(401);
  });

  it("takes a join token once, in a room and in a lobby", async () => {
    const { ns, lns } = setup();
    const join = joinAs(ADA);
    client(await connectRoom(ns, ref, join, SECRET));
    const again = await connectRoom(ns, ref, { ...join, conn: crypto.randomUUID() }, SECRET);
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: "join_token_used" });
    const list = joinAs(BOB, "view");
    client(await connectLobby(lns, SITE, list, SECRET));
    expect((await connectLobby(lns, SITE, list, SECRET)).status).toBe(409);
  });
});

describe("the fallback's frames (POST /frames)", () => {
  it("reach the connection they name, only from its own person", async () => {
    const { ns } = setup();
    const ada = client(await connectRoom(ns, ref, joinAs(ADA), SECRET));
    const bobJoin = joinAs(BOB);
    const bob = client(await connectRoom(ns, ref, bobJoin, SECRET));
    const post = (text: string, sender = bobJoin) =>
      postRoomFrame(ns, ref, sender, { text, secret: SECRET });
    expect((await post(JSON.stringify({ schemaVersion: 1, kind: "hello" }))).status).toBe(204);
    expect(bob.frames().some((f) => f.kind === "welcome")).toBe(true);
    // Ada naming Bob's connection, or an unknown one, reaches nothing.
    expect((await post(presence("title"), { ...bobJoin, actor: ADA })).status).toBe(404);
    expect((await post(presence("title"), { ...bobJoin, conn: crypto.randomUUID() })).status).toBe(
      404,
    );
    // A forged header reaches nothing either.
    const forged = await postRoomFrame(ns, ref, bobJoin, { text: "ping", secret: OTHER_SECRET });
    expect(forged.status).toBe(401);
    expect((await post("ping")).status).toBe(204);
    expect((await post(presence("summary"))).status).toBe(204);
    await vi.advanceTimersByTimeAsync(60);
    const seen = ada.frames().flatMap((f) => (f.kind === "presenceDelta" ? f.upsert : []));
    expect(seen.some((p) => p.actor.id === BOB.id && p.at.field === "summary")).toBe(true);
  });
});

describe("per connection", () => {
  it("tells a join to rejoin a minute before its 15 minutes end, then closes it (1012)", async () => {
    const { ns, rooms } = setup();
    const ada = client(await connectRoom(ns, ref, joinAs(ADA), SECRET));
    await runFor(rooms, JOIN_TTL_MS - REJOIN_NOTICE_MS - 20_000, [ada]);
    expect(notices(ada)).toEqual([]);
    await runFor(rooms, 40_000, [ada]);
    expect(notices(ada)).toEqual([{ schemaVersion: 1, kind: "notice", code: "rejoin" }]);
    expect(ada.closed).toBe(false);
    await runFor(rooms, REJOIN_NOTICE_MS, [ada]);
    expect(ada.closed).toBe(true);
    expect(ada.closeCode).toBe(1012);
    // The entry stays for the reconnect window: a rejoin shows no remove/add flicker.
    const bob = client(await connectRoom(ns, ref, joinAs(BOB), SECRET));
    bob.send(JSON.stringify({ schemaVersion: 1, kind: "hello" }));
    const welcome = bob.frames().find((f) => f.kind === "welcome");
    expect(welcome?.presence.some((p) => p.actor.id === ADA.id)).toBe(true);
  });

  it("says slow_down past 30 frames a second and closes with 1008 if it goes on", async () => {
    const { ns } = setup();
    const ada = client(await connectRoom(ns, ref, joinAs(ADA), SECRET));
    for (let i = 0; i <= CLIENT_FRAMES_PER_SECOND; i++) ada.send(presence(`f${i}`));
    const [first] = notices(ada);
    expect(first).toMatchObject({ code: "slow_down" });
    expect(first?.retryAfterMs).toBeGreaterThan(0);
    expect(first?.retryAfterMs).toBeLessThanOrEqual(1_000);
    for (let w = 0; w < 2; w++) {
      await vi.advanceTimersByTimeAsync(1_000);
      for (let i = 0; i <= CLIENT_FRAMES_PER_SECOND && !ada.closed; i++) ada.send(presence("x"));
    }
    expect(ada.closed).toBe(true);
    expect(ada.closeCode).toBe(1008);
  });
});
