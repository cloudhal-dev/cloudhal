/**
 * RFC-0058 §4's own-only live edits on real workerd (#619, wrangler's test harness): a join with
 * an own grant (signed in the `Cloudhal-Actor` header as the admin Worker signs it, kept in the
 * socket's attachment) writes the person's own draft live: a field set lands. A grant on someone
 * else's article is refused (`not_own`), and once the draft is published past the room (the admin
 * Worker's observer tells it), the next field set, body steps or claim frame is refused
 * (`draft_only`): the sender hears `rejected`, then `notice rejoin`, and the socket is closed
 * (1012), so Studio joins again, as a viewer.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ContentEntry, LiveActor } from "@cloudhal/core-contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestHarness } from "wrangler";
import { encodeActor } from "../src/live-protocol.ts";
import type { TestFrame } from "./live-fakes.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "fixtures/live");
const ORIGIN = "https://admin.example.test";

const person = (id: string, name: string): LiveActor => ({
  kind: "human",
  id,
  name,
  color: "#2f6fdb",
  client: "studio",
});
/** The seeded article's author. */
const ADA = person("user_01HZX9AA11", "Ada");
const BOB = person("user_01HZX9BB22", "Bob");

type Frame = TestFrame & { code?: string; body?: { version: number } };

/** A client socket that keeps what it received, can wait for a frame, and knows its close. */
class Client {
  readonly frames: Frame[] = [];
  readonly #waiters: { test: (f: Frame) => boolean; resolve: (f: Frame) => void }[] = [];
  readonly ws: WebSocket;
  readonly closed: Promise<number>;
  constructor(ws: WebSocket) {
    this.ws = ws;
    this.closed = new Promise((resolve) =>
      ws.addEventListener("close", (event) => resolve((event as CloseEvent).code)),
    );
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

const hash = async (value: unknown) => {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
};

describe("own-only live edits on workerd (#619)", () => {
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

  it("lands a field set on one's own draft, refuses the rest and makes the socket rejoin", async () => {
    const seeded = await harness.fetch(`${ORIGIN}/seed?terms=1`, { method: "POST" });
    const entry = (await seeded.json()) as ContentEntry;
    const q = `site=${entry.siteId}&entry=${entry.id}&coord=1&bodies=1&own=draft`;
    const join = async (actor: LiveActor, author = actor.id) => {
      const res = await harness.fetch(
        `${ORIGIN}/room/connect?${q}&author=${author}&actor=${encodeActor(actor)}`,
        { headers: { upgrade: "websocket" } },
      );
      expect(res.status).toBe(101);
      const c = new Client(res.webSocket as unknown as WebSocket);
      c.send({ kind: "hello" });
      await c.next((f) => f.kind === "welcome");
      return c;
    };
    const set = async (c: Client, field: string, value: unknown, base: unknown) =>
      c.send({ kind: "fieldSet", field, value, baseHash: await hash(base) });
    const rejoined = async (c: Client, code: string) => {
      expect(await c.next((f) => f.kind === "rejected")).toMatchObject({ code });
      await c.next((f) => f.kind === "notice" && f.code === "rejoin");
      expect(await c.closed).toBe(1012);
    };
    const read = async () =>
      (
        (await (await harness.fetch(`${ORIGIN}/entry?id=${entry.id}`)).json()) as {
          entry: ContentEntry;
        }
      ).entry;

    // Ada's own draft: her set lands.
    const ada = await join(ADA);
    await set(ada, "title", "Ada, live", "Room writes");
    await ada.next(
      (f) =>
        f.kind === "fieldDelta" &&
        (f.fields as { field: string; value: unknown }[]).some((c) => c.value === "Ada, live"),
    );
    // A grant naming Bob on Ada's article: refused, and Bob rejoins.
    const bob = await join(BOB);
    await set(bob, "title", "Bob's", "Ada, live");
    await rejoined(bob, "not_own");

    // The draft is published past the room (as a REST save would): the next write is refused.
    let stored = await read();
    for (let i = 0; i < 100 && stored.title !== "Ada, live"; i++) {
      await new Promise((r) => setTimeout(r, 100));
      stored = await read();
    }
    expect(stored.title).toBe("Ada, live");
    const published = await harness.fetch(`${ORIGIN}/outside-save`, {
      method: "POST",
      body: JSON.stringify({ entry: { ...stored, status: "published" } }),
    });
    expect(published.status).toBe(200);
    await ada.next((f) => f.kind === "changed");
    await set(ada, "title", "After", "Ada, live");
    await rejoined(ada, "draft_only");
    // Body steps and claim frames under the same grant: refused the same way.
    const steps = await join(ADA);
    const version = (steps.frames.find((f) => f.kind === "welcome")?.body?.version ?? 0) as number;
    const text = { type: "text", text: "X" };
    steps.send({
      kind: "steps",
      version,
      steps: [{ stepType: "replace", from: 1, to: 1, slice: { content: [text] } }],
      clientId: "tab-ada",
      batchId: "b1",
    });
    await rejoined(steps, "draft_only");
    const claims = await join(ADA);
    const at = { siteId: entry.siteId, node: { kind: "entry", id: entry.id }, field: "summary" };
    claims.send({ kind: "claim", scope: [at], intent: "Mine", mode: "soft", ttlSec: 60 });
    await rejoined(claims, "draft_only");
    expect((await read()).title).toBe("Ada, live");
  }, 60_000);
});
