/**
 * RFC-0058 A4 on real workerd (wrangler's test harness): people join a page's `WorkspaceRoom` and
 * see each other's presence, the room's roll-up reaches the `SiteLobby`, a room woken from
 * hibernation keeps everyone, and build events reach a Build view stream as the page room's
 * `build` frames (also when posted through the old `BuildRoom`). Phase A5: the objects refuse a
 * forged actor and a used join token, and the server-sent events fallback (`durableLiveHub`)
 * relays the room's frames and carries frames up. B5: a listening agent gets its scope's frames
 * (no carets), a digest, and a fresh welcome after hibernation. B4b: a write over a block a person
 * is in is filed as a proposal. C4a: people's live fields land, move and survive an eviction.
 * C4b: people's page patches and an agent's patch_draft land together through one sequencer,
 * structure wins with a pointer, the welcome's version survives an eviction, and a person's
 * whole-page save is sequenced as their patch. C5: a save that bypassed the room is told to it
 * after the commit (the admin Worker's observer): `changed`, then the change as a patch by its
 * writer, both kept at the room's checkpoint. #627: an agent's patch_draft the room files as a
 * page proposal is told to its people as `notice {code: "proposal_filed"}`.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  ContentEntry,
  LiveActor,
  LivePresence,
  Page,
  SurfaceSection,
} from "@cloudhal/core-contracts";
import { isValid } from "@cloudhal/core-contracts";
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
    // A generated session secret (never a fixed one in a fixture).
    const secret = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    harness = createTestHarness({
      root,
      workers: [
        { configPath: path.join(root, "wrangler.jsonc"), secrets: { BETTER_AUTH_SECRET: secret } },
      ],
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

  it("refuses a forged actor and a used join token (A5)", async () => {
    const forged = await harness.fetch(`${ORIGIN}/room/connect?${query(ADA)}&forge=1`, {
      headers: { upgrade: "websocket" },
    });
    expect(forged.status).toBe(401);
    await forged.body?.cancel();
    const lobbyForged = await harness.fetch(`${ORIGIN}/lobby/connect?${query(ADA)}&forge=1`, {
      headers: { upgrade: "websocket" },
    });
    expect(lobbyForged.status).toBe(401);
    await lobbyForged.body?.cancel();
    const jti = crypto.randomUUID();
    const first = await open(`/room/connect?${query(ADA)}&jti=${jti}`);
    const again = await harness.fetch(`${ORIGIN}/room/connect?${query(ADA)}&jti=${jti}`, {
      headers: { upgrade: "websocket" },
    });
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: "join_token_used" });
    first.ws.close(1000);
  }, 60_000);

  it("relays a room over the server-sent events fallback, frames up and down (A5)", async () => {
    const res = await harness.fetch(`${ORIGIN}/hub/stream?${query(BOB)}`);
    const reader = (res.body as unknown as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const nextLine = async (): Promise<Frame & { conn?: string }> => {
      for (;;) {
        const nl = buffer.indexOf("\n");
        if (nl >= 0) {
          const text = buffer.slice(0, nl);
          buffer = buffer.slice(nl + 1);
          return JSON.parse(text) as Frame & { conn?: string };
        }
        const { value, done } = await reader.read();
        if (done) throw new Error("stream ended");
        buffer += decoder.decode(value, { stream: true });
      }
    };
    const { conn } = await nextLine();
    expect(conn).toMatch(/^[0-9a-f-]{36}$/);
    const post = (body: string, as: LiveActor = BOB) =>
      harness.fetch(`${ORIGIN}/hub/frame?${query(as)}&conn=${conn}`, { method: "POST", body });
    const hello = await post(JSON.stringify({ schemaVersion: 1, kind: "hello" }));
    expect(hello.status).toBe(204);
    // The room's batch with Bob's own arrival may come first.
    let early = await nextLine();
    while (early.kind !== "welcome") early = await nextLine();
    // Another person cannot write into Bob's connection.
    const other = await post(JSON.stringify({ schemaVersion: 1, kind: "hello" }), ADA);
    expect(other.status).toBe(404);
    await other.body?.cancel();
    expect((await post("ping")).status).toBe(204);
    const moved = await post(
      JSON.stringify({
        schemaVersion: 1,
        kind: "presence",
        at: { siteId: SITE, node: { kind: "page", id: PAGE }, field: "title" },
        activity: "editing",
      }),
    );
    expect(moved.status).toBe(204);
    for (;;) {
      const line = await nextLine();
      if (line.kind === "presenceDelta" && line.upsert.some((p) => p.at.field === "title")) break;
    }
    await reader.cancel();
  }, 60_000);

  it("keeps claims through the room API and people's frames, across hibernation (B3)", async () => {
    const page = "page_01J0CD34EG";
    const q = (actor: LiveActor) => `site=${SITE}&page=${page}&actor=${encodeActor(actor)}`;
    const at = { siteId: SITE, node: { kind: "page", id: page }, pointer: "/sections/0" };
    const agent: LiveActor = {
      ...person("key_01J0EF56GH", "Copy editor"),
      kind: "agent",
      mode: "auto",
      runId: "run_01J0GH78JK",
    };
    const coord = async (body: Record<string, unknown>) => {
      const res = await harness.fetch(`${ORIGIN}/room/coord?site=${SITE}&page=${page}`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(200);
      return (await res.json()) as Record<string, unknown>;
    };
    const ada = await open(`/room/connect?${q(ADA)}&coord=1&role=editor`);
    ada.send({ kind: "hello" });
    await ada.next((f) => f.kind === "welcome");
    const claim = {
      actor: agent,
      op: "claim",
      scope: [at],
      intent: "Rewrite the hero",
      mode: "soft",
      ttlSec: 300,
      requestId: "req_workerd01",
    };
    const granted = await coord(claim);
    expect(granted).toMatchObject({ status: "granted", claim: { intent: "Rewrite the hero" } });
    expect(await coord(claim)).toEqual(granted);
    await ada.next((f) => f.kind === "claimDelta" && (f.upsert as unknown[]).length === 1);
    ada.send({ kind: "claim", scope: [at], intent: "Mine", mode: "soft", ttlSec: 60 });
    expect(await ada.next((f) => f.kind === "rejected")).toMatchObject({ code: "claim_conflict" });

    // The claim is in the room's storage: an evicted room still holds it.
    await new Promise((r) => setTimeout(r, 1_200));
    const name = `${SITE}:page:${page}`;
    await harness.getWorker().evictDurableObject("ROOMS", { name, webSockets: "hibernate" });
    const view = await coord({ actor: BOB, op: "view" });
    expect(view).toMatchObject({
      status: "view",
      claims: [{ claim: { intent: "Rewrite the hero" } }],
    });
    ada.ws.close(1000);
  }, 60_000);

  it("keeps an acknowledged write through an eviction and never applies a retry twice (B4a)", async () => {
    const seeded = await harness.fetch(`${ORIGIN}/seed`, { method: "POST" });
    expect(seeded.status).toBe(200);
    const entry = (await seeded.json()) as ContentEntry;
    const block = entry.body.blocks?.[0];
    const agent: LiveActor = { ...person("key_01J0EF56GJ", "Writer"), kind: "agent" };
    const request = {
      requestId: "rw_workerd_000000001",
      actor: agent,
      writer: { actor: { kind: "agent", id: agent.id, name: agent.name }, scopes: ["*"] },
      client: "mcp Claude",
      tool: "edit_body",
      args: {
        siteId: entry.siteId,
        entryId: entry.id,
        rev: entry.rev,
        ops: [{ op: "replace", block: block?.id, ifHash: block?.hash, markdown: "Uno." }],
      },
      formsWrite: false,
      at: { siteId: entry.siteId, node: { kind: "entry", id: entry.id } },
      touch: { call: { tool: "edit_body", ops: 1 } },
    };
    const write = async () => {
      const res = await harness.fetch(
        `${ORIGIN}/room/write?site=${entry.siteId}&entry=${entry.id}`,
        { method: "POST", body: JSON.stringify(request) },
      );
      expect(res.status).toBe(200);
      return (await res.json()) as Record<string, unknown>;
    };
    const read = async () => {
      const res = await harness.fetch(`${ORIGIN}/entry?id=${entry.id}`);
      return (await res.json()) as {
        entry: ContentEntry;
        audit: { seq: number; actor_id: string; outcome: string }[];
      };
    };
    // Answered once the op log holding it is durable in the room's storage, before D1 has it.
    expect(await write()).toMatchObject({ status: "applied", seq: 1, pending: true });
    expect((await read()).entry.rev).toBe(entry.rev);
    // Evicted before its checkpoint: the room's memory, timers and answer cache are gone.
    const name = `${entry.siteId}:entry:${entry.id}`;
    await harness.getWorker().evictDurableObject("ROOMS", { name });
    // The retried request wakes the rebuilt room: refused by its hash, not applied again.
    expect(await write()).toMatchObject({ status: "refused", error: { code: "conflict" } });
    // The rebuilt room applies its log and commits it (2 s after its last write).
    let saved = await read();
    for (let i = 0; i < 50 && saved.entry.rev === entry.rev; i++) {
      await new Promise((r) => setTimeout(r, 200));
      saved = await read();
    }
    expect(saved.entry.rev).toBe(entry.rev + 1);
    expect(saved.entry.body.value).toBe("Uno.\n\nTwo.\n");
    expect(saved.audit).toEqual([{ seq: 1, actor_id: agent.id, outcome: "ok" }]);
  }, 60_000);

  it("relays a room to a listening agent: its scope, no carets, a digest, a wake (B5)", async () => {
    const page = "page_01J0LS77TN";
    const q = (actor: LiveActor) => `site=${SITE}&page=${page}&actor=${encodeActor(actor)}`;
    const agent: LiveActor = { ...person("agent_listen0001", "Listener"), kind: "agent" };
    const title = { siteId: SITE, node: { kind: "page", id: page }, field: "title" };
    const scopes = encodeURIComponent(JSON.stringify([title]));
    const res = await harness.fetch(`${ORIGIN}/room/listen?${q(agent)}&scopes=${scopes}`);
    expect(res.status).toBe(200);
    const reader = (res.body as unknown as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const seen: Frame[] = [];
    const next = async (test: (f: Frame) => boolean): Promise<Frame> => {
      const had = seen.find(test);
      if (had) return had;
      for (;;) {
        const nl = buffer.indexOf("\n");
        if (nl >= 0) {
          const frame = JSON.parse(buffer.slice(0, nl)) as Frame;
          buffer = buffer.slice(nl + 1);
          seen.push(frame);
          if (test(frame)) return frame;
          continue;
        }
        const { value, done } = await reader.read();
        if (done) throw new Error("stream ended");
        buffer += decoder.decode(value, { stream: true });
      }
    };
    await next((f) => f.kind === "welcome");

    const ada = await open(`/room/connect?${q(ADA)}`);
    ada.send({ kind: "hello" });
    await ada.next((f) => f.kind === "welcome");
    const bob = await open(`/room/connect?${q(BOB)}`);
    bob.send({ kind: "hello" });
    // Bob types in the title (in scope) with a caret; Ada reads the summary (out of scope).
    bob.send({
      kind: "presence",
      at: { ...title, range: { anchor: 1, head: 3 } },
      activity: "editing",
    });
    ada.send({ kind: "presence", at: { ...title, field: "summary" }, activity: "viewing" });
    const bobs = await next(upserts(BOB.id, (p) => p.at.field === "title"));
    expect(JSON.stringify(bobs)).not.toContain('"range"');
    expect(JSON.stringify(bobs)).not.toContain('"avatar"');
    const digest = await next((f) => f.kind === "digest");
    expect(digest).toMatchObject({ presenceCounts: { people: expect.any(Number) } });
    expect(seen.some(upserts(ADA.id, (p) => p.at.field === "summary"))).toBe(false);
    // People still get everything: Ada sees Bob's caret.
    await ada.next(upserts(BOB.id, (p) => p.at.range !== undefined));

    // Hibernation keeps the listener: the woken room sends it a fresh scoped welcome.
    const welcomes = seen.filter((f) => f.kind === "welcome").length;
    await harness.getWorker().evictDurableObject("ROOMS", {
      name: `${SITE}:page:${page}`,
      webSockets: "hibernate",
    });
    bob.send({ kind: "presence", at: title, activity: "viewing" });
    await next(
      (f) => f.kind === "welcome" && seen.filter((w) => w.kind === "welcome").length > welcomes,
    );
    await reader.cancel();
    ada.ws.close(1000);
    bob.ws.close(1000);
  }, 60_000);

  it("files a write over the block a person is in as a proposal in D1, not in the log (B4b)", async () => {
    const seeded = await harness.fetch(`${ORIGIN}/seed`, { method: "POST" });
    const entry = (await seeded.json()) as ContentEntry;
    const block = entry.body.blocks?.[0];
    const q = `site=${entry.siteId}&entry=${entry.id}`;
    const ada = await open(`/room/connect?${q}&actor=${encodeActor(ADA)}&coord=1&role=editor`);
    ada.send({ kind: "hello" });
    await ada.next((f) => f.kind === "welcome");
    const node = { kind: "entry", id: entry.id };
    ada.send({
      kind: "presence",
      at: { siteId: entry.siteId, node, field: "body", block: block?.id },
      activity: "editing",
    });
    await ada.next(upserts(ADA.id, (p) => p.at.block === block?.id));
    const agent: LiveActor = { ...person("key_01J0EF56GK", "Writer"), kind: "agent" };
    const res = await harness.fetch(`${ORIGIN}/room/write?${q}`, {
      method: "POST",
      body: JSON.stringify({
        requestId: "rw_workerd_landing01",
        actor: agent,
        writer: { actor: { kind: "agent", id: agent.id, name: agent.name }, scopes: ["*"] },
        client: "mcp Claude",
        tool: "edit_body",
        args: {
          siteId: entry.siteId,
          entryId: entry.id,
          rev: entry.rev,
          ops: [{ op: "replace", block: block?.id, ifHash: block?.hash, markdown: "Mine." }],
        },
        formsWrite: false,
        at: { siteId: entry.siteId, node },
        touch: { call: { tool: "edit_body", ops: 1 } },
      }),
    });
    expect(res.status).toBe(200);
    const answer = (await res.json()) as Record<string, unknown>;
    expect(answer).toMatchObject({
      status: "proposed",
      result: { proposal: { status: "open" } },
      notices: [{ code: "downgraded_to_proposal", reason: "occupied" }],
    });
    expect(answer).not.toHaveProperty("seq");
    // Nothing waits for a checkpoint: the entry stays as Ada left it.
    await new Promise((r) => setTimeout(r, 2_500));
    expect(
      (await (await harness.fetch(`${ORIGIN}/entry?id=${entry.id}`)).json()) as object,
    ).toMatchObject({
      entry: { rev: entry.rev },
      audit: [],
    });
    ada.ws.close(1000);
  }, 60_000);

  it("lands people's live fields, field_moved then last writer wins, through an eviction (C4a)", async () => {
    const seeded = await harness.fetch(`${ORIGIN}/seed`, { method: "POST" });
    const entry = (await seeded.json()) as ContentEntry;
    const q = `site=${entry.siteId}&entry=${entry.id}`;
    const join = async (actor: LiveActor) => {
      const c = await open(`/room/connect?${q}&actor=${encodeActor(actor)}&coord=1`);
      c.send({ kind: "hello" });
      await c.next((f) => f.kind === "welcome");
      return c;
    };
    const hash = async (value: unknown) => {
      const bytes = new TextEncoder().encode(JSON.stringify(value));
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
    };
    const set = async (c: Client, field: string, value: unknown, base: unknown) =>
      c.send({ kind: "fieldSet", field, value, baseHash: await hash(base) });
    const changed = (field: string, value: unknown) => (f: Frame) =>
      f.kind === "fieldDelta" &&
      (f.fields as { field: string; value: unknown }[]).some(
        (c) => c.field === field && c.value === value,
      );
    const read = async () =>
      (await (await harness.fetch(`${ORIGIN}/entry?id=${entry.id}`)).json()) as {
        entry: ContentEntry;
        audit: { seq: number; actor_id: string; outcome: string }[];
      };
    const ada = await join(ADA);
    const bob = await join(BOB);
    // Two people on two fields: both land, and both see both.
    await set(ada, "title", "Room, live", "Room writes");
    await set(bob, "fields.price", 12, null);
    for (const c of [ada, bob]) {
      await c.next(changed("title", "Room, live"));
      await c.next(changed("fields.price", 12));
    }
    // Everyone saw them, so they are in the room's storage: evicted before the checkpoint, the
    // rebuilt room (woken by its alarm) applies its log once and commits it.
    const name = `${entry.siteId}:entry:${entry.id}`;
    await harness.getWorker().evictDurableObject("ROOMS", { name });
    let saved = await read();
    for (let i = 0; i < 50 && saved.entry.rev === entry.rev; i++) {
      await new Promise((r) => setTimeout(r, 200));
      saved = await read();
    }
    expect(saved.entry).toMatchObject({ title: "Room, live", fields: { price: 12 } });
    expect(saved.entry.rev).toBe(entry.rev + 1);
    expect(saved.audit.map((a) => a.actor_id)).toEqual([ADA.id, BOB.id]);
    const carol = await join(person("user_01HZX9CC33", "Carol"));
    // The same field inside 5 s: the stale writer alone hears field_moved.
    await set(carol, "title", "Carol's", "Room, live");
    await carol.next(changed("title", "Carol's"));
    const dan = await join(person("user_01HZX9DD44", "Dan"));
    await set(dan, "title", "Dan's", "Room, live");
    expect(await dan.next((f) => f.kind === "notice" && f.code === "field_moved")).toMatchObject({
      field: "title",
      value: "Carol's",
    });
    // An invalid typed value is refused.
    await set(dan, "fields.price", 0.1, 12);
    expect(await dan.next((f) => f.kind === "rejected")).toMatchObject({
      issues: [{ field: "fields.price" }],
    });
    // After 5 s the last writer wins.
    await new Promise((r) => setTimeout(r, 5_200));
    await set(dan, "title", "Dan's", "Room, live");
    await carol.next(changed("title", "Dan's"));
    for (const c of [carol, dan]) c.ws.close(1000);
  }, 60_000);

  it("sequences people's page patches with an agent's patch_draft, through an eviction (C4b)", async () => {
    const seeded = await harness.fetch(`${ORIGIN}/seed-page`, { method: "POST" });
    expect(seeded.status).toBe(200);
    const page = (await seeded.json()) as Page;
    const q = `site=${page.siteId}&page=${page.id}`;
    const join = async (actor: LiveActor) => {
      const c = await open(`/room/connect?${q}&actor=${encodeActor(actor)}&coord=1`);
      c.send({ kind: "hello" });
      const welcome = await c.next((f) => f.kind === "welcome");
      return { c, version: (welcome as { version?: number }).version };
    };
    let batch = 0;
    const patch = (c: Client, rev: number, ops: unknown[]) =>
      c.send({ kind: "patch", rev, ops, clientId: "tab-1", batchId: `tab-1:s:${++batch}` });
    const setText = (section: number, index: number, value: string) => ({
      op: "replace",
      path: `/sections/${section}/components/${index + 1}/props/text`,
      value,
    });
    const patched = (rev: number) => (f: Frame) =>
      f.kind === "pagePatched" && (f as { rev?: number }).rev === rev;
    const read = async () =>
      (await (await harness.fetch(`${ORIGIN}/page?id=${page.id}`)).json()) as {
        page: Page;
        audit: { seq: number; actor_id: string; tool: string; channel: string }[];
      };
    const text = (p: Page, s: number, id: string) =>
      (p.sections[s] as SurfaceSection).components.find((x) => x.id === id)?.props?.text;
    const ada = await join(ADA);
    const bob = await join(BOB);
    expect(ada.version).toBe(0);
    // Two people and an agent, all from version 0, on different components: no 409.
    patch(ada.c, 0, [setText(0, 0, "A0 by Ada")]);
    patch(bob.c, 0, [setText(1, 0, "B0 by Bob")]);
    // Both sockets' patches are in the room before the agent's request (a separate connection).
    for (const rev of [1, 2]) await ada.c.next(patched(rev));
    const agent: LiveActor = { ...person("key_01J0EF56GL", "Writer"), kind: "agent" };
    const res = await harness.fetch(`${ORIGIN}/room/write?${q}`, {
      method: "POST",
      body: JSON.stringify({
        requestId: "rw_workerd_pages0001",
        actor: agent,
        writer: { actor: { kind: "agent", id: agent.id, name: agent.name }, scopes: ["*"] },
        client: "mcp Claude",
        tool: "patch_draft",
        args: { siteId: page.siteId, pageId: page.id, rev: page.rev, ops: [setText(0, 2, "A2")] },
        formsWrite: false,
        at: { siteId: page.siteId, node: { kind: "page", id: page.id } },
        touch: { call: { tool: "patch_draft", ops: 1 } },
      }),
    });
    expect(await res.json()).toMatchObject({ status: "applied", seq: 3, pending: true });
    for (const { c } of [ada, bob]) for (const rev of [1, 2, 3]) await c.next(patched(rev));
    // Structure wins: Bob removes h1, Ada (still at 3) edits it and alone hears the pointer.
    patch(bob.c, 3, [
      { op: "remove", path: "/sections/0/components/0/children/1" },
      { op: "remove", path: "/sections/0/components/2" },
    ]);
    await ada.c.next(patched(4));
    patch(ada.c, 3, [setText(0, 1, "A1 by Ada")]);
    const rejected = await ada.c.next((f) => f.kind === "rejected");
    expect(rejected).toMatchObject({ code: "structure_changed" });
    expect(JSON.stringify(rejected)).toContain("/sections/0/components/2");
    // Evicted before the checkpoint: the rebuilt room applies its log once, at the same versions.
    await harness
      .getWorker()
      .evictDurableObject("ROOMS", { name: `${page.siteId}:page:${page.id}` });
    let saved = await read();
    for (let i = 0; i < 50 && saved.page.rev === page.rev; i++) {
      await new Promise((r) => setTimeout(r, 200));
      saved = await read();
    }
    expect(saved.page.rev).toBe(page.rev + 1);
    expect([
      text(saved.page, 0, "h0"),
      text(saved.page, 1, "h0"),
      text(saved.page, 0, "h2"),
    ]).toEqual(["A0 by Ada", "B0 by Bob", "A2"]);
    expect(saved.audit.map((a) => [a.seq, a.tool, a.channel])).toEqual([
      [1, "page_patch", "studio"],
      [2, "page_patch", "studio"],
      [3, "patch_draft", "mcp"],
      [4, "page_patch", "studio"],
    ]);
    const carol = await join(person("user_01HZX9CC33", "Carol"));
    expect(carol.version).toBe(4);
    // A whole-page save from the stored page is sequenced as the person's patch.
    const sent = structuredClone(saved.page);
    ((sent.sections[1] as SurfaceSection).components[1] as { props: unknown }).props = {
      text: "B0 by Carol",
      level: 2,
    };
    const save = await harness.fetch(`${ORIGIN}/room/save?${q}`, {
      method: "POST",
      body: JSON.stringify({
        page: sent,
        actor: person("user_01HZX9CC33", "Carol"),
        formsWrite: false,
      }),
    });
    expect(await save.json()).toMatchObject({
      status: "saved",
      pending: false,
      page: { rev: page.rev + 2 },
    });
    await carol.c.next(patched(5));
    for (const { c } of [ada, bob, carol]) c.ws.close(1000);
  }, 60_000);

  it("tells a page's people when it files an agent's patch_draft as a page proposal (#627)", async () => {
    const seeded = await harness.fetch(`${ORIGIN}/seed-page`, { method: "POST" });
    const page = (await seeded.json()) as Page;
    const q = `site=${page.siteId}&page=${page.id}`;
    const node = { kind: "page", id: page.id };
    const join = async (actor: LiveActor) => {
      const c = await open(`/room/connect?${q}&actor=${encodeActor(actor)}&coord=1`);
      c.send({ kind: "hello" });
      await c.next((f) => f.kind === "welcome");
      return c;
    };
    const ada = await join(ADA);
    const bob = await join(BOB);
    // Ada works in the first section: the agent's write there becomes a proposal.
    ada.send({
      kind: "presence",
      at: { siteId: page.siteId, node, pointer: "/sections/0" },
      activity: "editing",
    });
    await ada.next(upserts(ADA.id, (p) => p.at.pointer === "/sections/0"));
    const agent: LiveActor = { ...person("key_01J0EF56GM", "Writer"), kind: "agent" };
    const res = await harness.fetch(`${ORIGIN}/room/write?${q}`, {
      method: "POST",
      body: JSON.stringify({
        requestId: "rw_workerd_filed0627",
        actor: agent,
        writer: { actor: { kind: "agent", id: agent.id, name: agent.name }, scopes: ["*"] },
        client: "mcp Claude",
        tool: "patch_draft",
        args: {
          siteId: page.siteId,
          pageId: page.id,
          rev: page.rev,
          ops: [{ op: "replace", path: "/sections/0/components/2/props/text", value: "Bot" }],
        },
        formsWrite: false,
        at: { siteId: page.siteId, node },
        touch: { call: { tool: "patch_draft", ops: 1 } },
      }),
    });
    const answer = (await res.json()) as { status: string; result?: { proposal?: { id: string } } };
    expect(answer).toMatchObject({ status: "proposed", result: { proposal: { status: "open" } } });
    const proposalId = answer.result?.proposal?.id;
    for (const c of [ada, bob]) {
      const filed = await c.next((f) => f.kind === "notice" && f.code === "proposal_filed");
      expect(filed).toMatchObject({ proposalId, by: { id: agent.id, kind: "agent" } });
      expect(isValid("live-frame", filed)).toBe(true);
    }
    for (const c of [ada, bob]) c.ws.close(1000);
  }, 60_000);

  it("tells a page's room about a save that bypassed it: changed, then the patch (C5)", async () => {
    const seeded = await harness.fetch(`${ORIGIN}/seed-page`, { method: "POST" });
    const page = (await seeded.json()) as Page;
    const q = `site=${page.siteId}&page=${page.id}`;
    const ada = await open(`/room/connect?${q}&actor=${encodeActor(ADA)}&coord=1`);
    ada.send({ kind: "hello" });
    await ada.next((f) => f.kind === "welcome");
    ada.send({
      kind: "patch",
      rev: 0,
      ops: [{ op: "replace", path: "/sections/1/components/1/props/text", value: "B0 by Ada" }],
      clientId: "tab-1",
      batchId: "tab-1:c5:1",
    });
    await ada.next((f) => f.kind === "pagePatched" && (f as { rev?: number }).rev === 1);
    // Olive's save of the stored page (Ada's patch not in it) changes another section.
    const sent = structuredClone(page);
    ((sent.sections[0] as SurfaceSection).components[1] as { props: unknown }).props = {
      text: "A0 by Olive",
      level: 2,
    };
    const res = await harness.fetch(`${ORIGIN}/outside-save`, {
      method: "POST",
      body: JSON.stringify({ page: sent }),
    });
    expect(res.status, await res.clone().text()).toBe(200);
    const changed = await ada.next((f) => f.kind === "changed");
    expect(changed).toMatchObject({
      rev: page.rev + 1,
      via: "api",
      actor: { id: "user_01HZX9OO44" },
      changed: [{ pointer: "/sections/0/components/1" }],
    });
    const olives = await ada.next(
      (f) => f.kind === "pagePatched" && (f as { rev?: number }).rev === 2,
    );
    expect(olives).toMatchObject({ actor: { id: "user_01HZX9OO44" } });
    // The room's checkpoint keeps both edits.
    const text = (p: Page, s: number) =>
      (p.sections[s] as SurfaceSection).components.find((x) => x.id === "h0")?.props?.text;
    let saved = (await (await harness.fetch(`${ORIGIN}/page?id=${page.id}`)).json()) as {
      page: Page;
    };
    for (let i = 0; i < 50 && saved.page.rev < page.rev + 2; i++) {
      await new Promise((r) => setTimeout(r, 200));
      saved = (await (await harness.fetch(`${ORIGIN}/page?id=${page.id}`)).json()) as {
        page: Page;
      };
    }
    expect([text(saved.page, 0), text(saved.page, 1)]).toEqual(["A0 by Olive", "B0 by Ada"]);
    expect(ada.frames.filter((f) => f.kind === "changed")).toHaveLength(1);
    ada.ws.close(1000);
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
