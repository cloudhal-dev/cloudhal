/**
 * RFC-0058 A5 on Node: the `/live` routes over sqlite with `nodeLive()`'s in-process rooms and
 * real WebSockets (`serveNode` with `live`). Route access (`content:read`, people only), tenant
 * isolation (the node must be the site's), join tokens (bound, single use, expiry, fingerprint),
 * `live` off, the server-sent events fallback both ways, the lobby's socket and JSON roll-up, and
 * an agent's MCP touch showing in the same rooms.
 */
import { PEOPLE_ONLY_OWNERSHIP, type Principal, roleScopes } from "@cloudhal/agent-runtime";
import { LiveSettingsStore, SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { EDITOR_SCHEMA_FINGERPRINT, mintJoin, roomKey } from "@cloudhal/core-ts/live";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { createApi } from "../src/app.ts";
import type { ApiDeps } from "../src/context.ts";
import { joinKey } from "../src/live/admit.ts";
import { type NodeLive, nodeLive, serveNode } from "../src/node.ts";

type Json = Record<string, unknown>;
type Frame = Json & { kind: string; seq?: number };

const person = (id: string, name: string, role: "editor" | "author"): Principal => ({
  actor: { kind: "human", id, name },
  scopes: roleScopes(role),
  person: { id, userId: id, role, name },
});
const PEOPLE: Record<string, Principal> = {
  ada: person("user_01HZX9AA11", "Ada", "editor"),
  bob: person("user_01HZX9BB22", "Bob", "editor"),
  dee: person("user_01HZX9DD44", "Dee", "author"),
  // A member whose role was narrowed to nothing on this deployment.
  cy: { ...person("user_01HZX9CC33", "Cy", "author"), scopes: [] },
  agent: {
    actor: { kind: "agent", id: "key_01J0EF56GH", name: "Copy editor" },
    scopes: ["*"],
    person: { id: "user_01HZX9AA11", userId: "u1", role: "editor" },
  },
};

let live: NodeLive;
let base = "";
let wsBase = "";
let siteA = "";
let siteB = "";
let pageA = "";
let pageB = "";
let settings: LiveSettingsStore;
let stop: () => Promise<void>;

beforeAll(async () => {
  const database = new Database(":memory:");
  const sql = new BetterSqlite3Driver(database);
  await migrate(sql, migrations);
  const store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
  await store.init();
  siteA = (await seedStarterSite(store, { name: "A", slug: "a" })).id;
  siteB = (await seedStarterSite(store, { name: "B", slug: "b" })).id;
  pageA = ((await store.listPages(siteA))[0] as { id: string }).id;
  pageB = ((await store.listPages(siteB))[0] as { id: string }).id;
  settings = new LiveSettingsStore(sql);
  await settings.save(siteA, "presence", 0, "user_01HZX9AA11");
  live = nodeLive();
  const app = createApi({
    store,
    live: live.rooms,
    liveHub: live.hub,
    // Roles decide scopes (`routeGuard`'s membership path), as with Better Auth's staff.
    staff: { ownership: PEOPLE_ONLY_OWNERSHIP } as unknown as NonNullable<ApiDeps["staff"]>,
    resolvePrincipal: async (c) => PEOPLE[c.req.header("x-test-user") ?? ""],
  });
  const served = await serveNode(app, { port: 0, live });
  base = `http://127.0.0.1:${served.port}`;
  wsBase = `ws://127.0.0.1:${served.port}`;
  stop = () =>
    new Promise<void>((resolve) => {
      live.close();
      served.server.close(() => resolve());
    });
});

afterAll(async () => {
  await stop();
});

async function call(method: string, path: string, user?: string, body?: unknown) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(user ? { "x-test-user": user } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json: Json = {};
  try {
    json = text ? (JSON.parse(text) as Json) : {};
  } catch {
    json = { text };
  }
  return { status: res.status, body: json };
}

const roomPath = (site = siteA, kind = "page", id = pageA) =>
  `/api/sites/${site}/live/${kind}/${id}`;

async function tokenFor(user: string, path = roomPath(), fingerprint = EDITOR_SCHEMA_FINGERPRINT) {
  const res = await call("POST", `${path}/join`, user, { fingerprint });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.token as string;
}

/** A WebSocket client that keeps its frames and can wait for one. */
class Client {
  readonly frames: Frame[] = [];
  closeCode: number | undefined;
  readonly #waiters: { test: (f: Frame) => boolean; resolve: (f: Frame) => void }[] = [];
  readonly closed: Promise<number>;
  readonly ws: WebSocket;

  constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on("message", (data) => {
      const text = data.toString();
      if (text === "pong") return;
      const frame = JSON.parse(text) as Frame;
      this.frames.push(frame);
      for (const w of [...this.#waiters]) {
        if (!w.test(frame)) continue;
        this.#waiters.splice(this.#waiters.indexOf(w), 1);
        w.resolve(frame);
      }
    });
    this.closed = new Promise((resolve) =>
      ws.on("close", (code) => {
        this.closeCode = code;
        resolve(code);
      }),
    );
  }

  send(frame: Json): void {
    this.ws.send(JSON.stringify({ schemaVersion: 1, ...frame }));
  }

  next(test: (f: Frame) => boolean, ms = 3_000): Promise<Frame> {
    const seen = this.frames.find(test);
    if (seen) return Promise.resolve(seen);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("no such frame in time")), ms);
      this.#waiters.push({
        test,
        resolve: (f) => {
          clearTimeout(timer);
          resolve(f);
        },
      });
    });
  }
}

/** Opens a socket: the client, or the HTTP status that refused it. */
function open(path: string, user: string): Promise<Client | number> {
  const ws = new WebSocket(`${wsBase}${path}`, { headers: { "x-test-user": user } });
  return new Promise((resolve, reject) => {
    const client = new Client(ws);
    ws.on("open", () => resolve(client));
    ws.on("unexpected-response", (req, res) => {
      res.resume();
      req.destroy();
      resolve(res.statusCode ?? 0);
    });
    ws.on("error", reject);
  });
}

async function openOk(path: string, user: string): Promise<Client> {
  const c = await open(path, user);
  if (typeof c === "number") throw new Error(`refused with ${c}`);
  return c;
}

const upserts = (id: string) => (f: Frame) =>
  f.kind === "presenceDelta" &&
  (f.upsert as { actor: { id: string } }[]).some((p) => p.actor.id === id);

describe("join tokens (POST …/join)", () => {
  it("are for signed-in people with content:read, on the site's own nodes", async () => {
    expect((await call("POST", `${roomPath()}/join`)).status).toBe(401);
    expect((await call("POST", `${roomPath()}/join`, "agent")).status).toBe(403);
    expect((await call("POST", `${roomPath()}/join`, "cy")).body).toMatchObject({
      error: "missing_scope",
    });
    const ada = await call("POST", `${roomPath()}/join`, "ada", { fingerprint: "x" });
    expect(ada.status).toBe(200);
    expect(ada.body).toMatchObject({
      access: "edit",
      fingerprint: EDITOR_SCHEMA_FINGERPRINT,
      rejoinMs: 15 * 60_000,
      live: "presence",
    });
    expect(Date.parse(ada.body.expiresAt as string) - Date.now()).toBeLessThanOrEqual(60_000);
    expect((await call("POST", `${roomPath()}/join`, "dee")).body).toMatchObject({
      access: "view",
    });
    // Tenant isolation: site B's page, the site node of another site, unknown kinds.
    expect((await call("POST", `${roomPath(siteA, "page", pageB)}/join`, "ada")).status).toBe(404);
    expect((await call("POST", `${roomPath(siteA, "site", siteB)}/join`, "ada")).status).toBe(404);
    expect((await call("POST", `${roomPath(siteA, "site", siteA)}/join`, "ada")).status).toBe(200);
    expect((await call("POST", `${roomPath(siteA, "widget", pageA)}/join`, "ada")).status).toBe(
      404,
    );
    expect((await call("POST", `${roomPath()}/join`, "ada", { other: 1 })).status).toBe(400);
    // The settings route beside them is untouched.
    expect((await call("GET", `/api/sites/${siteA}/live/settings`, "ada")).status).toBe(403);
  });

  it("answer live_off on a site that has not turned live on", async () => {
    const res = await call("POST", `${roomPath(siteB, "page", pageB)}/join`, "ada");
    expect(res).toMatchObject({ status: 409, body: { error: "live_off" } });
    expect((await call("GET", `/api/sites/${siteB}/live`, "ada")).body).toMatchObject({
      error: "live_off",
    });
  });
});

describe("rooms over WebSockets on Node", () => {
  it("show people to each other and take each token once", async () => {
    const token = await tokenFor("ada");
    const ada = await openOk(`${roomPath()}?token=${token}`, "ada");
    ada.send({ kind: "hello" });
    await ada.next((f) => f.kind === "welcome");
    const bob = await openOk(`${roomPath()}?token=${await tokenFor("bob")}`, "bob");
    await ada.next(upserts("user_01HZX9BB22"));
    bob.send({
      kind: "presence",
      at: { siteId: siteA, node: { kind: "page", id: pageA }, field: "title" },
      activity: "editing",
    });
    const moved = await ada.next(
      (f) =>
        f.kind === "presenceDelta" &&
        (f.upsert as { at: { field?: string } }[]).some((p) => p.at.field === "title"),
    );
    expect(moved.seq).toBeGreaterThan(0);
    // The same token again, another person's token, or none: refused before any upgrade.
    expect(await open(`${roomPath()}?token=${token}`, "ada")).toBe(409);
    expect(await open(`${roomPath()}?token=${await tokenFor("bob")}`, "ada")).toBe(401);
    expect(await open(roomPath(), "ada")).toBe(401);
    // A token is for its own room: the site node's token does not open page A, page A is not
    // site B's, and site B (live off) answers that before reading any token.
    const siteToken = await tokenFor("ada", roomPath(siteA, "site", siteA));
    expect(await open(`${roomPath()}?token=${siteToken}`, "ada")).toBe(401);
    expect(
      await open(`${roomPath(siteB, "page", pageA)}?token=${await tokenFor("ada")}`, "ada"),
    ).toBe(404);
    const offB = await openOk(
      `${roomPath(siteB, "page", pageB)}?token=${await tokenFor("ada")}`,
      "ada",
    );
    expect(await offB.next((f) => f.kind === "notice")).toMatchObject({ code: "live_off" });
    await offB.closed;
    // An expired token (minted with this process's key, a minute ago).
    const expired = await mintJoin(await joinKey(undefined), {
      jti: crypto.randomUUID(),
      room: roomKey({ siteId: siteA, kind: "page", nodeId: pageA }),
      actorId: "user_01HZX9AA11",
      access: "edit",
      fingerprint: EDITOR_SCHEMA_FINGERPRINT,
      exp: Date.now() - 1,
    });
    expect(await open(`${roomPath()}?token=${expired}`, "ada")).toBe(401);
    ada.ws.close(1000);
    bob.ws.close(1000);
    await Promise.all([ada.closed, bob.closed]);
  });

  it("tell an old editor to reload and everyone that live is off", async () => {
    const old = await openOk(
      `${roomPath()}?token=${await tokenFor("ada", roomPath(), "old")}`,
      "ada",
    );
    expect(await old.next((f) => f.kind === "notice")).toMatchObject({ code: "reload" });
    await old.closed;
    const token = await tokenFor("ada");
    const rev = (await settings.settings(siteA)).rev;
    await settings.save(siteA, "off", rev, "user_01HZX9AA11");
    try {
      const off = await openOk(`${roomPath()}?token=${token}`, "ada");
      expect(await off.next((f) => f.kind === "notice")).toMatchObject({ code: "live_off" });
      expect(await off.closed).toBe(1000);
    } finally {
      await settings.save(siteA, "presence", rev + 1, "user_01HZX9AA11");
    }
  });
});

/**
 * The fallback's down half for `user`: its `connection` event read, then its events one by one.
 * The connection is in the room from here on, before its `hello` (as a socket is from its open).
 */
async function openSse(user: string) {
  const res = await fetch(`${base}${roomPath()}?token=${await tokenFor(user)}`, {
    headers: { "x-test-user": user, accept: "text/event-stream" },
  });
  expect(res.headers.get("content-type")).toContain("text/event-stream");
  const reader = (res.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const nextEvent = async (): Promise<{ event?: string; data: string }> => {
    for (;;) {
      const end = buffer.indexOf("\n\n");
      if (end >= 0) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const lines = block.split("\n");
        const event = lines.find((l) => l.startsWith("event: "))?.slice(7);
        const data = lines.find((l) => l.startsWith("data: "))?.slice(6);
        if (data !== undefined) return { ...(event ? { event } : {}), data };
        continue;
      }
      const { value, done } = await reader.read();
      if (done) throw new Error("stream ended");
      buffer += decoder.decode(value, { stream: true });
    }
  };
  const first = await nextEvent();
  expect(first.event).toBe("connection");
  const { conn } = JSON.parse(first.data) as { conn: string };
  return { reader, nextEvent, frames: `${roomPath()}/frames?conn=${conn}` };
}

/**
 * #831: frames up to the `welcome`. A connection is a viewer from its join, so a room flush (every
 * 50 ms) between the join and the `hello` sends it `presenceDelta`s first, its own entry among
 * them; the `welcome` then carries everyone and a `seq` at least theirs, so a client resets to it
 * (Studio's `applyFrame`) and later deltas follow it. Nothing but `presenceDelta` comes before it.
 */
async function untilWelcome(next: () => Promise<{ data: string }>) {
  const before: Frame[] = [];
  for (;;) {
    const frame = JSON.parse((await next()).data) as Frame;
    if (frame.kind === "welcome") return { welcome: frame, before };
    expect(frame.kind).toBe("presenceDelta");
    before.push(frame);
  }
}

describe("the server-sent events fallback", () => {
  it("relays the room down and takes the same frames up", async () => {
    const ada = await openOk(`${roomPath()}?token=${await tokenFor("ada")}`, "ada");
    const { reader, nextEvent, frames } = await openSse("dee");
    const hello = JSON.stringify({ schemaVersion: 1, kind: "hello" });
    expect((await call("POST", frames, "dee", hello)).status).toBe(204);
    expect((await untilWelcome(nextEvent)).welcome).toMatchObject({ kind: "welcome" });
    expect((await call("POST", frames, "dee", "ping")).status).toBe(204);
    // A viewer's presence is applied; another person cannot use Dee's connection.
    const presence = JSON.stringify({
      schemaVersion: 1,
      kind: "presence",
      at: { siteId: siteA, node: { kind: "page", id: pageA }, field: "summary" },
      activity: "viewing",
    });
    expect((await call("POST", frames, "ada", presence)).status).toBe(404);
    expect((await call("POST", `${roomPath()}/frames?conn=nope`, "dee", presence)).status).toBe(
      400,
    );
    expect((await call("POST", frames, "dee", presence)).status).toBe(204);
    await ada.next(
      (f) =>
        f.kind === "presenceDelta" &&
        (f.upsert as { actor: { id: string }; at: { field?: string } }[]).some(
          (p) => p.actor.id === "user_01HZX9DD44" && p.at.field === "summary",
        ),
    );
    await reader.cancel();
    ada.ws.close(1000);
    await ada.closed;
  });

  it("may send presenceDeltas before a late hello's welcome, which then holds everyone (#831)", async () => {
    const { reader, nextEvent, frames } = await openSse("dee");
    // Someone joins while Dee's hello is still on its way, and the room flushes meanwhile.
    const ada = await openOk(`${roomPath()}?token=${await tokenFor("ada")}`, "ada");
    await new Promise((resolve) => setTimeout(resolve, 300));
    const hello = JSON.stringify({ schemaVersion: 1, kind: "hello" });
    expect((await call("POST", frames, "dee", hello)).status).toBe(204);
    const { welcome, before } = await untilWelcome(nextEvent);
    // The race happened: deltas came first (Dee's own entry, then Ada's), all behind the welcome.
    expect(before.length).toBeGreaterThan(0);
    for (const delta of before)
      expect(delta.seq as number).toBeLessThanOrEqual(welcome.seq as number);
    const ids = (welcome.presence as { actor: { id: string } }[]).map((p) => p.actor.id);
    expect(ids).toEqual(expect.arrayContaining(["user_01HZX9AA11", "user_01HZX9DD44"]));
    // What follows the welcome continues its sequence.
    ada.send({ kind: "hello" });
    ada.send({
      kind: "presence",
      at: { siteId: siteA, node: { kind: "page", id: pageA }, field: "title" },
      activity: "viewing",
    });
    for (;;) {
      const frame = JSON.parse((await nextEvent()).data) as Frame;
      if (frame.kind !== "presenceDelta") continue;
      expect(frame.seq as number).toBeGreaterThan(welcome.seq as number);
      if (upserts("user_01HZX9AA11")(frame)) break;
    }
    await reader.cancel();
    ada.ws.close(1000);
    await ada.closed;
  });
});

describe("the site lobby", () => {
  it("is a socket with a lobby token, and JSON for lists that poll", async () => {
    const lobbyToken = (await call("POST", `/api/sites/${siteA}/live/join`, "bob")).body
      .token as string;
    const list = await openOk(`/api/sites/${siteA}/live?token=${lobbyToken}`, "bob");
    list.send({ kind: "hello" });
    await list.next((f) => f.kind === "welcome");
    // A room token does not open the lobby.
    expect(await open(`/api/sites/${siteA}/live?token=${await tokenFor("bob")}`, "bob")).toBe(401);
    // A room no earlier test used (the page's roll-up may still show Ada: roll-ups coalesce).
    const siteRoom = roomPath(siteA, "site", siteA);
    const atSite = await openOk(`${siteRoom}?token=${await tokenFor("ada", siteRoom)}`, "ada");
    await list.next(upserts("user_01HZX9AA11"), 5_000);
    const polled = await call("GET", `/api/sites/${siteA}/live`, "bob");
    expect(polled.body).toMatchObject({ live: "presence", pollMs: 15_000 });
    expect(polled.body.nodes).toEqual(
      expect.arrayContaining([expect.objectContaining({ node: { kind: "site", id: siteA } })]),
    );
    const ada = await openOk(`${roomPath()}?token=${await tokenFor("ada")}`, "ada");
    // An agent's MCP touch reaches the same in-process rooms (`get_activity` reads them).
    const agent = {
      kind: "agent" as const,
      id: "key_01J0EF56GH",
      name: "Copy editor",
      color: "#8a3ffc",
      client: "mcp Claude",
    };
    const at = { siteId: siteA, node: { kind: "page" as const, id: pageA } };
    expect(await live.rooms.touch({ actor: agent, at, call: { tool: "edit_body", ops: 2 } })).toBe(
      true,
    );
    await ada.next(upserts(agent.id));
    const view = await live.rooms.room(siteA, at.node);
    expect(view.presence.map((p) => p.actor.id)).toContain(agent.id);
    for (const c of [ada, atSite, list]) c.ws.close(1000);
    await Promise.all([ada.closed, atSite.closed, list.closed]);
  });
});
