/**
 * RFC-0058 phase D's gate on Node rooms (#680), as `cloudhal studio` serves them: an observer and
 * three people's tabs on an article's `MemoryLiveRooms` room at `bodies` type through the
 * editor's `CommitClient` while an agent reads the live body and calls `edit_body` through `/mcp`
 * (the API's MCP mount, over the same rooms). The scenario and §11a's gates 1–7 are
 * `packages/core-ts/bench/live/phase-d`.
 *
 * Fake timers: the clock moves only when the gate waits (`wait`), 10 ms a turn with I/O between,
 * so the room's 50 ms batches, 250 ms op-log flushes and 2 s quiet checkpoints run on it and a run
 * takes the same turns on any runner.
 *
 * Seeds: `LIVE_GATE_D_SEEDS` (how many; default 2) from `LIVE_GATE_D_FROM` (default 1).
 * `.github/workflows/live-spike.yml` runs more of them.
 */
import { AuditLog, type Principal } from "@cloudhal/agent-runtime";
import type { ContentEntry } from "@cloudhal/core-contracts";
import {
  LiveObserverSlot,
  SiteGraphStore,
  type SiteGraphStoreOptions,
  seedStarterSite,
} from "@cloudhal/core-ts";
import { JOIN_TTL_MS } from "@cloudhal/core-ts/live";
import { CATALOG_SUPPORTED } from "@cloudhal/core-ts/surfaces";
import { liveObserver } from "@cloudhal/mcp-server/tools";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { phaseDGate } from "../../core-ts/bench/live/phase-d/scenario.ts";
import {
  type BodyGateTarget,
  type CallResult,
  GATE_AUTHOR,
  toolErrorCode,
} from "../../core-ts/bench/live/phase-d/target.ts";
import { createApi } from "../src/app.ts";
import type { LiveJoin } from "../src/live/hub.ts";
import { MemoryLiveRooms } from "../src/live/memory-rooms.ts";

const OWNER = "user_gatedowner1";
const AGENT: Principal = {
  actor: { kind: "agent", id: "agent_gated00001", name: "Writer" },
  scopes: ["*"],
  mode: "auto",
  person: { id: OWNER, userId: OWNER, role: "owner", name: "Olive" },
};

const SEEDS = Number(process.env.LIVE_GATE_D_SEEDS ?? 2);
const FROM = Number(process.env.LIVE_GATE_D_FROM ?? 1);

const closers: (() => Promise<void> | void)[] = [];
beforeEach(() => {
  vi.useFakeTimers({
    now: Date.parse("2026-12-11T12:00:00Z"),
    toFake: ["setTimeout", "clearTimeout", "Date"],
  });
});
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
  vi.useRealTimers();
});

/** The fake clock moves `ms`, 10 ms a turn, with I/O (WebCrypto, the MCP transport) between. */
async function wait(ms: number): Promise<void> {
  for (let waited = 0; waited < ms; waited += 10) {
    await vi.advanceTimersByTimeAsync(10);
    await new Promise((r) => setImmediate(r));
  }
}

async function nodeTarget(): Promise<BodyGateTarget> {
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
  const rooms = new MemoryLiveRooms({ store: options });
  closers.push(() => rooms.close());
  slot.attach(liveObserver(rooms.mcp, sql));
  const app = createApi({
    store,
    live: rooms.mcp,
    resolvePrincipal: async (c) => (c.req.header("x-test-key") === "agent" ? AGENT : undefined),
    mcp: { stateKey: "gate-d-node-test-key-at-least-32-bytes", audit: new AuditLog(sql) },
  });
  const client = new Client({ name: "Claude", version: "1.0.0" });
  const connected = client.connect(
    new StreamableHTTPClientTransport(new URL("http://studio.test/mcp"), {
      requestInit: { headers: { "x-test-key": "agent" } },
      fetch: async (url, init) => app.request(String(url), init),
    }),
  );
  let done = false;
  void connected.finally(() => {
    done = true;
  });
  while (!done) await wait(10);
  await connected;
  closers.push(() => client.close());
  let entry: ContentEntry | undefined;
  const room = () => ({
    room: { siteId: entry?.siteId ?? "", kind: "entry" as const, nodeId: entry?.id ?? "" },
  });
  return {
    agentId: AGENT.actor.id,
    async seed(markdown) {
      const site = await seedStarterSite(store, { name: "Gate", slug: "gate-d" });
      // `bodies` is not selectable before D7: stored as a later release would store it.
      await sql.run(
        "INSERT INTO live_settings (site_id, live, max_agents, rev, updated_at, updated_by) VALUES (?, 'bodies', 50, 1, ?, ?)",
        [site.id, new Date().toISOString(), OWNER],
      );
      entry = await store.createContentEntry(
        {
          siteId: site.id,
          collection: "posts",
          slug: "gate-d",
          locale: "en",
          status: "draft",
          title: "Gate D",
          body: { format: "markdown", value: markdown },
          fields: {},
          tags: [],
          author: GATE_AUTHOR,
        },
        { writer: { actor: GATE_AUTHOR, via: "studio" } },
      );
      return entry;
    },
    async join(actor, onFrame) {
      const join: LiveJoin = {
        actor,
        access: "edit",
        jti: crypto.randomUUID(),
        conn: crypto.randomUUID(),
        until: Date.now() + JOIN_TTL_MS,
        coordination: true,
        bodies: true,
      };
      const target = room();
      let open = true;
      rooms.attach(target, join, {
        send(text) {
          if (open) onFrame(JSON.parse(text));
          return open;
        },
        close() {
          open = false;
        },
      });
      return {
        send: (frame) => {
          if (open)
            rooms.receive(target, join.conn, JSON.stringify({ schemaVersion: 1, ...frame }));
        },
        close: () => {
          if (!open) return;
          open = false;
          rooms.leave(target, join.conn, true);
        },
      };
    },
    async call(tool, args): Promise<CallResult> {
      const res = await client.callTool({ name: tool, arguments: args });
      const text = (res.content as { text?: string }[])[0]?.text ?? "";
      const data = (res.structuredContent ?? {}) as Record<string, unknown>;
      return res.isError
        ? { error: true, text, data, code: toolErrorCode(text) }
        : { error: false, text, data };
    },
    async stored() {
      const id = entry?.id ?? "";
      const now = (await store.getContentEntry(id)) as ContentEntry;
      const audit = await sql.all<{ seq: number; actor_id: string; tool: string }>(
        "SELECT seq, actor_id, tool FROM audit WHERE node_id = ? AND seq IS NOT NULL ORDER BY seq",
        [id],
      );
      const proposals = await sql.all<{ id: string; actor: string }>(
        "SELECT id, actor FROM body_proposals WHERE node_id = ?",
        [id],
      );
      return { entry: now, audit, proposals };
    },
    wait,
    now: () => Date.now(),
  };
}

describe("phase D gate on Node rooms (RFC-0058 #680)", () => {
  for (let seed = FROM; seed < FROM + SEEDS; seed++)
    it(`§11a gates 1–7 on a live body: three people, an observer and an agent, seed ${seed}`, async () => {
      const t = await nodeTarget();
      const report = await phaseDGate(t, { seed });
      console.log(JSON.stringify(report));
      expect(report.failures).toEqual([]);
      // The run exercised what it judges (counts the seed fixes, not the runner's speed).
      expect(report.batches).toBeGreaterThan(0);
      expect(report.checkpoints).toBeGreaterThan(0);
      expect(report.agent.calls).toBeGreaterThan(0);
    }, 120_000);
});
