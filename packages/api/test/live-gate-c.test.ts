/**
 * RFC-0058 phase C's gate on Node rooms (#614), as `cloudhal studio` serves them: two people's tabs
 * on a page's `MemoryLiveRooms` room send `patch` and `fieldSet` frames while an agent calls
 * `patch_draft` through `/mcp` (the API's MCP mount, over the same rooms), for a few seconds per
 * seed. The scenario and its checks are `packages/core-ts/bench/live/phase-c`: no refusal of the
 * 409 kind, every accepted op landed once (applied or filed as a page proposal), every copy equal to
 * the stored page, and `field_moved` only where two writers hit one field within 5 s.
 *
 * Seeds: `LIVE_GATE_C_SEEDS` (how many; default 2) from `LIVE_GATE_C_FROM` (default 1), each
 * `LIVE_GATE_C_SECONDS` long (default 4). `.github/workflows/live-spike.yml` runs more of them.
 */
import { AuditLog, type Principal } from "@cloudhal/agent-runtime";
import type { Page } from "@cloudhal/core-contracts";
import {
  LiveSettingsStore,
  SiteGraphStore,
  type SiteGraphStoreOptions,
  seedStarterSite,
} from "@cloudhal/core-ts";
import { JOIN_TTL_MS } from "@cloudhal/core-ts/live";
import { CATALOG_SUPPORTED } from "@cloudhal/core-ts/surfaces";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterEach, describe, expect, it } from "vitest";
import { gatePageInput } from "../../core-ts/bench/live/phase-c/page.ts";
import { phaseCGate } from "../../core-ts/bench/live/phase-c/scenario.ts";
import {
  type CallResult,
  type GateTarget,
  toolErrorCode,
} from "../../core-ts/bench/live/phase-c/target.ts";
import { createApi } from "../src/app.ts";
import type { LiveJoin } from "../src/live/hub.ts";
import { MemoryLiveRooms } from "../src/live/memory-rooms.ts";

const OWNER = "user_gatecowner1";
const AGENT: Principal = {
  actor: { kind: "agent", id: "agent_gatec00001", name: "Writer" },
  scopes: ["*"],
  mode: "auto",
  person: { id: OWNER, userId: OWNER, role: "owner", name: "Olive" },
};

const SEEDS = Number(process.env.LIVE_GATE_C_SEEDS ?? 2);
const FROM = Number(process.env.LIVE_GATE_C_FROM ?? 1);
const SECONDS = Number(process.env.LIVE_GATE_C_SECONDS ?? 4);

const closers: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

async function nodeTarget(): Promise<GateTarget & { sql: BetterSqlite3Driver }> {
  const sql = await BetterSqlite3Driver.open(":memory:");
  await migrate(sql, migrations);
  const options: SiteGraphStoreOptions = {
    sql,
    blobs: new MemoryBlobStore(),
    catalog: CATALOG_SUPPORTED,
  };
  const store = new SiteGraphStore(options);
  const site = await seedStarterSite(store, { name: "Gate", slug: "gate-c" });
  await new LiveSettingsStore(sql).save(site.id, "coordination", 0, OWNER);
  const dee = { kind: "human" as const, id: "user_gatecdee001", name: "Dee" };
  const { page } = await store.createPage(site, gatePageInput(site.id) as never, {
    writer: { actor: dee, via: "studio" },
  });
  const rooms = new MemoryLiveRooms({ store: options });
  closers.push(() => rooms.close());
  const app = createApi({
    store,
    live: rooms.mcp,
    resolvePrincipal: async (c) => (c.req.header("x-test-key") === "agent" ? AGENT : undefined),
    mcp: { stateKey: "gate-c-node-test-key-at-least-32-bytes", audit: new AuditLog(sql) },
  });
  const client = new Client({ name: "Claude", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://studio.test/mcp"), {
      requestInit: { headers: { "x-test-key": "agent" } },
      fetch: async (url, init) => app.request(String(url), init),
    }),
  );
  closers.push(() => client.close());
  const target = { room: { siteId: site.id, kind: "page" as const, nodeId: page.id } };
  return {
    sql,
    page,
    agentId: AGENT.actor.id,
    async join(actor, onFrame) {
      const join: LiveJoin = {
        actor,
        access: "edit",
        jti: crypto.randomUUID(),
        conn: crypto.randomUUID(),
        until: Date.now() + JOIN_TTL_MS,
        coordination: true,
      };
      rooms.attach(target, join, {
        send(text) {
          onFrame(JSON.parse(text));
          return true;
        },
        close() {},
      });
      const send = (frame: Record<string, unknown>) =>
        rooms.receive(target, join.conn, JSON.stringify({ schemaVersion: 1, ...frame }));
      send({ kind: "hello" });
      return { send, close: () => rooms.leave(target, join.conn, true) };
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
      const now = (await store.getPage(page.id)) as Page;
      const audit = await sql.all<{ seq: number; actor_id: string; tool: string }>(
        "SELECT seq, actor_id, tool FROM audit WHERE node_id = ? AND seq IS NOT NULL ORDER BY seq",
        [page.id],
      );
      const proposals = (
        await store.pageProposals.list(page.siteId, { nodeId: page.id, status: "all" })
      ).map((p) => ({ id: p.id, actorId: p.actor.id, patches: p.patches.length }));
      return { page: now, audit, proposals };
    },
  };
}

describe("phase C gate on Node rooms (RFC-0058 #614)", () => {
  for (let seed = FROM; seed < FROM + SEEDS; seed++)
    it(`two people and an agent on one page, seed ${seed}: no 409, once each, converged`, async () => {
      const t = await nodeTarget();
      const report = await phaseCGate(t, { seed, seconds: SECONDS });
      console.log(JSON.stringify(report));
      expect(report.failures).toEqual([]);
      expect(report.conflicts).toBe(0);
      expect(report.converged).toBe("2/2");
      // The run exercised what it judges.
      expect(report.patches.applied).toBeGreaterThan(5);
      expect(report.sets.applied).toBeGreaterThan(2);
      expect(report.agent.applied + report.agent.proposed).toBeGreaterThan(3);
    }, 60_000);
});
