/**
 * RFC-0058 B5 (#588): the stdio ↔ `/mcp` proxy against a local HTTP server: an SDK client on the
 * stdio side (modern and 2025-era), the bearer key on every request, a listen stream's updates
 * as stdio notifications, cancel closing the stream, and errors as JSON-RPC errors.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { AuditLog, type Principal } from "@cloudhal/agent-runtime";
import { LiveSettingsStore, SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { Client, type Transport } from "@modelcontextprotocol/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type CloudhalMcpHttp, createCloudhalMcpHandler } from "../src/http.ts";
import { activityUri } from "../src/listen-uri.ts";
import { LiveMemory, type LiveRooms, type RoomListenRequest } from "../src/live.ts";
import { runProxy } from "../src/proxy.ts";
import { readLines, readSseData } from "../src/proxy-sse.ts";

const KEY = "test-proxy-agent-key";
const agent: Principal = {
  actor: { kind: "agent", id: "agent_proxy0001", name: "Claude" },
  scopes: ["*"],
  mode: "edits",
};

/** Node's request → a web `Request` → the handler → Node's response, streamed. */
function serve(mcp: CloudhalMcpHttp, seen: string[]) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    seen.push(String(req.headers["mcp-method"] ?? req.headers["mcp-protocol-version"] ?? ""));
    if (req.headers.authorization !== `Bearer ${KEY}`) {
      res.writeHead(401, { "content-type": "text/plain" }).end("no");
      return;
    }
    const abort = new AbortController();
    res.on("close", () => abort.abort());
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    const request = new Request(`http://127.0.0.1${req.url}`, {
      method: req.method ?? "POST",
      headers,
      body: Buffer.concat(chunks),
      signal: abort.signal,
    });
    const response = await mcp.fetch(request, agent);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (!response.body) return void res.end();
    try {
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>)
        res.write(chunk);
    } catch {
      // the client went
    }
    res.end();
  };
}

/** An async queue standing in for stdin. */
function stdin() {
  const queue: string[] = [];
  let wake: (() => void) | undefined;
  let ended = false;
  const iterable: AsyncIterable<string> = {
    async *[Symbol.asyncIterator]() {
      while (true) {
        if (queue.length > 0) yield queue.shift() as string;
        else if (ended) return;
        else await new Promise<void>((r) => (wake = r));
      }
    },
  };
  return {
    iterable,
    push: (line: string) => {
      queue.push(line);
      wake?.();
    },
    end: () => {
      ended = true;
      wake?.();
    },
  };
}

/** An SDK client transport over the proxy's stdin and stdout, as a stdio host would be. */
function proxyTransport(url: string, key: string) {
  const input = stdin();
  let done: Promise<void> = Promise.resolve();
  const transport: Transport = {
    async start() {
      done = runProxy({
        url,
        headers: { authorization: `Bearer ${key}` },
        input: input.iterable,
        write: (line) => transport.onmessage?.(JSON.parse(line)),
      });
    },
    async send(message) {
      input.push(`${JSON.stringify(message)}\n`);
    },
    async close() {
      input.end();
      await done;
      transport.onclose?.();
    },
  };
  return { transport, finished: () => done };
}

describe("cloudhal mcp proxy", () => {
  let sql: BetterSqlite3Driver;
  let store: SiteGraphStore;
  let siteId: string;
  let pageId: string;
  let mcp: CloudhalMcpHttp;
  let server: ReturnType<typeof createServer>;
  let url: string;
  const seen: string[] = [];
  const listens: RoomListenRequest[] = [];
  const closed: string[] = [];

  beforeEach(async () => {
    sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
    siteId = (await seedStarterSite(store, { name: "Proxy", slug: "proxy" })).id;
    pageId = ((await store.listPages(siteId))[0] as { id: string }).id;
    await new LiveSettingsStore(sql).save(siteId, "presence", 0, "user_owner00001");
    listens.length = 0;
    closed.length = 0;
    const live: LiveRooms = {
      memory: new LiveMemory(),
      touch: async () => true,
      closeRun: async () => {},
      room: async () => ({ seq: 1, presence: [], runs: [] }),
      lobby: async () => ({ seq: 0, nodes: [], runs: [] }),
      listen: async (_siteId, _node, request) => {
        listens.push(request);
        return { status: "open", close: () => closed.push(request.listenerId) };
      },
    };
    mcp = createCloudhalMcpHandler({
      store,
      audit: new AuditLog(sql),
      live,
      stateKey: "proxy-test-key-at-least-thirty-two-bytes-long",
    });
    server = createServer((req, res) => void serve(mcp, seen)(req, res));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await mcp.close();
    sql.close();
  });

  it("relays a 2026-07-28 client's calls and listen stream with the key", async () => {
    const { transport, finished } = proxyTransport(url, KEY);
    const client = new Client(
      { name: "Claude", version: "1.0.0" },
      { versionNegotiation: { mode: { pin: "2026-07-28" } } },
    );
    await client.connect(transport);
    const tools = await client.listTools();
    expect(tools.tools.some((t) => t.name === "get_activity")).toBe(true);
    expect(seen).toContain("tools/list");

    const updates: string[] = [];
    client.setNotificationHandler("notifications/resources/updated", (n) => {
      updates.push(n.params.uri);
    });
    const uri = activityUri(siteId, { kind: "page", id: pageId });
    const sub = await client.listen({ resourceSubscriptions: [uri] });
    expect(listens).toHaveLength(1);
    listens[0]?.sink.frames([]);
    const until = Date.now() + 2_000;
    while (updates.length === 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 5));
    expect(updates).toEqual([uri]);
    await sub.close();
    const stop = Date.now() + 2_000;
    while (closed.length === 0 && Date.now() < stop) await new Promise((r) => setTimeout(r, 5));
    expect(closed).toHaveLength(1);
    await client.close();
    await finished();
  });

  it("serves a 2025-era client through the proxy", async () => {
    const { transport } = proxyTransport(url, KEY);
    const client = new Client({ name: "Old", version: "1.0.0" });
    await client.connect(transport);
    const res = await client.callTool({ name: "get_site", arguments: { siteId } });
    expect(res.isError).not.toBe(true);
    await client.close();
  });

  it("answers a refused key as a JSON-RPC error and never prints the key", async () => {
    const input = stdin();
    const out: string[] = [];
    const warnings: string[] = [];
    const run = runProxy({
      url,
      headers: { authorization: "Bearer wrong-key" },
      input: input.iterable,
      write: (line) => out.push(line),
      warn: (m) => warnings.push(m),
    });
    input.push('{"jsonrpc":"2.0","id":1,"method":"ping"}\n');
    input.push("not json\n");
    input.end();
    await run;
    expect(out.map((l) => JSON.parse(l))).toEqual(
      expect.arrayContaining([
        { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } },
        {
          jsonrpc: "2.0",
          id: 1,
          error: { code: -32000, message: expect.stringContaining("401") },
        },
      ]),
    );
    expect([...out, ...warnings].join("\n")).not.toContain("wrong-key");

    const gone = stdin();
    const lines: string[] = [];
    const unreachable = runProxy({
      url: "http://127.0.0.1:1/mcp",
      headers: { authorization: `Bearer ${KEY}` },
      input: gone.iterable,
      write: (line) => lines.push(line),
      warn: (m) => lines.push(m),
    });
    gone.push('{"jsonrpc":"2.0","id":"a","method":"ping"}\n');
    gone.end();
    await unreachable;
    expect(lines.join("\n")).toContain("could not be reached");
    expect(lines.join("\n")).not.toContain(KEY);
  });
});

describe("proxy readers", () => {
  const stream = (parts: string[]) =>
    new ReadableStream<Uint8Array>({
      start(c) {
        for (const p of parts) c.enqueue(new TextEncoder().encode(p));
        c.close();
      },
    });

  it("split lines across chunks and SSE events across data lines", async () => {
    const lines: string[] = [];
    for await (const l of readLines(["a\r\nb", "c\n", "d"])) lines.push(l);
    expect(lines).toEqual(["a", "bc", "d"]);
    const events: string[] = [];
    const body = stream([
      ': keepalive\n\nevent: message\ndata: {"a":',
      "1}\n\ndata: x\ndata: y\n\n",
    ]);
    for await (const e of readSseData(body)) events.push(e);
    expect(events).toEqual(['{"a":1}', "x\ny"]);
  });

  it("stay linear on a long line without a newline", async () => {
    const big = "x".repeat(100_000);
    const started = performance.now();
    const lines: string[] = [];
    for await (const l of readLines(Array.from({ length: 30 }, () => big))) lines.push(l);
    expect(lines).toHaveLength(1);
    // Past 4 MiB the line is dropped, not kept.
    let tooLong = 0;
    const over: string[] = [];
    for await (const l of readLines(
      [...Array.from({ length: 50 }, () => big), "\nok\n"],
      () => tooLong++,
    ))
      over.push(l);
    expect(over).toEqual(["ok"]);
    expect(tooLong).toBe(1);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});
