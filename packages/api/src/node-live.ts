/**
 * RFC-0058 §2's WebSockets on Node (phase A5): `cloudhal studio`'s live rooms, in the process.
 *
 * `@hono/node-server` has no WebSocket upgrade, so `serveNode` (given `live`) listens for the
 * server's `upgrade` event and runs the request through the app like any other: the same
 * session, route scopes, tenant check and join token as on Cloudflare. When the route admits the
 * join, `LiveHub.socket` hands the raw socket to `ws` (`WebSocketServer({ noServer: true })`,
 * frames capped at 256 KiB, no compression) and joins the in-process room; any other answer (401,
 * 404, 409) is written back as plain HTTP and the socket closed.
 *
 * Why `ws` and not `@hono/node-ws`: `@hono/node-ws` is a thin wrapper over `ws` that wants the
 * app when the upgrade listener is installed and its own handler in the route; the routes here
 * are runtime-neutral (`LiveHub`), so the wrapper would add a layer and a version coupling to
 * `@hono/node-server` for the ~40 lines below. `ws` is already in the lockfile (8.23.1, the
 * override's floor for GHSA-37g9-w4hg-h9qr) and has no dependencies.
 *
 * Node-only (`ws`, `node:http`): reached through `@cloudhal/api/node`, never from a Worker.
 */
import { type IncomingMessage, STATUS_CODES } from "node:http";
import type { Duplex } from "node:stream";
import type { LiveNoticeFrame } from "@cloudhal/core-contracts";
import { MAX_CLIENT_FRAME_BYTES, PING_TEXT, PONG_TEXT } from "@cloudhal/core-ts/live";
import type { LiveRooms } from "@cloudhal/mcp-server/tools";
import type { Context } from "hono";
import { type WebSocket, WebSocketServer } from "ws";
import type { LiveHub, LiveJoin, LiveTarget } from "./live/hub.ts";
import type { LivePeer } from "./live/memory-conns.ts";
import { MemoryLiveRooms, type MemoryLiveRoomsOptions } from "./live/memory-rooms.ts";

/** The upgrade a request carries in its env (set by `serveNode`'s upgrade listener). */
const UPGRADE = "cloudhalLiveUpgrade";

interface PendingUpgrade {
  readonly incoming: IncomingMessage;
  readonly socket: Duplex;
  readonly head: Buffer;
  /** Set once `ws` took the socket: nothing else may write to it. */
  taken: boolean;
}

/** The live side of a Node server: give `hub` and `rooms` to `createApi`, this to `serveNode`. */
export interface NodeLive {
  /** `ApiDeps.liveHub`. */
  readonly hub: LiveHub;
  /** `ApiDeps.live`: the MCP server's touches and `get_activity` on the same rooms. */
  readonly rooms: LiveRooms;
  /** The rooms themselves (tests, diagnostics). */
  readonly memory: MemoryLiveRooms;
  /** Closes every socket and stops every timer. */
  close(): void;
}

const pendingOf = (c: Context): PendingUpgrade | undefined =>
  (c.env as Record<string, unknown> | undefined)?.[UPGRADE] as PendingUpgrade | undefined;

function wsPeer(ws: WebSocket): LivePeer {
  return {
    send(text) {
      if (ws.readyState !== ws.OPEN) return false;
      ws.send(text);
      return true;
    },
    close(code, reason) {
      if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) ws.close(code, reason);
    },
  };
}

export function nodeLive(options: MemoryLiveRoomsOptions = {}): NodeLive {
  const memory = new MemoryLiveRooms(options);
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_CLIENT_FRAME_BYTES,
    perMessageDeflate: false,
  });
  const sockets = new Set<WebSocket>();

  /** Completes the handshake on the pending upgrade; a 426 when the request is not one. */
  function accept(c: Context, open: (ws: WebSocket) => void): Response {
    const pending = pendingOf(c);
    if (!pending)
      return Response.json(
        { error: "websocket_expected", message: "this server takes WebSockets on its upgrade" },
        { status: 426 },
      );
    pending.taken = true;
    wss.handleUpgrade(pending.incoming, pending.socket, pending.head, (ws) => {
      sockets.add(ws);
      ws.on("close", () => sockets.delete(ws));
      open(ws);
    });
    // Never sent: the socket now belongs to `ws`.
    return new Response(null, { status: 204 });
  }

  function joined(ws: WebSocket, target: LiveTarget, join: LiveJoin): void {
    memory.attach(target, join, wsPeer(ws));
    ws.on("message", (data, isBinary) => {
      if (isBinary) return;
      const text = data.toString();
      if (text === PING_TEXT) ws.send(PONG_TEXT);
      memory.receive(target, join.conn, text);
    });
    ws.on("close", (code) => memory.leave(target, join.conn, code === 1000));
    ws.on("error", () => memory.leave(target, join.conn, false));
  }

  function refuse(c: Context, code: LiveNoticeFrame["code"], closeCode: number): Response {
    return accept(c, (ws) => {
      const notice: LiveNoticeFrame = { schemaVersion: 1, kind: "notice", code };
      ws.send(JSON.stringify(notice));
      ws.close(closeCode, code);
    });
  }

  const hub: LiveHub = {
    async socket(c, target, join) {
      if (!pendingOf(c)) return accept(c, () => {});
      const admission = memory.admit(target, join);
      if (admission === "used") return Response.json({ error: "join_token_used" }, { status: 409 });
      if (admission === "full") return refuse(c, "full", 1013);
      return accept(c, (ws) => joined(ws, target, join));
    },
    refuse: async (c, code, closeCode) => refuse(c, code, closeCode),
    stream: async (ref, join) => memory.stream(ref, join),
    frame: async (ref, sender, text) => memory.frame(ref, sender, text),
    lobby: async (siteId) => memory.lobbyView(siteId),
  };

  return {
    hub,
    rooms: memory.mcp,
    memory,
    close() {
      memory.close();
      for (const ws of sockets) ws.terminate();
      wss.close();
    },
  };
}

type Fetch = (request: Request, env: Record<string, unknown>) => Response | Promise<Response>;

/** What `server.on("upgrade")` gets on a Node HTTP server. */
interface UpgradeSource {
  on(
    event: "upgrade",
    listener: (incoming: IncomingMessage, socket: Duplex, head: Buffer) => void,
  ): unknown;
}

/**
 * Runs every upgrade request through `fetch` (the app, with `{ incoming, cloudhalLiveUpgrade }`
 * as its env). A route that took the socket answers nothing more; any other answer is written
 * back as HTTP/1.1 and the socket ended.
 */
export function listenForUpgrades(server: UpgradeSource, fetch: Fetch): void {
  server.on("upgrade", (incoming, socket, head) => {
    const pending: PendingUpgrade = { incoming, socket, head, taken: false };
    socket.on("error", () => socket.destroy());
    const headers = new Headers();
    const raw = incoming.rawHeaders;
    for (let i = 0; i + 1 < raw.length; i += 2)
      headers.append(raw[i] as string, raw[i + 1] as string);
    const host = incoming.headers.host ?? "localhost";
    let request: Request;
    try {
      request = new Request(new URL(incoming.url ?? "/", `http://${host}`), {
        method: incoming.method ?? "GET",
        headers,
      });
    } catch {
      socket.destroy();
      return;
    }
    Promise.resolve(fetch(request, { incoming, [UPGRADE]: pending }))
      .then((res) => (pending.taken ? undefined : writeResponse(socket, res)))
      .catch(() => {
        if (!pending.taken) socket.destroy();
      });
  });
}

async function writeResponse(socket: Duplex, res: Response): Promise<void> {
  const body = Buffer.from(await res.arrayBuffer());
  const lines = [`HTTP/1.1 ${res.status} ${STATUS_CODES[res.status] ?? ""}`];
  res.headers.forEach((value, name) => {
    if (name !== "content-length" && name !== "connection") lines.push(`${name}: ${value}`);
  });
  lines.push(`content-length: ${body.byteLength}`, "connection: close", "", "");
  socket.end(Buffer.concat([Buffer.from(lines.join("\r\n")), body]));
}
