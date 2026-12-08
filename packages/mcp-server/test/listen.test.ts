/**
 * RFC-0058 B5 (#588): `subscriptions/listen` on `/mcp` over a real SDK client ↔ handler pair
 * (HTTP, in process) with fake rooms: the 2026-07-28 shape behind negotiation, re-authorization
 * per listen, the room's frames as `notifications/resources/updated`, refusals, the graceful end,
 * the activity resource read, and 2025-era clients unchanged.
 */
import { AuditLog, type Principal } from "@cloudhal/agent-runtime";
import type { LiveFrame } from "@cloudhal/core-contracts";
import { LiveSettingsStore, SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type CloudhalMcpHttp, createCloudhalMcpHandler } from "../src/http.ts";
import { LIVE_META_KEY } from "../src/listen-http.ts";
import { activityUri, parseActivityUri } from "../src/listen-uri.ts";
import { LiveMemory, type LiveRooms, type LiveTouch, type RoomListenRequest } from "../src/live.ts";

const agent = { kind: "agent" as const, id: "agent_listener01", name: "Claude" };
const person = { id: "user_owner00001", userId: "u1", role: "owner" as const, name: "Ada" };
const agentPrincipal: Principal = { actor: agent, scopes: ["*"], mode: "edits", person };

interface Fake {
  rooms: LiveRooms;
  touches: LiveTouch[];
  listens: { siteId: string; request: RoomListenRequest }[];
  closed: string[];
  full: boolean;
}

function fakeRooms(): Fake {
  const fake: Fake = {
    touches: [],
    listens: [],
    closed: [],
    full: false,
    rooms: undefined as unknown as LiveRooms,
  };
  fake.rooms = {
    memory: new LiveMemory(() => Date.now()),
    touch: async (touch) => {
      fake.touches.push(touch);
      return true;
    },
    closeRun: async () => {},
    room: async () => ({ seq: 3, presence: [], runs: [] }),
    lobby: async () => ({ seq: 0, nodes: [], runs: [] }),
    listen: async (siteId, _node, request) => {
      if (fake.full) return { status: "full" };
      fake.listens.push({ siteId, request });
      return { status: "open", close: () => fake.closed.push(request.listenerId) };
    },
  };
  return fake;
}

const waitFor = async (check: () => boolean, ms = 2_000) => {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 5));
  }
};

describe("subscriptions/listen on /mcp", () => {
  let sql: BetterSqlite3Driver;
  let store: SiteGraphStore;
  let audit: AuditLog;
  let siteId: string;
  let pageId: string;
  let fake: Fake;
  let mcp: CloudhalMcpHttp;
  const clients: Client[] = [];

  beforeEach(async () => {
    sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
    audit = new AuditLog(sql);
    siteId = (await seedStarterSite(store, { name: "Live", slug: "live" })).id;
    pageId = ((await store.listPages(siteId))[0] as { id: string }).id;
    await new LiveSettingsStore(sql).save(siteId, "presence", 0, "user_owner00001");
    fake = fakeRooms();
    mcp = createCloudhalMcpHandler({
      store,
      audit,
      live: fake.rooms,
      stateKey: "listen-test-key-at-least-thirty-two-bytes-long",
    });
  });

  afterEach(async () => {
    for (const c of clients.splice(0)) await c.close().catch(() => undefined);
    await mcp.close();
    sql.close();
  });

  async function connect(opts: { principal?: Principal; modern?: boolean } = {}) {
    const principal = opts.principal ?? agentPrincipal;
    const client = new Client(
      { name: "Claude", version: "1.0.0" },
      opts.modern === false ? {} : { versionNegotiation: { mode: { pin: "2026-07-28" } } },
    );
    const transport = new StreamableHTTPClientTransport(new URL("http://studio.test/mcp"), {
      fetch: (url, init) => mcp.fetch(new Request(url, init), principal),
    });
    await client.connect(transport);
    clients.push(client);
    return client;
  }

  it("advertises resources.subscribe to 2026-07-28 clients only", async () => {
    const modern = await connect();
    expect(modern.getServerCapabilities()?.resources?.subscribe).toBe(true);
    const legacy = await connect({ modern: false });
    expect(legacy.getServerCapabilities()?.resources?.subscribe).toBeUndefined();
    // A 2025-era client still calls tools as before.
    const res = await legacy.callTool({ name: "get_site", arguments: { siteId } });
    expect(res.isError).not.toBe(true);
  });

  it("relays a room's scoped frames as resource updates and ends gracefully", async () => {
    const client = await connect();
    const updates: { uri: string; frames: LiveFrame[] }[] = [];
    client.setNotificationHandler("notifications/resources/updated", (n) => {
      const meta = n.params._meta as Record<string, { frames: LiveFrame[] }> | undefined;
      updates.push({ uri: n.params.uri, frames: meta?.[LIVE_META_KEY]?.frames ?? [] });
    });
    const uri = `${activityUri(siteId, { kind: "page", id: pageId })}?pointer=%2Fsections%2F0`;
    const sub = await client.listen({ resourceSubscriptions: [uri] });
    expect(sub.honoredFilter.resourceSubscriptions).toEqual([uri]);
    expect(fake.listens).toHaveLength(1);
    const opened = fake.listens[0] as Fake["listens"][number];
    expect(opened.siteId).toBe(siteId);
    expect(opened.request.scopes).toEqual([
      { siteId, node: { kind: "page", id: pageId }, pointer: "/sections/0" },
    ]);
    expect(opened.request.actor).toMatchObject({
      kind: "agent",
      id: agent.id,
      client: "mcp Claude",
    });
    // The listening agent is present on the node.
    expect(fake.touches[0]).toMatchObject({ call: { tool: "listen", activity: "viewing" } });

    const digest: LiveFrame = {
      schemaVersion: 1,
      kind: "digest",
      seq: 4,
      changedBlocks: ["blk_a1b2c3d4"],
      presenceCounts: { people: 1, agents: 2 },
    } as LiveFrame;
    opened.request.sink.frames([digest]);
    await waitFor(() => updates.length === 1);
    expect(updates[0]).toEqual({ uri, frames: [digest] });

    // The room ends the listener (or the 15-minute rejoin): the stream ends with the listen result.
    opened.request.sink.end("rejoin");
    expect(await sub.closed).toBe("graceful");
    expect(fake.closed).toEqual([opened.request.listenerId]);

    const rows = await audit.list({ siteId });
    expect(rows.find((r) => r.tool === "subscriptions/listen")).toMatchObject({
      decision: "allow",
      channel: "mcp",
      node: { kind: "page", id: pageId },
    });
  });

  it("closes the room listener when the client stops listening", async () => {
    const client = await connect();
    const sub = await client.listen({
      resourceSubscriptions: [activityUri(siteId, { kind: "page", id: pageId })],
    });
    await sub.close();
    await waitFor(() => fake.closed.length === 1);
  });

  it("re-authorizes every listen: people, other sites' nodes, live off, a full room", async () => {
    const uri = activityUri(siteId, { kind: "page", id: pageId });
    const refused = async (client: Client, target = uri) => {
      try {
        await client.listen({ resourceSubscriptions: [target] });
      } catch (error) {
        return error as { code: number; data?: { reason?: string; limit?: number } };
      }
      throw new Error("listen was not refused");
    };
    const human = await connect({
      principal: { actor: { kind: "human", id: person.id }, scopes: ["*"], person },
    });
    expect(await refused(human)).toMatchObject({ code: -32003, data: { reason: "agents_only" } });

    const other = await seedStarterSite(store, { name: "Other", slug: "other" });
    const otherPage = ((await store.listPages(other.id))[0] as { id: string }).id;
    const client = await connect();
    const foreign = activityUri(siteId, { kind: "page", id: otherPage });
    expect(await refused(client, foreign)).toMatchObject({ data: { reason: "not_found" } });

    const readOnly = await connect({
      principal: { actor: agent, scopes: ["site:read"], mode: "edits", person },
    });
    expect(await refused(readOnly)).toMatchObject({ code: -32003, data: { reason: "denied" } });

    expect(await refused(client, "cloudhal://sites/x/other")).toMatchObject({ code: -32602 });

    fake.full = true;
    expect(await refused(client)).toMatchObject({
      code: -32603,
      data: { reason: "listen_full", limit: 500 },
    });
    fake.full = false;

    await new LiveSettingsStore(sql).save(siteId, "off", 1, "user_owner00001");
    const fresh = createCloudhalMcpHandler({
      store,
      audit,
      live: { ...fake.rooms, memory: new LiveMemory(() => Date.now()) },
      stateKey: "listen-test-key-at-least-thirty-two-bytes-long",
    });
    const offClient = new Client(
      { name: "Claude", version: "1.0.0" },
      { versionNegotiation: { mode: { pin: "2026-07-28" } } },
    );
    await offClient.connect(
      new StreamableHTTPClientTransport(new URL("http://studio.test/mcp"), {
        fetch: (url, init) => fresh.fetch(new Request(url, init), agentPrincipal),
      }),
    );
    clients.push(offClient);
    expect(await refused(offClient)).toMatchObject({ data: { reason: "live_off" } });
    await fresh.close();
    expect(fake.listens).toHaveLength(0);
  });

  it("reads the activity resource like get_activity", async () => {
    const client = await connect();
    const uri = activityUri(siteId, { kind: "page", id: pageId });
    const read = await client.readResource({ uri: `${uri}?block=blk_a1b2c3d4` });
    const body = JSON.parse((read.contents[0] as { text: string }).text);
    expect(body).toMatchObject({ live: "presence", node: { kind: "page", id: pageId }, seq: 3 });
  });
});

describe("activity URIs", () => {
  it("parse scopes and refuse what is not one", () => {
    const ok = parseActivityUri(
      "cloudhal://sites/site_a1b2c3/activity/entry/entry_a1b2c3?block=blk_b1b2c3d4&field=title",
    );
    expect(ok).toEqual({
      ok: true,
      target: {
        uri: "cloudhal://sites/site_a1b2c3/activity/entry/entry_a1b2c3?block=blk_b1b2c3d4&field=title",
        siteId: "site_a1b2c3",
        node: { kind: "entry", id: "entry_a1b2c3" },
        scopes: [
          {
            siteId: "site_a1b2c3",
            node: { kind: "entry", id: "entry_a1b2c3" },
            block: "blk_b1b2c3d4",
          },
          { siteId: "site_a1b2c3", node: { kind: "entry", id: "entry_a1b2c3" }, field: "title" },
        ],
      },
    });
    for (const bad of [
      "https://x/sites/a/activity/page/b",
      "cloudhal://sites/a/activity/menu/b",
      "cloudhal://sites/a/activity/page/b/c",
      "cloudhal://sites/a/activity/page/b?caret=1",
      "cloudhal://sites/a/activity/page/b?block",
      `cloudhal://sites/a/activity/page/b?${"block=x&".repeat(17)}block=y`,
      `cloudhal://sites/a/activity/page/b?pointer=${"%".repeat(100_000)}`,
    ])
      expect(parseActivityUri(bad).ok).toBe(false);
  });
});
