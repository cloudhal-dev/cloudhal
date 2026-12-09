/**
 * RFC-0058 D4 on Node (`MemoryLiveRooms` with the store's options and its observer, as
 * `cloudhal studio` wires them): what reaches a body people edit live besides their own batches.
 *
 * - An agent's `edit_body` (`mcp.write`) on another paragraph than the one a person types in is
 *   checked against the room's hashes, applied as steps the person hears by the agent, and saved
 *   with the person's typing by the next checkpoint: nothing is lost, and the audit has both.
 * - A REST save of the entry (an API key's `PUT`) while the person's typing is unsaved makes the
 *   room checkpoint first, so the save gets a 409; saved again on the new `rev`, it comes into the
 *   room as steps by its writer after `changed`, and the person's next typing keeps it.
 *
 * Fake timers: the clock moves only when a test waits for a frame or an answer.
 */
import { type Principal, roleScopes } from "@cloudhal/agent-runtime";
import type { ContentEntry, LiveActor } from "@cloudhal/core-contracts";
import {
  LiveObserverSlot,
  SiteGraphStore,
  type SiteGraphStoreOptions,
  seedStarterSite,
} from "@cloudhal/core-ts";
import { bodySchema, CommitClient, stepsFromJSON } from "@cloudhal/core-ts/body-doc";
import { JOIN_TTL_MS, type RoomWriteAnswer, type RoomWriteRequest } from "@cloudhal/core-ts/live";
import { CATALOG_SUPPORTED } from "@cloudhal/core-ts/surfaces";
import { liveObserver } from "@cloudhal/mcp-server/tools";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApi } from "../src/app.ts";
import type { LiveJoin } from "../src/live/hub.ts";
import type { LivePeer } from "../src/live/memory-conns.ts";
import { MemoryLiveRooms } from "../src/live/memory-rooms.ts";

const ADA: LiveActor = {
  kind: "human",
  id: "user_nodeagent01",
  name: "Ada",
  color: "#2f6fdb",
  client: "studio",
};
const BOT: LiveActor = { kind: "agent", id: "agent_nodebody01", name: "Bot", color: "#336699" };
const OLIVE = "user_nodeagent03";
const PEOPLE: Record<string, Principal> = {
  "olive-key": {
    actor: { kind: "human", id: OLIVE, name: "Olive" },
    scopes: roleScopes("owner"),
    keyId: "key_nodeagent001",
  },
};
const schema = bodySchema();

type Frame = Record<string, unknown> & {
  kind: string;
  seq?: number;
  version?: number;
  steps?: unknown[];
  clientId?: string;
  batchId?: string;
  actor?: { id: string };
  body?: { version: number; doc?: unknown };
};

const typing = (pos: number, text: string) =>
  stepsFromJSON([
    { stepType: "replace", from: pos, to: pos, slice: { content: [{ type: "text", text }] } },
  ]);

/** Waits for `read`: the fake clock moves 10 ms a turn, and I/O (WebCrypto, SQLite) gets its turn. */
async function until<T>(
  read: () => T | undefined | Promise<T | undefined>,
  ms = 40_000,
): Promise<T> {
  for (let waited = 0; waited < ms; waited += 10) {
    const found = await read();
    if (found !== undefined) return found;
    await vi.advanceTimersByTimeAsync(10);
    await new Promise((r) => setImmediate(r));
  }
  throw new Error("not in time");
}

/** Waits for a promise without letting it race the fake clock. */
async function settled<T>(p: T | Promise<T>): Promise<T> {
  let out: { v: T } | undefined;
  void Promise.resolve(p).then((v) => {
    out = { v };
  });
  return (await until(() => out)).v;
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

async function setup() {
  const sql = await BetterSqlite3Driver.open(":memory:");
  await migrate(sql, migrations);
  const slot = new LiveObserverSlot();
  const options: SiteGraphStoreOptions = {
    sql,
    blobs: new MemoryBlobStore(),
    catalog: CATALOG_SUPPORTED,
    live: slot,
  };
  const store = new SiteGraphStore(options);
  const site = await seedStarterSite(store, { name: "Node", slug: "node-body-agents" });
  // `bodies` is not selectable before D7: stored as a later release would store it.
  await sql.run(
    "INSERT INTO live_settings (site_id, live, max_agents, rev, updated_at, updated_by) VALUES (?, 'bodies', 50, 1, ?, ?)",
    [site.id, new Date().toISOString(), OLIVE],
  );
  const dee = { kind: "human" as const, id: "user_nodeagent09", name: "Dee" };
  const entry = await store.createContentEntry(
    {
      siteId: site.id,
      collection: "posts",
      slug: "node-body-agents",
      locale: "en",
      status: "draft",
      title: "Bodies",
      body: { format: "markdown", value: "One.\n\nTwo.\n" },
      fields: {},
      tags: [],
      author: dee,
    },
    { writer: { actor: dee, via: "studio" } },
  );
  const live = new MemoryLiveRooms({ store: options });
  rooms = live;
  slot.attach(liveObserver(live.mcp, sql));
  const target = { room: { siteId: site.id, kind: "entry" as const, nodeId: entry.id } };
  const frames: Frame[] = [];
  const peer: LivePeer = {
    send(text) {
      frames.push(JSON.parse(text) as Frame);
      return true;
    },
    close() {},
  };
  const join: LiveJoin = {
    actor: ADA,
    access: "edit",
    jti: crypto.randomUUID(),
    conn: crypto.randomUUID(),
    until: Date.now() + JOIN_TTL_MS,
    coordination: true,
    bodies: true,
  };
  live.attach(target, join, peer);
  const send = (frame: Record<string, unknown>) =>
    live.receive(target, join.conn, JSON.stringify({ schemaVersion: 1, ...frame }));
  send({ kind: "hello", lastSeq: 0 });
  const welcome = await until(() => frames.find((f) => f.kind === "welcome"));
  if (!welcome.body?.doc) throw new Error("no body in the welcome");
  const client = new CommitClient(
    "tab-ada",
    schema.nodeFromJSON(welcome.body.doc),
    welcome.body.version,
  );
  let read = 0;
  /** Ada's tab takes every body frame since the last time. */
  const deliver = () => {
    for (const f of frames.slice(read)) {
      if (f.kind === "accepted") {
        const { kind: _k, seq: _s, schemaVersion: _v, ...answer } = f;
        client.answer({ kind: "accepted", refused: 0, ...answer } as never);
      } else if (f.kind === "bodySteps")
        client.receive({
          version: f.version as number,
          steps: f.steps as unknown[],
          clientId: f.clientId ?? "room",
          batchId: f.batchId ?? `seq:${f.seq}`,
        });
    }
    read = frames.length;
  };
  /** Ada types `text` at `pos` and waits for the room's `accepted`. */
  const type = async (pos: number, text: string) => {
    client.apply(typing(pos, text));
    const batch = client.send();
    if (!batch) throw new Error("nothing to send");
    send({ kind: "steps", ...batch });
    await until(() => frames.find((f) => f.kind === "accepted" && f.batchId === batch.batchId));
    deliver();
  };
  const stored = async () => (await store.getContentEntry(entry.id)) as ContentEntry;
  const app = createApi({
    store,
    live: live.mcp,
    resolvePrincipal: async (c) => PEOPLE[c.req.header("x-test-user") ?? ""],
  });
  const put = (next: ContentEntry) =>
    app.request(`http://studio.test/api/sites/${site.id}/entries/${entry.id}`, {
      method: "PUT",
      headers: { "x-test-user": "olive-key", "content-type": "application/json" },
      body: JSON.stringify(next),
    });
  return { sql, live, site, entry, frames, client, deliver, type, stored, put };
}

describe("agents and outside writes on a live body, on Node (D4)", () => {
  it("applies an agent's edit_body beside a person typing in another paragraph, losing nothing", async () => {
    const { sql, live, site, entry, frames, client, deliver, type, stored } = await setup();
    await type(1, "A");
    const blocks = entry.body.blocks ?? [];
    const node = { kind: "entry" as const, id: entry.id };
    const request: RoomWriteRequest = {
      requestId: "rw_nodebodyagent_0001",
      actor: BOT,
      writer: { actor: { kind: "agent", id: BOT.id, name: "Bot" }, scopes: ["*"] },
      client: "mcp test",
      tool: "edit_body",
      args: {
        siteId: site.id,
        entryId: entry.id,
        rev: entry.rev,
        ops: [{ op: "replace", block: blocks[1]?.id, ifHash: blocks[1]?.hash, markdown: "Dos." }],
      },
      formsWrite: false,
      at: { siteId: site.id, node },
      touch: { call: { tool: "edit_body", ops: 1 } },
    };
    const write = live.mcp.write;
    if (!write) throw new Error("no writes");
    const answer: RoomWriteAnswer = await settled(write(site.id, node, request));
    expect(answer).toMatchObject({ status: "applied", seq: 2 });
    // Ada hears the agent's edit as steps by the agent, and types on.
    const theirs = await until(() =>
      frames.find((f) => f.kind === "bodySteps" && f.actor?.id === BOT.id),
    );
    expect(theirs.clientId).toBe("mcp_agent");
    deliver();
    expect(client.doc.textContent).toBe("AOne.Dos.");
    // The agent reads the body as the room holds it.
    expect(
      await settled(live.mcp.readBody?.(site.id, node) ?? Promise.resolve(undefined)),
    ).toMatchObject({
      markdown: "AOne.\n\nDos.\n",
    });
    await type(2, "!");
    const saved = await until(async () => {
      const e = await stored();
      return e.body.value === "A!One.\n\nDos.\n" ? e : undefined;
    });
    if (saved.body.format !== "markdown") throw new Error("markdown");
    expect(saved.body.blocks?.map((b) => [b.id, b.by?.id, b.via])).toEqual([
      [blocks[0]?.id, ADA.id, "live"],
      [blocks[1]?.id, BOT.id, "live"],
    ]);
    const rows = await sql.all<{ actor_id: string; channel: string; tool: string }>(
      "SELECT actor_id, channel, tool FROM audit WHERE node_id = ? AND seq IS NOT NULL ORDER BY seq",
      [entry.id],
    );
    expect(rows.map((r) => [r.actor_id, r.channel, r.tool])).toContainEqual([
      BOT.id,
      "mcp",
      "edit_body",
    ]);
    expect(rows.filter((r) => r.actor_id === ADA.id).length).toBeGreaterThan(0);
  });

  it("checkpoints before a REST save over unsaved typing (409), then takes the save in as steps", async () => {
    const { entry, frames, client, deliver, type, stored, put } = await setup();
    await type(1, "A");
    // Olive's API key saves the entry as she read it: the room's unsaved typing would be lost.
    const first = await settled(
      put({ ...entry, body: { format: "markdown", value: "One.\n\nDeux.\n" } }),
    );
    expect(first.status).toBe(409);
    const now = await stored();
    expect(now.body.value).toBe("AOne.\n\nTwo.\n");
    // Read again, saved again: it comes into the room as steps by Olive, after `changed`.
    const seen = frames.length;
    const again = await settled(
      put({ ...now, body: { format: "markdown", value: "AOne.\n\nDeux.\n" } }),
    );
    expect(again.status).toBe(200);
    const theirs = await until(() =>
      frames.slice(seen).find((f) => f.kind === "bodySteps" && f.actor?.id === OLIVE),
    );
    const changed = frames.slice(seen).findIndex((f) => f.kind === "changed");
    expect(changed).toBeGreaterThanOrEqual(0);
    expect(changed).toBeLessThan(frames.slice(seen).indexOf(theirs));
    deliver();
    expect(client.doc.textContent).toBe("AOne.Deux.");
    // Ada types on; the next checkpoint keeps both.
    await type(1, "^");
    await until(async () =>
      (await stored()).body.value === "^AOne.\n\nDeux.\n" ? true : undefined,
    );
  });
});
