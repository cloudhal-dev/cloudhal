/**
 * RFC-0058 B3 on Node: the in-process rooms' coordination (claims from agents through the MCP
 * side, people's claim frames over sockets with their role and the site's level), and Studio's
 * Stop and Take over routes (`routes/live-control.ts`).
 */
import { PEOPLE_ONLY_OWNERSHIP, type Principal, roleScopes } from "@cloudhal/agent-runtime";
import type { LiveActor } from "@cloudhal/core-contracts";
import { LiveSettingsStore, SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { type CoordRequest, EDITOR_SCHEMA_FINGERPRINT } from "@cloudhal/core-ts/live";
import { SqlSessionRuns } from "@cloudhal/schedules/sql";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { createApi } from "../src/app.ts";
import type { ApiDeps } from "../src/context.ts";
import { roleOf } from "../src/live/admit.ts";
import { type NodeLive, nodeLive, serveNode } from "../src/node.ts";

type Json = Record<string, unknown>;
type Frame = Json & { kind: string };

const person = (id: string, name: string, role: "editor" | "author"): Principal => ({
  actor: { kind: "human", id, name },
  scopes: roleScopes(role),
  person: { id, userId: id, role, name },
});
const PEOPLE: Record<string, Principal> = {
  ada: person("user_01HZX9AA11", "Ada", "editor"),
  dee: person("user_01HZX9DD44", "Dee", "author"),
  // Ada's agent key: her role is hers, never its own (RFC-0058 §6).
  adasKey: {
    actor: { kind: "agent", id: "agent_adaskey001", name: "Ada's key" },
    scopes: roleScopes("editor"),
    person: { id: "user_01HZX9AA11", userId: "user_01HZX9AA11", role: "editor", name: "Ada" },
  },
};
const CREDENTIAL = "agent_copyedit01";

let live: NodeLive;
let base = "";
let wsBase = "";
let siteId = "";
let pageId = "";
let sql: BetterSqlite3Driver;
let settings: LiveSettingsStore;
let rev = 0;
let stop: () => Promise<void>;

const level = async (to: "presence" | "coordination") => {
  await settings.save(siteId, to, rev, "user_01HZX9AA11");
  rev++;
};

beforeAll(async () => {
  sql = new BetterSqlite3Driver(new Database(":memory:"));
  await migrate(sql, migrations);
  const store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
  await store.init();
  siteId = (await seedStarterSite(store, { name: "A", slug: "a" })).id;
  pageId = ((await store.listPages(siteId))[0] as { id: string }).id;
  settings = new LiveSettingsStore(sql);
  await level("presence");
  live = nodeLive();
  const app = createApi({
    store,
    live: live.rooms,
    liveHub: live.hub,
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

async function call(method: string, path: string, user: string, body?: unknown) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      "x-test-user": user,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as Json };
}

const roomPath = () => `/api/sites/${siteId}/live/page/${pageId}`;
const node = () => ({ kind: "page" as const, id: pageId });
const at = (pointer: string) => ({ siteId, node: node(), pointer });

class Client {
  readonly frames: Frame[] = [];
  readonly ws: WebSocket;
  readonly #waiters: { test: (f: Frame) => boolean; resolve: (f: Frame) => void }[] = [];
  readonly opened: Promise<void>;
  constructor(ws: WebSocket) {
    this.ws = ws;
    this.opened = new Promise((resolve) => ws.on("open", () => resolve()));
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

async function joinRoom(user: string): Promise<Client> {
  const res = await call("POST", `${roomPath()}/join`, user, {
    fingerprint: EDITOR_SCHEMA_FINGERPRINT,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  const ws = new WebSocket(`${wsBase}${roomPath()}?token=${res.body.token}`, {
    headers: { "x-test-user": user },
  });
  const client = new Client(ws);
  await client.opened;
  client.send({ kind: "hello" });
  await client.next((f) => f.kind === "welcome");
  return client;
}

const agent = (runId?: string): LiveActor => ({
  kind: "agent",
  id: CREDENTIAL,
  name: "Copy editor",
  color: "#8a3ffc",
  principal: { kind: "human", id: "user_01HZX9DD44", name: "Dee" },
  mode: "auto",
  client: "mcp Claude",
  ...(runId ? { runId } : {}),
});

let n = 0;
const coord = (request: CoordRequest) =>
  live.rooms.coord?.(siteId, node(), {
    ...request,
    requestId: `req_${String(++n).padStart(8, "0")}`,
  });

describe("roles on REST (RFC-0058 §6)", () => {
  it("are people's only: an agent key gets none, whoever created it", () => {
    const ctx = (principal: Principal) => ({ get: () => principal }) as never;
    expect(roleOf(ctx(PEOPLE.ada as Principal))).toBe("editor");
    expect(roleOf(ctx(PEOPLE.adasKey as Principal))).toBeUndefined();
    // An auth-less local server's person-less user with content:write counts as an editor.
    const local: Principal = { actor: { kind: "human", id: "user_local0001" }, scopes: ["*"] };
    expect(roleOf(ctx(local))).toBe("editor");
    expect(roleOf(ctx({ ...local, actor: { kind: "agent", id: "agent_local0001" } }))).toBe(
      undefined,
    );
  });
});

describe("Stop and Take over on Node (B3)", () => {
  it("answer coordination_off below the level, for routes and frames", async () => {
    const stopped = await call("POST", `/api/sites/${siteId}/live/runs/run_01J0GH78JK/stop`, "ada");
    expect(stopped).toMatchObject({ status: 409, body: { error: "coordination_off" } });
    const taken = await call("POST", `${roomPath()}/claims/clm_01J0AAAAAA/takeover`, "ada");
    expect(taken).toMatchObject({ status: 409, body: { error: "coordination_off" } });
    const ada = await joinRoom("ada");
    ada.send({
      kind: "claim",
      scope: [at("/sections/0")],
      intent: "Mine",
      mode: "soft",
      ttlSec: 60,
    });
    expect(await ada.next((f) => f.kind === "rejected")).toMatchObject({
      code: "coordination_off",
    });
    ada.ws.close(1000);
  });

  it("send agents' claims to people, refuse conflicts, and let an editor take over", async () => {
    await level("coordination");
    const ada = await joinRoom("ada");
    const granted = await coord({
      actor: agent(),
      op: "claim",
      scope: [at("/sections/0")],
      intent: "Rewrite the hero",
      mode: "soft",
      ttlSec: 300,
    });
    expect(granted).toMatchObject({ status: "granted" });
    const claimId = granted?.status === "granted" ? granted.claim.id : "";
    await ada.next((f) => f.kind === "claimDelta");
    ada.send({
      kind: "claim",
      scope: [at("/sections/0")],
      intent: "Mine",
      mode: "soft",
      ttlSec: 60,
    });
    expect(await ada.next((f) => f.kind === "rejected")).toMatchObject({ code: "claim_conflict" });

    // An author (no content:write) may not take over; an editor may, and the agent hears so on its
    // next call.
    const path = `${roomPath()}/claims/${claimId}/takeover`;
    expect(await call("POST", path, "dee")).toMatchObject({
      status: 403,
      body: { error: "missing_scope" },
    });
    // Ada's agent key is no person: Stop and Take over are people's controls.
    expect(await call("POST", path, "adasKey")).toMatchObject({
      status: 403,
      body: { error: "forbidden" },
    });
    const taken = await call("POST", path, "ada", { ttlSec: 120 });
    expect(taken).toMatchObject({ status: 200, body: { status: "taken" } });
    const view = await coord({ actor: agent(), op: "view" });
    expect(view?.notices).toEqual([expect.objectContaining({ code: "taken_over", claimId })]);
    expect((await call("POST", `${roomPath()}/claims/clm_nothere01/takeover`, "ada")).status).toBe(
      404,
    );
    ada.ws.close(1000);
  });

  it("stop a run and its child runs for the run's person or an editor", async () => {
    const runs = new SqlSessionRuns(sql);
    const root = await runs.open({ siteId, credential: CREDENTIAL, label: "Launch" });
    if (!root.ok) throw new Error("no run");
    const child = await runs.open({ siteId, credential: CREDENTIAL, parentRunId: root.run.id });
    if (!child.ok) throw new Error("no child run");
    const childId = child.run.id;
    await coord({
      actor: agent(childId),
      op: "claim",
      scope: [at("/sections/1")],
      intent: "Middle",
      mode: "soft",
      ttlSec: 300,
    });
    const path = `/api/sites/${siteId}/live/runs/${root.run.id}/stop`;
    // Dee is the person the key acts for only through a membership source; here she is not.
    expect(await call("POST", path, "dee")).toMatchObject({
      status: 403,
      body: { error: "not_allowed" },
    });
    expect(await call("POST", path, "adasKey")).toMatchObject({
      status: 403,
      body: { error: "forbidden" },
    });
    const stopped = await call("POST", path, "ada");
    expect(stopped).toMatchObject({
      status: 200,
      body: { runId: root.run.id, runIds: [root.run.id, childId], stopped: 2 },
    });
    expect((await runs.get(childId))?.run.state).toBe("killed");
    const again = await coord({
      actor: agent(childId),
      op: "claim",
      scope: [at("/sections/2")],
      intent: "More",
      mode: "soft",
      ttlSec: 300,
    });
    expect(again).toMatchObject({ status: "refused", problem: "run_stopped" });
    expect(
      (await call("POST", `/api/sites/${siteId}/live/runs/run_nothere01/stop`, "ada")).status,
    ).toBe(404);
  });
});

describe("the work board for people (B6)", () => {
  it("reorders, cancels and takes items with the person's own claim", async () => {
    await level("coordination");
    const planned = await coord({
      actor: agent(),
      op: "plan",
      items: [
        { scope: [at("/sections/3")], intent: "Translate the FAQ" },
        { scope: [at("/sections/4")], intent: "Translate the footer" },
      ],
    });
    if (planned?.status !== "planned") throw new Error("not planned");
    const [first, second] = planned.items as unknown as [{ id: string }, { id: string }];
    const work = (id: string, suffix = "") => `${roomPath()}/work/${id}${suffix}`;

    // An author holds no content:write; a bad body is a 400; at least one change is needed.
    expect((await call("POST", work(first.id), "dee", { order: 0 })).status).toBe(403);
    expect((await call("POST", work(first.id), "ada", { state: "active" })).status).toBe(400);
    expect((await call("POST", work(first.id), "ada", {})).status).toBe(400);
    expect((await call("POST", work("wki_nothere0001"), "ada", { order: 1 })).status).toBe(404);

    const moved = await call("POST", work(second.id), "ada", { order: 0 });
    expect(moved).toMatchObject({ status: 200, body: { status: "updated", item: { order: 0 } } });
    const cancelled = await call("POST", work(second.id), "ada", { state: "abandoned" });
    expect(cancelled).toMatchObject({ body: { item: { state: "abandoned" } } });

    const taken = await call("POST", work(first.id, "/take"), "ada", {});
    expect(taken).toMatchObject({
      status: 200,
      body: { status: "granted", claim: { workItem: first.id, mode: "soft" } },
    });
    expect((taken.body.claim as { actor: { id: string } }).actor.id).toBe("user_01HZX9AA11");
    // Taken once, it is no longer planned.
    expect(await call("POST", work(first.id, "/take"), "ada", {})).toMatchObject({
      status: 409,
      body: { error: "not_planned" },
    });
    const view = await coord({ actor: agent(), op: "view" });
    const items = view?.status === "view" ? view.workItems : [];
    expect(items.find((i) => i.id === first.id)).toMatchObject({ state: "active" });
  });
});
