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
 * D4: an agent's `edit_body` (`/room/write`) beside a person typing in another paragraph is
 * applied as steps the person hears by the agent and saved with their typing, nothing lost; and
 * an article's body saved past the room (`/outside-save`, as an API key's `PUT`) over unsaved
 * typing gets a 409 after the room checkpoints, then, saved again, comes in as steps by its writer.
 * E8: a run's body branch accepted past the room while a person types (the run review's `accept`)
 * is written after the room stores the typing, comes in as steps by the agent, and keeps both; an
 * accept whose block the person is typing in is stale, and the typing stays.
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
const BOT: LiveActor = { ...person("key_01J0EFB0T1", "Bot"), kind: "agent" };
const OLIVE = "user_01HZX9OO44";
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
const by = (f: Frame) => (f.actor as { id?: string } | undefined)?.id;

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
    const q = `site=${entry.siteId}&entry=${entry.id}`;
    /** An agent's read of the live body (`readBodyRoom`). */
    const readBody = async () =>
      (
        (await (await harness.fetch(`${ORIGIN}/room/body?${q}`)).json()) as {
          read: { markdown: string; blocks: { id: string; hash: string }[] } | null;
        }
      ).read;
    /** An agent's `edit_body` through the room (`writeRoom`). */
    const agentEdit = async (ops: unknown[]) => {
      const res = await harness.fetch(`${ORIGIN}/room/write?${q}`, {
        method: "POST",
        body: JSON.stringify({
          requestId: `rw_${crypto.randomUUID().replaceAll("-", "")}`,
          actor: BOT,
          writer: { actor: { kind: "agent", id: BOT.id, name: BOT.name }, scopes: ["*"] },
          client: "mcp Claude",
          tool: "edit_body",
          args: { siteId: entry.siteId, entryId: entry.id, rev: entry.rev, ops },
          formsWrite: false,
          at: { siteId: entry.siteId, node: { kind: "entry", id: entry.id } },
          touch: { call: { tool: "edit_body", ops: ops.length } },
        }),
      });
      expect(res.status).toBe(200);
      return (await res.json()) as Record<string, unknown>;
    };
    /** The article saved past its room by Olive's API key, with `value` as its body. */
    const outsideSave = (from: ContentEntry, value: string) =>
      harness.fetch(`${ORIGIN}/outside-save`, {
        method: "POST",
        body: JSON.stringify({ entry: { ...from, body: { format: "markdown", value } } }),
      });
    /** E8: the run's branch filed on the article, then accepted as Olive (`ops`: some of it). */
    const fileBranch = async (ops: unknown[], runId: string) =>
      (await (
        await harness.fetch(`${ORIGIN}/proposal`, {
          method: "POST",
          body: JSON.stringify({ siteId: entry.siteId, entryId: entry.id, ops, runId }),
        })
      ).json()) as { id: string };
    const accept = async (id: string, ops?: number[]) => {
      const res = await harness.fetch(`${ORIGIN}/proposal/accept`, {
        method: "POST",
        body: JSON.stringify({ siteId: entry.siteId, id, ...(ops ? { ops } : {}) }),
      });
      return { status: res.status, ...((await res.json()) as Record<string, unknown>) };
    };
    return {
      entry,
      join,
      stored,
      readBody,
      agentEdit,
      outsideSave,
      fileBranch,
      accept,
      name: `${entry.siteId}:entry:${entry.id}`,
    };
  }

  /** The tab types `text` at `pos` and takes the room's answer. */
  async function type(tab: Tab, pos: number, text: string) {
    tab.client.apply(typing(pos, text));
    send(tab);
    const batchId = tab.client.inflight;
    await tab.s.next((f) => accepted(f) && f.batchId === batchId);
    deliver(tab);
  }

  it("commits two people's batches, a stale one rebased once, and checkpoints them as live", async () => {
    const { entry, join, stored } = await seeded();
    const ada = await join(ADA);
    const bob = await join(BOB);
    expect(bob.version).toBe(ada.version);
    ada.client.apply(typing(1, "A"));
    bob.client.apply(typing(10, "B"));
    send(ada);
    // Two sockets do not order their frames: Bob sends once Ada's batch is in.
    await ada.s.next(accepted);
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

  it("applies an agent's edit_body beside a person typing in another paragraph (D4)", async () => {
    const { entry, join, stored, readBody, agentEdit } = await seeded();
    const ada = await join(ADA);
    await type(ada, 1, "A");
    // The agent reads the body as the room holds it, Ada's typing included.
    const read = await readBody();
    expect(read?.markdown).toBe("AOne.\n\nTwo.\n");
    const two = read?.blocks[1];
    expect(two?.id).toBe(entry.body.blocks?.[1]?.id);
    // Answered once its op is in the room's storage; Ada hears it as the agent's steps.
    expect(
      await agentEdit([{ op: "replace", block: two?.id, ifHash: two?.hash, markdown: "Dos." }]),
    ).toMatchObject({ status: "applied", pending: true, result: { changed: [two?.id] } });
    const theirs = await ada.s.next((f) => bodySteps(f) && by(f) === BOT.id);
    expect(theirs.clientId).toBe("mcp_agent");
    deliver(ada);
    await type(ada, 1, "!");
    expect(ada.client.doc.textContent).toBe("!AOne.Dos.");
    const saved = await stored((e) => e.body.value === "!AOne.\n\nDos.\n");
    expect(saved.entry.body.value).toBe("!AOne.\n\nDos.\n");
    if (saved.entry.body.format !== "markdown") throw new Error("markdown");
    expect(saved.entry.body.blocks?.map((b) => [b.via, b.by?.id])).toEqual([
      ["live", ADA.id],
      ["live", BOT.id],
    ]);
    expect(saved.audit.map((a) => a.actor_id)).toContain(BOT.id);
    ada.s.ws.close(1000);
  }, 60_000);

  it("checkpoints before an outside body save over unsaved typing (409), then takes it in as steps (D4)", async () => {
    const { entry, join, stored, outsideSave } = await seeded();
    const ada = await join(ADA);
    await type(ada, 1, "A");
    // Saved as Olive read it, past the room: the room checkpoints Ada's typing first.
    expect((await outsideSave(entry, "One.\n\nDeux.\n")).status).toBe(409);
    const now = await stored((e) => e.rev !== entry.rev);
    expect(now.entry.body.value).toBe("AOne.\n\nTwo.\n");
    // Read again and saved again: it comes into the room as steps by Olive, after `changed`.
    const seen = ada.s.frames.length;
    expect((await outsideSave(now.entry, "AOne.\n\nDeux.\n")).status).toBe(200);
    const theirs = await ada.s.next(
      (f) => ada.s.frames.indexOf(f) >= seen && bodySteps(f) && by(f) === OLIVE,
    );
    const changed = ada.s.frames.findIndex((f, i) => i >= seen && f.kind === "changed");
    expect(changed).toBeGreaterThanOrEqual(seen);
    expect(changed).toBeLessThan(ada.s.frames.indexOf(theirs));
    deliver(ada);
    expect(ada.client.doc.textContent).toBe("AOne.Deux.");
    await type(ada, 1, "^");
    const saved = await stored((e) => e.body.value === "^AOne.\n\nDeux.\n");
    expect(saved.entry.body.value).toBe("^AOne.\n\nDeux.\n");
    ada.s.ws.close(1000);
  }, 60_000);

  it("accepts a run's body branch while a person types in that body, losing nothing (E8)", async () => {
    const { entry, join, stored, fileBranch, accept } = await seeded();
    const ada = await join(ADA);
    await type(ada, 1, "A");
    const two = entry.body.blocks?.[1];
    const branch = await fileBranch(
      [
        { op: "replace", block: two?.id, ifHash: two?.hash, markdown: "Dos." },
        { op: "insert", after: two?.id, markdown: "Tres." },
      ],
      "run_wkbranch0001",
    );
    const seen = ada.s.frames.length;
    // The room stores Ada's "A" first; the accept reads the body again and writes on that.
    expect(await accept(branch.id, [0, 1])).toMatchObject({
      status: 200,
      proposal: { status: "accepted" },
    });
    const now = await stored((e) => e.body.value.includes("Dos."));
    expect(now.entry.body.value).toBe("AOne.\n\nDos.\n\nTres.\n");
    // Ada hears it as steps by the agent (the branch's author), after `changed`.
    const theirs = await ada.s.next(
      (f) => ada.s.frames.indexOf(f) >= seen && bodySteps(f) && by(f) === BOT.id,
    );
    expect(theirs.clientId).toBe("outside");
    const changed = ada.s.frames.findIndex((f, i) => i >= seen && f.kind === "changed");
    expect(changed).toBeGreaterThanOrEqual(seen);
    expect(changed).toBeLessThan(ada.s.frames.indexOf(theirs));
    deliver(ada);
    expect(ada.client.doc.textContent).toBe("AOne.Dos.Tres.");
    await type(ada, 2, "!");
    const saved = await stored((e) => e.body.value === "A!One.\n\nDos.\n\nTres.\n");
    expect(saved.entry.body.value).toBe("A!One.\n\nDos.\n\nTres.\n");
    ada.s.ws.close(1000);
  }, 60_000);

  it("an accept whose block the person is typing in is stale, and the typing stays (E8)", async () => {
    const { entry, join, stored, fileBranch, accept } = await seeded();
    const ada = await join(ADA);
    const two = entry.body.blocks?.[1];
    const branch = await fileBranch(
      [{ op: "replace", block: two?.id, ifHash: two?.hash, markdown: "Dos." }],
      "run_wkbranch0002",
    );
    await type(ada, 7, "!");
    expect(await accept(branch.id)).toMatchObject({ status: 409, error: "stale" });
    const now = await stored((e) => e.rev !== entry.rev);
    expect(now.entry.body.value).toBe("One.\n\n!Two.\n");
    expect(ada.client.doc.textContent).toBe("One.!Two.");
    ada.s.ws.close(1000);
  }, 60_000);
});
