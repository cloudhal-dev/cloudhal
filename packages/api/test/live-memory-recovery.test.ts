/**
 * RFC-0058 §4's recovery revision on Node (`MemoryLiveRooms`, phase D3b), on fake timers: the clock
 * moves only while the test waits for a frame. A tab's steps were taken while the site's manifest
 * was unconfirmed (a fresh theme block name is kept); once it is confirmed the store refuses the
 * checkpoints. The tab hears `save_refused` on every retry for an hour, then `recovery_saved {rev,
 * version}` once, and nothing more without new steps. Every frame is checked against `live-frame`.
 */
import type { ContentEntry, LiveActor } from "@cloudhal/core-contracts";
import { isValid } from "@cloudhal/core-contracts";
import { SiteGraphStore, type SiteGraphStoreOptions, seedStarterSite } from "@cloudhal/core-ts";
import { bodySchema, CommitClient, stepsFromJSON } from "@cloudhal/core-ts/body-doc";
import { JOIN_TTL_MS, PING_TEXT, RECOVERY_AFTER_MS } from "@cloudhal/core-ts/live";
import { CATALOG_SUPPORTED, CATALOG_UNCONFIRMED } from "@cloudhal/core-ts/surfaces";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LivePeer } from "../src/live/memory-conns.ts";
import { MemoryLiveRooms } from "../src/live/memory-rooms.ts";

const ADA: LiveActor = {
  kind: "human",
  id: "user_noderecov01",
  name: "Ada",
  color: "#2f6fdb",
  client: "studio",
};
const schema = bodySchema();

type Frame = Record<string, unknown> & { kind: string; code?: string; version?: number };

const insert = (pos: number, content: unknown[]) =>
  stepsFromJSON([{ stepType: "replace", from: pos, to: pos, slice: { content } }]);

/** How `until` moves: `step` ms of fake time a turn, `each` before it, `settle` after it. */
interface Turn {
  step: number;
  /** The tab's heartbeat. */
  each?: () => void;
  /** Resolves once the room's work that the turn started (a checkpoint, a retry) is done. */
  settle: () => Promise<unknown>;
}

/**
 * Waits for a frame: the fake clock moves `turn.step` ms a turn, then stands still until the room
 * has done what the turn started (SQLite, WebCrypto), however many I/O turns that takes on the
 * runner. Gives up after `ms` of fake time.
 */
async function until<T>(read: () => T | undefined, ms: number, turn: Turn): Promise<T> {
  for (let waited = 0; waited <= ms; waited += turn.step) {
    const found = read();
    if (found !== undefined) return found;
    turn.each?.();
    await vi.advanceTimersByTimeAsync(turn.step);
    await turn.settle();
  }
  throw new Error("not in time");
}

let rooms: MemoryLiveRooms | undefined;
beforeEach(() => {
  vi.useFakeTimers({
    now: Date.parse("2026-12-09T15:00:00Z"),
    toFake: ["setTimeout", "clearTimeout", "Date"],
  });
});
afterEach(() => {
  rooms?.close();
  vi.useRealTimers();
});

describe("the recovery revision in a Node room (D3b)", () => {
  it("saves the body an hour after the store began refusing it, once", async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    let unconfirmed = true;
    const options: SiteGraphStoreOptions = {
      sql,
      blobs: new MemoryBlobStore(),
      catalog: {
        catalog: (siteId, ask) =>
          unconfirmed
            ? Promise.resolve(CATALOG_UNCONFIRMED)
            : CATALOG_SUPPORTED.catalog(siteId, ask),
      },
    };
    const store = new SiteGraphStore(options);
    const site = await seedStarterSite(store, { name: "Node", slug: "node-recovery" });
    const dee = { kind: "human" as const, id: "user_noderecov09", name: "Dee" };
    const entry = await store.createContentEntry(
      {
        siteId: site.id,
        collection: "posts",
        slug: "node-recovery",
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
    const target = { room: { siteId: site.id, kind: "entry" as const, nodeId: entry.id } };
    const live = new MemoryLiveRooms({ store: options });
    rooms = live;
    // The room's work (joins, steps, checkpoints and their retries) runs in one queue, and an
    // agent's read of the live body (D4) waits in it for what runs there now. People's lane goes
    // first, so the second read also waits for a checkpoint queued behind a join.
    const node = { kind: "entry" as const, id: entry.id };
    const read = () => live.mcp.readBody?.(site.id, node);
    const settle = async () => {
      await read();
      await read();
    };
    const turn = { step: 10, settle };
    const hourly = { step: 5_000, each: () => keepAlive(), settle };
    const frames: Frame[] = [];
    const peer: LivePeer = {
      send(text) {
        const frame = JSON.parse(text) as Frame;
        expect(isValid("live-frame", frame), text).toBe(true);
        frames.push(frame);
        return true;
      },
      close() {},
    };
    // Ada's tab, as Studio keeps it: it pings, and joins again before its join runs out.
    let conn = "";
    let joinedAt = 0;
    const send = (frame: Record<string, unknown>) =>
      live.receive(target, conn, JSON.stringify({ schemaVersion: 1, ...frame }));
    const join = (hello: Record<string, unknown>) => {
      conn = crypto.randomUUID();
      joinedAt = Date.now();
      const j = { jti: crypto.randomUUID(), conn, until: joinedAt + JOIN_TTL_MS };
      live.attach(
        target,
        { actor: ADA, access: "edit", coordination: true, bodies: true, ...j },
        peer,
      );
      send({ kind: "hello", lastSeq: 0, ...hello });
    };
    const keepAlive = () => {
      if (Date.now() - joinedAt >= JOIN_TTL_MS / 2) {
        const old = conn;
        join({ bodyVersion: body.version + 2 });
        live.leave(target, old, true);
      } else live.receive(target, conn, PING_TEXT);
    };
    join({});
    const welcome = await until(() => frames.find((f) => f.kind === "welcome"), 5_000, turn);
    const body = welcome.body as { version: number; doc: unknown };
    const client = new CommitClient("tab-ada", schema.nodeFromJSON(body.doc), body.version);
    // "A", then a theme block name the unconfirmed manifest lets through.
    const end = client.doc.content.size + 1;
    client.apply([
      ...insert(1, [{ type: "text", text: "A" }]),
      ...insert(end, [{ type: "directiveLeaf", attrs: { name: "nope", props: {} } }]),
    ]);
    send({ kind: "steps", ...client.send() });
    const accepted = await until(() => frames.find((f) => f.kind === "accepted"), 5_000, turn);
    expect(accepted.refused ?? 0).toBe(0);
    unconfirmed = false;
    const notices = () => frames.filter((f) => f.kind === "notice").map((f) => f.code);
    // The manifest came: the checkpoint after 2 s of quiet is refused.
    await until(() => (notices().length > 0 ? true : undefined), 10_000, turn);
    const refusedAt = Date.now();
    // Everyone's `save_refused {version}`, and Ada's for her ops.
    expect(new Set(notices())).toEqual(new Set(["save_refused"]));
    // Every retry within the hour is refused; the first after it is the recovery revision.
    const recovered = await until(
      () => frames.find((f) => f.code === "recovery_saved"),
      // Only "not before the hour" is the rule.
      2 * RECOVERY_AFTER_MS,
      hourly,
    );
    expect(Date.now() - refusedAt).toBeGreaterThanOrEqual(RECOVERY_AFTER_MS);
    expect(
      notices()
        .slice(0, -1)
        .every((c) => c === "save_refused"),
    ).toBe(true);
    // The room retried within the hour (how many depends on how fast the runner's I/O turns come).
    expect(notices().length).toBeGreaterThan(2);
    const stored = (await store.getContentEntry(entry.id)) as ContentEntry;
    expect(recovered).toMatchObject({ rev: stored.rev, version: body.version + 2 });
    expect(stored.rev).toBe(entry.rev + 1);
    expect(stored.body.value).toBe("AOne.\n\nTwo.\n\n::nope\n");
    const rows = await sql.all<{ tool: string; actor_id: string }>(
      "SELECT tool, actor_id FROM audit WHERE node_id = ? ORDER BY id",
      [entry.id],
    );
    expect(rows).toEqual([
      { tool: "body_steps", actor_id: ADA.id },
      { tool: "live_recovery", actor_id: "sys_liveroom" },
    ]);
    // Hours later, without new steps: no other recovery, no other write.
    const seen = frames.length;
    await until(() => undefined, 3 * RECOVERY_AFTER_MS, hourly).catch(() => undefined);
    expect(frames.slice(seen).filter((f) => f.kind === "notice")).toEqual([]);
    expect(((await store.getContentEntry(entry.id)) as ContentEntry).rev).toBe(stored.rev);
  });
});
