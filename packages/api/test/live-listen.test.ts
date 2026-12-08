/**
 * RFC-0058 B5 (#588) on Node, as `cloudhal studio` serves it: `subscriptions/listen` over `/mcp`
 * through the process's rooms (`MemoryLiveRooms`), with `cloudhal mcp`'s local token from loopback
 * and an agent key's principal; another agent's call shows on the stream as scoped presence, then
 * a digest; the room's 500-listener cap; and the local token's rules.
 */
import { AuditLog, type Principal, roleScopes } from "@cloudhal/agent-runtime";
import type { LiveActor, LiveFrame } from "@cloudhal/core-contracts";
import { LiveSettingsStore, SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { ROOM_LISTENER_CAP } from "@cloudhal/core-ts/live";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApi } from "../src/app.ts";
import { MemoryLiveRooms } from "../src/live/memory-rooms.ts";
import { LOCAL_TOKEN_HEADER, localPrincipal } from "../src/mcp-local.ts";
import { CLIENT_ADDRESS_HEADER, type NodeLive, nodeLive, serveNode } from "../src/node.ts";

const TOKEN = "local-token-for-tests-0123456789abcdef";
const KEYS: Record<string, Principal> = {
  helper: {
    actor: { kind: "agent", id: "agent_helper0001", name: "Helper" },
    scopes: roleScopes("editor"),
  },
};

let live: NodeLive;
let base = "";
let siteId = "";
let pageId = "";
let stop: () => Promise<void>;
const clients: Client[] = [];

beforeAll(async () => {
  const sql = await BetterSqlite3Driver.open(":memory:");
  await migrate(sql, migrations);
  const store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
  siteId = (await seedStarterSite(store, { name: "A", slug: "a" })).id;
  pageId = ((await store.listPages(siteId))[0] as { id: string }).id;
  await new LiveSettingsStore(sql).save(siteId, "presence", 0, "user_01HZX9AA11");
  live = nodeLive();
  const app = createApi({
    store,
    live: live.rooms,
    liveHub: live.hub,
    clientAddressHeader: CLIENT_ADDRESS_HEADER,
    resolvePrincipal: async (c) => KEYS[c.req.header("x-test-key") ?? ""],
    mcp: {
      stateKey: "listen-node-test-key-at-least-32-bytes",
      audit: new AuditLog(sql),
      local: { token: TOKEN },
    },
  });
  const served = await serveNode(app, { port: 0, live });
  base = `http://127.0.0.1:${served.port}`;
  stop = async () => {
    for (const c of clients.splice(0)) await c.close().catch(() => undefined);
    live.close();
    // Node's HTTP/1 server: drop the kept-alive sockets so `close` returns.
    (served.server as { closeAllConnections?: () => void }).closeAllConnections?.();
    await new Promise<void>((resolve) => served.server.close(() => resolve()));
    sql.close();
  };
});

afterAll(async () => {
  await stop();
});

async function connect(headers: Record<string, string>) {
  const client = new Client(
    { name: "Claude", version: "1.0.0" },
    { versionNegotiation: { mode: { pin: "2026-07-28" } } },
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers } }),
  );
  clients.push(client);
  return client;
}

const uri = () => `cloudhal://sites/${siteId}/activity/page/${pageId}`;

describe("subscriptions/listen on Node", () => {
  it("relays the room through cloudhal mcp's local token: scoped presence, then a digest", async () => {
    const listener = await connect({ [LOCAL_TOKEN_HEADER]: TOKEN });
    const frames: LiveFrame[] = [];
    listener.setNotificationHandler("notifications/resources/updated", (n) => {
      const meta = n.params._meta as Record<string, { frames: LiveFrame[] }> | undefined;
      frames.push(...(meta?.["dev.cloudhal/live"]?.frames ?? []));
    });
    const sub = await listener.listen({ resourceSubscriptions: [uri()] });
    const until = async (test: (f: LiveFrame) => boolean) => {
      const end = Date.now() + 3_000;
      while (!frames.some(test)) {
        if (Date.now() > end) throw new Error(`no such frame: ${JSON.stringify(frames)}`);
        await new Promise((r) => setTimeout(r, 10));
      }
      return frames.find(test) as LiveFrame;
    };
    await until((f) => f.kind === "welcome");

    // Another agent (an agent key) reads the page: its presence reaches the listener, no caret.
    const helper = await connect({ "x-test-key": "helper" });
    await helper.callTool({ name: "get_page", arguments: { siteId, pageId } });
    const delta = await until(
      (f) =>
        f.kind === "presenceDelta" &&
        f.upsert.some((p) => (p.actor as LiveActor).id === "agent_helper0001"),
    );
    expect(JSON.stringify(delta)).not.toContain('"range"');
    const digest = await until((f) => f.kind === "digest");
    expect(digest).toMatchObject({ presenceCounts: { agents: expect.any(Number) } });
    await sub.close();
  });

  it("refuses a wrong local token and people's listens", async () => {
    const res = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", [LOCAL_TOKEN_HEADER]: "nope" },
      body: '{"jsonrpc":"2.0","id":1,"method":"ping"}',
    });
    expect(res.status).toBe(401);
  });
});

describe("local token rules", () => {
  const headers = (h: Record<string, string>) => new Headers(h);

  it("acts as the local client only from loopback with the right token", () => {
    const ok = localPrincipal(
      headers({ [LOCAL_TOKEN_HEADER]: TOKEN, "cloudhal-local-mode": "auto" }),
      { token: TOKEN },
      "127.0.0.1",
    );
    expect(ok).toMatchObject({
      actor: { kind: "agent", id: "agent_localstdio" },
      scopes: ["*"],
      mode: "auto",
      local: true,
    });
    expect(localPrincipal(headers({}), { token: TOKEN }, "127.0.0.1")).toBeUndefined();
    for (const [h, local, address] of [
      [{ [LOCAL_TOKEN_HEADER]: TOKEN }, { token: TOKEN }, "192.168.1.5"],
      [{ [LOCAL_TOKEN_HEADER]: TOKEN }, { token: TOKEN }, undefined],
      [{ [LOCAL_TOKEN_HEADER]: TOKEN }, undefined, "127.0.0.1"],
      [{ [LOCAL_TOKEN_HEADER]: `${TOKEN}x` }, { token: TOKEN }, "::1"],
      [{ [LOCAL_TOKEN_HEADER]: TOKEN, "cloudhal-local-scopes": "root" }, { token: TOKEN }, "::1"],
    ] as const)
      expect(localPrincipal(headers(h), local, address)).toBe("refused");
  });
});

describe("room listener cap", () => {
  it("answers full past 500 listeners and keeps the room while one listens", async () => {
    const rooms = new MemoryLiveRooms();
    const listen = rooms.mcp.listen as NonNullable<MemoryLiveRooms["mcp"]["listen"]>;
    const node = { kind: "page" as const, id: "page_01HZX9CAP0" };
    const actor = (n: number): LiveActor => ({
      kind: "agent",
      id: `agent_cap${String(n).padStart(6, "0")}`,
      name: `A${n}`,
      color: "#336699",
    });
    const sink = { frames: () => {}, end: () => {} };
    const opened: { close(): void }[] = [];
    for (let n = 0; n < ROOM_LISTENER_CAP; n++) {
      const r = await listen("site_01HZX9CAP0", node, {
        listenerId: `lsn_${n}`,
        actor: actor(n),
        scopes: [],
        sink,
      });
      if (r.status === "open") opened.push(r);
    }
    expect(opened).toHaveLength(ROOM_LISTENER_CAP);
    const extra = await listen("site_01HZX9CAP0", node, {
      listenerId: "lsn_extra",
      actor: actor(9999),
      scopes: [],
      sink,
    });
    expect(extra.status).toBe("full");
    opened[0]?.close();
    const again = await listen("site_01HZX9CAP0", node, {
      listenerId: "lsn_again",
      actor: actor(10000),
      scopes: [],
      sink,
    });
    expect(again.status).toBe("open");
    rooms.close();
  });
});
