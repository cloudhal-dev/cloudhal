/**
 * RFC-0058 D3 on real workerd (wrangler's test harness): an entry's body in its `WorkspaceRoom`
 * at `bodies` (set on the join, below the API). The `welcome` carries the body; two people's
 * batches commit in order, a stale one rebased once, the sender hearing `accepted` and the other
 * `bodySteps`; a checkpoint after 2 s of quiet writes it to D1 as `via: "live"` with its audit
 * rows and says `saved`; a refused suffix reaches its sender only; and steps that were only in the
 * room's op log survive an eviction: the rebuilt room commits them again on the document it kept,
 * and a returning tab gets the whole document. Waits are for frames and for D1, never fixed.
 * D3b: once the store has refused a body's checkpoints for an hour (the room's writes' clock moved
 * on, `/room/clock`), the room writes a recovery revision and says `recovery_saved {rev, version}`;
 * every frame of that test is checked against `live-frame`.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type ContentEntry, isValid, type LiveActor } from "@cloudhal/core-contracts";
import {
  bodySchema,
  CommitClient,
  type StepBatch,
  stepsFromJSON,
} from "@cloudhal/core-ts/body-doc";
import { RECOVERY_AFTER_MS } from "@cloudhal/core-ts/live";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestHarness } from "wrangler";
import { encodeActor } from "../src/live-protocol.ts";
import type { TestFrame } from "./live-fakes.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "fixtures/live");
const ORIGIN = "https://admin.example.test";
const schema = bodySchema();

const person = (id: string, name: string): LiveActor => ({
  kind: "human",
  id,
  name,
  color: "#2f6fdb",
  client: "studio",
});
const ADA = person("user_01HZXBAA11", "Ada");
const BOB = person("user_01HZXBBB22", "Bob");
const CAROL = person("user_01HZXBCC33", "Carol");

type Frame = TestFrame;

/** A client socket that keeps what it received and can wait for a frame. */
class Socket {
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
  next(test: (f: Frame) => boolean, ms = 10_000): Promise<Frame> {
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

/** A tab: its socket and the editor's commit client over the `welcome`'s body. */
interface Tab {
  s: Socket;
  client: CommitClient;
  version: number;
  /** Frames handed to the client so far. */
  read: number;
}

const insert = (pos: number, content: unknown[]) =>
  stepsFromJSON([{ stepType: "replace", from: pos, to: pos, slice: { content } }]);
const typing = (pos: number, text: string) => insert(pos, [{ type: "text", text }]);

/** Hands the tab's client every body frame it got since the last call. */
function deliver(tab: Tab): void {
  for (const f of tab.s.frames.slice(tab.read)) {
    if (f.kind === "accepted") {
      const { kind: _k, seq: _s, schemaVersion: _v, ...answer } = f;
      tab.client.answer({ kind: "accepted", refused: 0, ...answer } as never);
    } else if (f.kind === "bodySteps")
      tab.client.receive({
        version: f.version as number,
        steps: f.steps as unknown[],
        clientId: (f.clientId as string | undefined) ?? "room",
        batchId: (f.batchId as string | undefined) ?? `seq:${f.seq}`,
      });
  }
  tab.read = tab.s.frames.length;
}

const send = (tab: Tab) => tab.s.send({ kind: "steps", ...(tab.client.send() as StepBatch) });
const accepted = (f: Frame) => f.kind === "accepted";
const bodySteps = (f: Frame) => f.kind === "bodySteps";

describe("live bodies on workerd (RFC-0058 D3)", () => {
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

  async function seeded() {
    const res = await harness.fetch(`${ORIGIN}/seed`, { method: "POST" });
    const entry = (await res.json()) as ContentEntry;
    const read = async () =>
      (await (await harness.fetch(`${ORIGIN}/entry?id=${entry.id}`)).json()) as {
        entry: ContentEntry;
        audit: { seq: number; actor_id: string; outcome: string }[];
        recovery: { actor_id: string; reason: string }[];
      };
    /** D1's entry once `done` holds (polled; the room writes it on its own clock). */
    const stored = async (done: (e: ContentEntry) => boolean) => {
      let saved = await read();
      for (let i = 0; i < 100 && !done(saved.entry); i++) {
        await new Promise((r) => setTimeout(r, 100));
        saved = await read();
      }
      return saved;
    };
    const join = async (actor: LiveActor, hello: Record<string, unknown> = {}): Promise<Tab> => {
      const q = `site=${entry.siteId}&entry=${entry.id}&actor=${encodeActor(actor)}`;
      const res = await harness.fetch(`${ORIGIN}/room/connect?${q}&coord=1&bodies=1`, {
        headers: { upgrade: "websocket" },
      });
      expect(res.status).toBe(101);
      const s = new Socket(res.webSocket as unknown as WebSocket);
      s.send({ kind: "hello", lastSeq: 0, ...hello });
      const welcome = await s.next((f) => f.kind === "welcome");
      const body = welcome.body as { version: number; doc?: unknown } | undefined;
      if (!body?.doc) throw new Error("no body in the welcome");
      const client = new CommitClient(
        `tab-${actor.name}`,
        schema.nodeFromJSON(body.doc),
        body.version,
      );
      return { s, client, version: body.version, read: s.frames.length };
    };
    return { entry, join, stored, name: `${entry.siteId}:entry:${entry.id}` };
  }

  it("commits two people's batches, a stale one rebased once, and checkpoints them as live", async () => {
    const { entry, join, stored } = await seeded();
    const ada = await join(ADA);
    const bob = await join(BOB);
    expect(bob.version).toBe(ada.version);
    ada.client.apply(typing(1, "A"));
    bob.client.apply(typing(10, "B"));
    send(ada);
    // Bob's batch is made on the version before Ada's: the room rebases it once.
    send(bob);
    for (const tab of [ada, bob]) {
      await tab.s.next(accepted);
      await tab.s.next(bodySteps);
    }
    for (const tab of [ada, bob]) deliver(tab);
    expect(ada.client.doc.toJSON()).toEqual(bob.client.doc.toJSON());
    expect(ada.client.doc.textContent).toBe("AOne.TwoB.");
    // After 2 s of quiet: one checkpoint in D1, `saved` to both.
    for (const tab of [ada, bob])
      expect(await tab.s.next((f) => f.code === "saved")).toMatchObject({
        version: ada.version + 2,
      });
    const saved = await stored((e) => e.rev !== entry.rev);
    expect(saved.entry.body.value).toBe("AOne.\n\nTwoB.\n");
    if (saved.entry.body.format !== "markdown") throw new Error("markdown");
    expect(saved.entry.body.blocks?.map((b) => [b.via, b.by?.id])).toEqual([
      ["live", ADA.id],
      ["live", BOB.id],
    ]);
    expect(saved.audit.map((a) => [a.actor_id, a.outcome])).toEqual([
      [ADA.id, "ok"],
      [BOB.id, "ok"],
    ]);
    for (const tab of [ada, bob]) tab.s.ws.close(1000);
  }, 60_000);

  it("reports a refused suffix to its sender only; the other gets the committed prefix", async () => {
    const { join } = await seeded();
    const ada = await join(ADA);
    const bob = await join(BOB);
    const end = ada.client.doc.content.size + 1;
    ada.client.apply([
      ...typing(1, "X"),
      ...insert(end, [{ type: "directiveLeaf", attrs: { name: "nope", props: {} } }]),
    ]);
    send(ada);
    const answer = await ada.s.next(accepted);
    expect(answer).toMatchObject({ refused: 1, code: "unknown_component" });
    expect(answer.steps).toHaveLength(1);
    const others = await bob.s.next(bodySteps);
    expect(others.steps).toHaveLength(1);
    expect(bob.s.frames.some(accepted)).toBe(false);
    deliver(ada);
    deliver(bob);
    expect(ada.client.doc.toJSON()).toEqual(bob.client.doc.toJSON());
    for (const tab of [ada, bob]) tab.s.ws.close(1000);
  }, 60_000);

  it("keeps steps that were only in the op log through an eviction (store before save)", async () => {
    const { entry, join, stored, name } = await seeded();
    const ada = await join(ADA);
    ada.client.apply(typing(1, "A"));
    send(ada);
    // `accepted` is sent behind the op log's write: the step is in the room's storage.
    await ada.s.next(accepted);
    deliver(ada);
    const before = ada.client.doc.toJSON();
    await harness.getWorker().evictDurableObject("ROOMS", { name });
    // The rebuilt room (woken by its alarm) commits the logged batch again and checkpoints it.
    const saved = await stored((e) => e.rev !== entry.rev);
    expect(saved.entry.body.value).toBe("AOne.\n\nTwo.\n");
    expect(saved.audit.map((a) => a.actor_id)).toEqual([ADA.id]);
    // A tab of the earlier copy comes back with its version: a new count, the whole document.
    const carol = await join(CAROL, { bodyVersion: ada.version + 1 });
    expect(carol.version).not.toBe(ada.version + 1);
    expect(carol.client.doc.toJSON()).toEqual(before);
    carol.s.ws.close(1000);
  }, 60_000);
  it("writes a recovery revision once the store has refused the body's checkpoints for an hour", async () => {
    const { entry, join, stored } = await seeded();
    const q = `site=${entry.siteId}&entry=${entry.id}`;
    const manifest = async (unconfirmed: boolean) =>
      expect(
        (
          await harness.fetch(`${ORIGIN}/catalog?${q}&unconfirmed=${unconfirmed ? 1 : 0}`, {
            method: "POST",
          })
        ).status,
      ).toBe(204);
    // Without a confirmed manifest a fresh theme block name is kept, so the room takes it.
    await manifest(true);
    const ada = await join(ADA);
    const end = ada.client.doc.content.size + 1;
    ada.client.apply([
      ...typing(1, "A"),
      ...insert(end, [{ type: "directiveLeaf", attrs: { name: "nope", props: {} } }]),
    ]);
    send(ada);
    expect((await ada.s.next(accepted)).refused ?? 0).toBe(0);
    // The manifest comes: the store refuses the checkpoint after 2 s of quiet.
    await manifest(false);
    const refused = await ada.s.next((f) => f.code === "save_refused" && "version" in f);
    // An hour on (the room's writes' clock), the next try is the recovery revision.
    const moved = await harness.fetch(`${ORIGIN}/room/clock?${q}&ms=${RECOVERY_AFTER_MS}`, {
      method: "POST",
    });
    expect(moved.status).toBe(204);
    const recovered = await ada.s.next((f) => f.code === "recovery_saved");
    const saved = await stored((e) => e.rev !== entry.rev);
    expect(recovered).toMatchObject({ rev: saved.entry.rev, version: refused.version });
    expect(saved.entry.body.value).toBe("AOne.\n\nTwo.\n\n::nope\n");
    expect(saved.audit.map((a) => a.actor_id)).toEqual([ADA.id]);
    expect(saved.recovery).toEqual([
      { actor_id: "sys_liveroom", reason: expect.stringContaining(ADA.id) },
    ]);
    for (const f of ada.s.frames) expect(isValid("live-frame", f), JSON.stringify(f)).toBe(true);
    ada.s.ws.close(1000);
  }, 60_000);
});
