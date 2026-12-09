/**
 * RFC-0058 §4's recovery revision in a room's log (phase D3b), as a Durable Object runs it (`log`
 * durability, an op log in memory) on an injected clock. The room took two people's steps while
 * the site's manifest was unconfirmed (a fresh theme block name is kept), then the manifest came
 * and the store refuses the checkpoints (`unknown_component`). An hour after the first refusal
 * the room writes a recovery revision, tells everyone `recovery_saved {rev, version}`, audits it
 * as a recovery naming both people, and checkpoints as before; it never writes another without
 * new steps, keeps its hour across a rebuild from storage, and does not repeat a recovery the
 * store refused too until new steps come. Every frame is checked against `live-frame`.
 */
import type { ContentEntry, LiveActor, LiveStepsFrame } from "@cloudhal/core-contracts";
import { isValid } from "@cloudhal/core-contracts";
import {
  InvariantError,
  SiteGraphStore,
  type SiteGraphStoreOptions,
  seedStarterSite,
} from "@cloudhal/core-ts";
import { bodySchema, CommitClient, stepsFromJSON } from "@cloudhal/core-ts/body-doc";
import {
  CHECKPOINT_RETRY_MS,
  Coordination,
  PresenceRoom,
  RECOVERY_AFTER_MS,
} from "@cloudhal/core-ts/live";
import { CATALOG_BASELINE, CATALOG_UNCONFIRMED } from "@cloudhal/core-ts/surfaces";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  bodyFrames,
  bodyHello,
  type OpLogStorage,
  RoomWrites,
  readyBody,
  stepsInRoom,
} from "../src/live-room.ts";
import { memoryLog } from "./live-room-fixture.ts";

const person = (id: string, name: string): LiveActor => ({
  kind: "human",
  id,
  name,
  color: "#2f6fdb",
  client: "studio",
});
const ADA = person("user_recovery001", "Ada");
const BEA = person("user_recovery002", "Bea");
const schema = bodySchema();

const insert = (pos: number, content: unknown[]) =>
  stepsFromJSON([{ stepType: "replace", from: pos, to: pos, slice: { content } }]);
const typing = (pos: number, text: string) => insert(pos, [{ type: "text", text }]);
const nope = (pos: number) =>
  insert(pos, [{ type: "directiveLeaf", attrs: { name: "nope", props: {} } }]);

describe("the recovery revision in a room (D3b)", () => {
  let sql: BetterSqlite3Driver;
  let options: SiteGraphStoreOptions;
  let store: SiteGraphStore;
  let entry: ContentEntry;
  let skew = 0;
  /** The site's manifest: unconfirmed while the room loads, confirmed once the steps are in. */
  let unconfirmed = true;
  const now = () => 1_800_000_000_000 + skew;

  beforeEach(async () => {
    sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    options = {
      sql,
      blobs: new MemoryBlobStore(),
      catalog: { catalog: async () => (unconfirmed ? CATALOG_UNCONFIRMED : CATALOG_BASELINE) },
    };
    store = new SiteGraphStore(options);
    const siteId = (await seedStarterSite(store, { name: "Recovery", slug: "recovery" })).id;
    const dee = { kind: "human" as const, id: "user_recovery009", name: "Dee" };
    entry = await store.createContentEntry(
      {
        siteId,
        collection: "posts",
        slug: "recovery",
        locale: "en",
        status: "draft",
        title: "Recovery",
        body: { format: "markdown", value: "One.\n\nTwo.\n" },
        fields: {},
        tags: [],
        author: dee,
      },
      { writer: { actor: dee, via: "studio" } },
    );
    skew = 0;
    unconfirmed = true;
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** A Durable Object's room over `storage`; `frames()` checks each frame against the contract. */
  function room(storage: OpLogStorage) {
    const node = { kind: "entry" as const, id: entry.id };
    const writes = new RoomWrites({
      siteId: entry.siteId,
      node,
      store: options,
      storage,
      durability: "log",
      now,
      wake: () => {},
    });
    const presence = new PresenceRoom({ siteId: entry.siteId, node, now });
    const coord = new Coordination({
      siteId: entry.siteId,
      node,
      now,
      nextSeq: () => presence.nextSeq(),
    });
    const side = { room: presence, coord, writes, at: { siteId: entry.siteId, node } };
    const sender = (actor: LiveActor, connId: string) => ({
      actor,
      connId,
      access: "edit" as const,
      coordination: true,
      bodies: true,
      formsWrite: false,
    });
    const frames = () => {
      const out = bodyFrames(writes, () => presence.nextSeq()).map((f) => f.frame);
      for (const f of out) expect(isValid("live-frame", f), JSON.stringify(f)).toBe(true);
      return out;
    };
    /** A tab opened from the room's `welcome`, sending its edits as `steps`. */
    const tab = async (actor: LiveActor, connId: string) => {
      await readyBody(writes, sender(actor, connId));
      const body = bodyHello(writes, { schemaVersion: 1, kind: "hello", lastSeq: 0 }, () => 1).body;
      if (!body?.doc) throw new Error("no body in the welcome");
      const client = new CommitClient(connId, schema.nodeFromJSON(body.doc), body.version);
      return {
        client,
        send: async (steps: ReturnType<typeof typing>) => {
          client.apply(steps);
          const batch = client.send();
          if (!batch) throw new Error("nothing to send");
          const frame = { schemaVersion: 1, kind: "steps", ...batch } as LiveStepsFrame;
          expect(await stepsInRoom(side, sender(actor, connId), frame)).toBeUndefined();
        },
      };
    };
    /** Moves the clock on and runs the room's tick. */
    const advance = async (ms: number) => {
      skew += ms;
      await writes.tick();
    };
    return { writes, frames, tab, advance };
  }

  const stored = async () => (await store.getContentEntry(entry.id)) as ContentEntry;
  const codes = (frames: ReturnType<ReturnType<typeof room>["frames"]>) =>
    frames.filter((f) => f.kind === "notice").map((f) => (f as { code: string }).code);

  /** Ada's and Bea's steps (Ada's with the block name), then the manifest arrives. */
  async function refusedRoom(storage: OpLogStorage) {
    const r = room(storage);
    const ada = await r.tab(ADA, "a");
    const bea = await r.tab(BEA, "b");
    // After Ada's "A", the name at the end; Bea's "B" opens the second paragraph.
    await ada.send([...typing(1, "A"), ...nope(ada.client.doc.content.size + 1)]);
    await bea.send(typing(7, "B"));
    const accepted = r.frames().filter((f) => f.kind === "accepted");
    expect(accepted.map((f) => (f as { refused?: number }).refused ?? 0)).toEqual([0, 0]);
    unconfirmed = false;
    await r.advance(2_500);
    expect(codes(r.frames())).toEqual(["save_refused"]);
    expect(r.writes.body.refusedSince).toBe(now());
    expect((await stored()).rev).toBe(entry.rev);
    return r;
  }

  it("writes the recovery revision an hour after the first refusal, then checkpoints as before", async () => {
    const log = memoryLog();
    const r = await refusedRoom(log.storage);
    const since = r.writes.body.refusedSince as number;
    expect(log.kept.meta?.recovery).toEqual({ since });
    const version = r.writes.body.version as number;
    // Retries within the hour are ordinary checkpoints, refused again.
    for (let t = CHECKPOINT_RETRY_MS; t < RECOVERY_AFTER_MS; t += CHECKPOINT_RETRY_MS) {
      await r.advance(CHECKPOINT_RETRY_MS);
      expect(codes(r.frames())).toEqual(["save_refused"]);
    }
    expect((await stored()).rev).toBe(entry.rev);
    // The first try an hour or more after it is the recovery revision.
    await r.advance(CHECKPOINT_RETRY_MS);
    const notices = r.frames().filter((f) => f.kind === "notice");
    const saved = await stored();
    expect(notices).toEqual([
      {
        schemaVersion: 1,
        kind: "notice",
        seq: expect.any(Number),
        code: "recovery_saved",
        rev: saved.rev,
        version,
      },
    ]);
    expect(saved.rev).toBe(entry.rev + 1);
    expect(saved.body.value).toBe("AOne.\n\nBTwo.\n\n::nope\n");
    if (saved.body.format !== "markdown") throw new Error("markdown");
    expect(saved.body.blocks?.map((b) => [b.via, b.by?.id])).toEqual([
      ["live", ADA.id],
      ["live", BEA.id],
      ["live", ADA.id],
    ]);
    expect(r.writes.body.refusedSince).toBeUndefined();
    expect(log.kept.meta?.recovery).toBeUndefined();
    const rows = await sql.all<{
      actor_id: string;
      tool: string;
      reason: string;
      input: string | null;
    }>("SELECT actor_id, tool, reason, input FROM audit WHERE node_id = ? ORDER BY id", [entry.id]);
    expect(rows.map((x) => [x.tool, x.actor_id, x.reason.split(":")[0]])).toEqual([
      ["body_steps", ADA.id, "live recovery"],
      ["body_steps", BEA.id, "live recovery"],
      ["live_recovery", "sys_liveroom", "live recovery"],
    ]);
    const summary = rows[2] as { reason: string; input: string };
    expect(summary.reason).toContain(`${ADA.id}, ${BEA.id}`);
    expect(JSON.parse(summary.input)).toMatchObject({
      since: new Date(since).toISOString(),
      version,
      actors: [
        { kind: "human", id: ADA.id, name: "Ada" },
        { kind: "human", id: BEA.id, name: "Bea" },
      ],
      refusal: expect.stringContaining("nope"),
    });
    // Hours without new steps: nothing more is written.
    for (let i = 0; i < 8; i++) await r.advance(RECOVERY_AFTER_MS / 4);
    expect(r.frames()).toEqual([]);
    expect((await stored()).rev).toBe(saved.rev);
    // New steps go by ordinary checkpoints again; the recovered name is no longer fresh.
    const cat = await r.tab(BEA, "c");
    await cat.send(typing(1, "C"));
    r.frames();
    await r.advance(2_500);
    expect(codes(r.frames())).toEqual(["saved"]);
    const after = await stored();
    expect(after.rev).toBe(saved.rev + 1);
    expect(after.body.value).toBe("CAOne.\n\nBTwo.\n\n::nope\n");
  });

  it("keeps the hour across a rebuild from its storage", async () => {
    const log = memoryLog();
    const first = await refusedRoom(log.storage);
    const since = first.writes.body.refusedSince as number;
    // Evicted: a new object over the same storage, its batches committed again on the kept doc.
    skew += RECOVERY_AFTER_MS - 60_000;
    const second = room(log.storage);
    await second.writes.tick();
    expect(second.writes.body.refusedSince).toBe(since);
    expect(codes(second.frames())).toEqual([]);
    await second.advance(60_000);
    expect(codes(second.frames())).toEqual(["recovery_saved"]);
    expect((await stored()).body.value).toContain("::nope");
  });

  it("does not try a recovery the store refused again until new steps come", async () => {
    const r = await refusedRoom(memoryLog().storage);
    const recoveries: number[] = [];
    // The store refuses everything now, recovery revisions included (their grant is a symbol).
    vi.spyOn(SiteGraphStore.prototype, "updateContentEntry").mockImplementation(async (_e, o) => {
      if (o && Object.getOwnPropertySymbols(o).length > 0) recoveries.push(now());
      throw new InvariantError("unknown_component", "refused for the test");
    });
    const until = async (done: () => boolean, ms: number) => {
      for (let t = 0; t < ms && !done(); t += CHECKPOINT_RETRY_MS)
        await r.advance(CHECKPOINT_RETRY_MS);
    };
    await until(() => recoveries.length > 0, 2 * RECOVERY_AFTER_MS);
    expect(recoveries).toHaveLength(1);
    const tried = recoveries[0] as number;
    // The hour starts again at the refused recovery; without new steps it is not tried again.
    expect(r.writes.body.refusedSince).toBe(tried);
    await until(() => false, 30 * 60_000);
    // New steps: the next recovery comes an hour after the refused one, not before.
    const cat = await r.tab(BEA, "c");
    await cat.send(typing(1, "C"));
    await until(() => recoveries.length > 1, RECOVERY_AFTER_MS);
    expect(recoveries).toHaveLength(2);
    expect((recoveries[1] as number) - tried).toBeGreaterThanOrEqual(RECOVERY_AFTER_MS);
    expect((recoveries[1] as number) - tried).toBeLessThan(
      RECOVERY_AFTER_MS + 2 * CHECKPOINT_RETRY_MS,
    );
    // And none after it, for hours.
    await until(() => false, 3 * RECOVERY_AFTER_MS);
    expect(recoveries).toHaveLength(2);
    expect(codes(r.frames()).every((c) => c === "save_refused")).toBe(true);
    expect((await stored()).rev).toBe(entry.rev);
  });
});
