/**
 * RFC-0058 A4 on real workerd (wrangler's test harness): people join a page's `WorkspaceRoom` and
 * see each other's presence, the room's roll-up reaches the `SiteLobby`, a room woken from
 * hibernation keeps everyone, and build events reach a Build view stream as the page room's
 * `build` frames (also when posted through the old `BuildRoom`).
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { LiveActor, LivePresence } from "@cloudhal/core-contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestHarness } from "wrangler";
import { encodeActor } from "../src/live-protocol.ts";
import type { TestFrame } from "./live-fakes.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "fixtures/live");
const ORIGIN = "https://admin.example.test";
const SITE = "site_01HZX8K3Q9";
const PAGE = "page_01J0CD34EF";
const ROOM = `${SITE}:page:${PAGE}`;

const person = (id: string, name: string): LiveActor => ({
  kind: "human",
  id,
  name,
  color: "#2f6fdb",
  client: "studio",
});
const ADA = person("user_01HZX9AA11", "Ada");
const BOB = person("user_01HZX9BB22", "Bob");
const query = (actor?: LiveActor) =>
  `site=${SITE}&page=${PAGE}${actor ? `&actor=${encodeActor(actor)}` : ""}`;

type Frame = TestFrame;

/** A client socket that keeps what it received and can wait for a frame. */
class Client {
  readonly frames: Frame[] = [];
  readonly #waiters: { test: (f: Frame) => boolean; resolve: (f: Frame) => void }[] = [];
  readonly ws: WebSocket;
  constructor(ws: WebSocket) {
    this.ws = ws;
    ws.accept();
    ws.addEventListener("message", (event) => {
      if (event.data === "pong") return;
      const frame = JSON.parse(String(event.data)) as Frame;
      this.frames.push(frame);
      for (const w of [...this.#waiters]) {
        if (!w.test(frame)) continue;
        this.#waiters.splice(this.#waiters.indexOf(w), 1);
        w.resolve(frame);
      }
    });
  }
  send(frame: Record<string, unknown>) {
    this.ws.send(JSON.stringify({ schemaVersion: 1, ...frame }));
  }
  next(test: (f: Frame) => boolean, ms = 5_000): Promise<Frame> {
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

const upserts =
  (actorId: string, test: (p: LivePresence) => boolean = () => true) =>
  (f: Frame) =>
    f.kind === "presenceDelta" && f.upsert.some((p) => p.actor.id === actorId && test(p));

describe("live rooms on workerd (RFC-0058 A4)", () => {
  let harness: ReturnType<typeof createTestHarness>;

  beforeAll(async () => {
    harness = createTestHarness({
      root,
      workers: [{ configPath: path.join(root, "wrangler.jsonc") }],
    });
    await harness.listen();
  }, 300_000);

  afterAll(async () => {
    await harness?.close();
  });

  async function open(p: string): Promise<Client> {
    const res = await harness.fetch(`${ORIGIN}${p}`, { headers: { upgrade: "websocket" } });
    expect(res.status).toBe(101);
    return new Client(res.webSocket as unknown as WebSocket);
  }

  it("joins, shows presence, pushes the roll-up to the lobby, and survives hibernation", async () => {
    const list = await open(`/lobby/connect?${query(BOB)}`);
    list.send({ kind: "hello" });
    await list.next((f) => f.kind === "welcome");

    const ada = await open(`/room/connect?${query(ADA)}`);
    ada.send({ kind: "hello" });
    await ada.next((f) => f.kind === "welcome");
    const bob = await open(`/room/connect?${query(BOB)}`);
    await ada.next(upserts(BOB.id));

    bob.send({
      kind: "presence",
      at: { siteId: SITE, node: { kind: "page", id: PAGE }, field: "title" },
      activity: "editing",
    });
    const moved = await ada.next(upserts(BOB.id, (p) => p.at.field === "title"));
    expect(moved.upsert[0]?.activity).toBe("editing");

    // The lobby hears it at node level, within the roll-up's second.
    await list.next(upserts(ADA.id));
    const editing = await list.next(upserts(BOB.id, (p) => p.activity === "editing"));
    expect(editing.upsert.every((p) => p.at.field === undefined)).toBe(true);

    // Hibernation: the object goes, the sockets stay; presence and seq go on.
    await new Promise((r) => setTimeout(r, 1_200)); // past the save's one-second gap
    const seq = moved.seq as number;
    await harness.getWorker().evictDurableObject("ROOMS", { name: ROOM, webSockets: "hibernate" });
    ada.send({
      kind: "presence",
      at: { siteId: SITE, node: { kind: "page", id: PAGE }, field: "summary" },
      activity: "editing",
    });
    const after = await bob.next(upserts(ADA.id, (p) => p.at.field === "summary"));
    expect(after.seq).toBeGreaterThan(seq);
    const late = await open(`/room/connect?${query(person("user_01HZX9CC33", "Cy"))}`);
    late.send({ kind: "hello" });
    const welcome = await late.next((f) => f.kind === "welcome");
    const byId = new Map(welcome.presence.map((p) => [p.actor.id, p]));
    expect(byId.get(BOB.id)).toMatchObject({ at: { field: "title" }, activity: "editing" });
    expect(byId.get(ADA.id)).toMatchObject({ at: { field: "summary" } });

    // An agent's touch shows in the room.
    const touched = await harness.fetch(`${ORIGIN}/room/touch`, {
      method: "POST",
      body: JSON.stringify({
        actor: { ...person("key_01J0EF56GH", "Copy editor"), kind: "agent" },
        at: { siteId: SITE, node: { kind: "page", id: PAGE } },
        call: { tool: "edit_body", ops: 2 },
      }),
    });
    expect(await touched.json()).toEqual({ ok: true });
    await ada.next(upserts("key_01J0EF56GH", (p) => p.step === "edit_body · 2 ops"));

    // Ada leaves: the lobby removes her.
    ada.ws.close(1000);
    await list.next(
      (f) => f.kind === "presenceDelta" && f.remove.some((k) => k.actorId === ADA.id),
    );
    for (const c of [bob, late, list]) c.ws.close(1000);
  }, 60_000);

  it("streams build events from the page room to the Build view, also through BuildRoom", async () => {
    const res = await harness.fetch(`${ORIGIN}/hub/events?${query()}`);
    const reader = (res.body as unknown as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const nextLine = async (): Promise<Frame> => {
      for (;;) {
        const nl = buffer.indexOf("\n");
        if (nl >= 0) {
          const text = buffer.slice(0, nl);
          buffer = buffer.slice(nl + 1);
          return JSON.parse(text) as Frame;
        }
        const { value, done } = await reader.read();
        if (done) throw new Error("stream ended");
        buffer += decoder.decode(value, { stream: true });
      }
    };
    expect(await nextLine()).toEqual({ ready: true });
    const raw = await open(`/room/build?${query()}`);

    const page = { id: PAGE, rev: 2, title: "Home", sections: [] };
    const actor = { kind: "agent", id: "agent_builder001", name: "Builder" };
    const sent = await harness.fetch(`${ORIGIN}/hub/changed`, {
      method: "POST",
      body: JSON.stringify({ siteId: SITE, page, tool: "patch_draft", actor }),
    });
    expect(sent.status).toBe(204);
    expect(await nextLine()).toMatchObject({ kind: "changed", siteId: SITE, tool: "patch_draft" });
    const frame = await raw.next((f) => f.kind === "build");
    expect(frame.event).toMatchObject({ type: "CUSTOM", name: "cloudhal.build_change" });

    const legacy = await harness.fetch(`${ORIGIN}/legacy/publish?page=${PAGE}`, {
      method: "POST",
      body: JSON.stringify({
        kind: "rejected",
        siteId: SITE,
        pageId: PAGE,
        tool: "patch_draft",
        actor,
        issues: [],
        at: "2026-12-07T15:00:00.000Z",
      }),
    });
    expect(legacy.status).toBe(204);
    expect(await nextLine()).toMatchObject({ kind: "rejected", pageId: PAGE });
    await reader.cancel();
    raw.ws.close(1000);
  }, 60_000);
});
