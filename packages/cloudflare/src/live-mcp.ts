/**
 * The MCP server's live rooms on Cloudflare (RFC-0058 §3, §7; phase A6): `@cloudhal/mcp-server`'s
 * `LiveRooms` over the `WorkspaceRoom` and `SiteLobby` Durable Objects, through `live-client.ts`.
 *
 * - `touch` is `touchRoom`: one request to the node's room, within its 250 ms budget. The MCP
 *   server coalesces reads in isolate memory before calling it.
 * - `closeRun` asks the lobby where the run shows and closes it in those rooms, in parallel.
 * - `room` and `lobby` read `GET /state`; an answer that is not the expected shape is an error.
 * - `coord` (phase B3) is one `POST /coord` to the node's room (`live-coord-client.ts`).
 * - `write` (phase B4a) is one `POST /write` to the node's room (`live-write-client.ts`), and
 *   `savePage` (C4b, a person's REST save of a page) one `POST /save`; `yieldTo` and `external`
 *   (C5, a write outside the room, before and after it) one `POST /yield` and `/external`;
 *   `readBody` (D4, an agent's read of a live body) one `GET /body`.
 * - `listen` (B5) opens the node's room's listener socket (`live-listen-client.ts`), with the
 *   agent signed under `secret`; without a secret agents cannot listen.
 * - `stop` asks the lobby which rooms show one of the runs and sends each a `stop` request, in
 *   parallel. A room where a stopped run holds a claim but no longer shows (its agent left
 *   presence) is not reached: its claims expire within their TTL, and the run's calls are refused
 *   by the MCP server all the same (its session runs are stopped in D1).
 */
import type { LiveHub } from "@cloudhal/api";
import type { LiveObserver } from "@cloudhal/core-ts";
import {
  type LiveNode,
  type LiveRooms,
  type LobbyView,
  liveObserver,
  type RoomListenRequest,
  type RoomView,
} from "@cloudhal/mcp-server/tools";
import type { SqlDriver } from "@cloudhal/storage";
import { createDurableBuildHub } from "./build-rooms.ts";
import { closeRoomRun, lobbyState, roomState, touchRoom } from "./live-client.ts";
import { coordRoom } from "./live-coord-client.ts";
import { durableLiveHub } from "./live-hub.ts";
import { listenRoom } from "./live-listen-client.ts";
import { externalRoom, readBodyRoom, saveRoom, writeRoom, yieldRoom } from "./live-write-client.ts";

function isView(body: unknown, list: "presence" | "nodes"): boolean {
  if (typeof body !== "object" || body === null) return false;
  const b = body as Record<string, unknown>;
  return typeof b.seq === "number" && Array.isArray(b[list]) && Array.isArray(b.runs);
}

/** `LiveRooms` over the `ROOMS` and `LOBBIES` bindings. */
export function durableLiveRooms(
  rooms: DurableObjectNamespace,
  lobbies: DurableObjectNamespace,
  secret?: string,
): LiveRooms {
  return {
    ...(secret && secret.length >= 32
      ? {
          listen: (siteId: string, node: LiveNode, request: RoomListenRequest) =>
            listenRoom(rooms, secret, { siteId, node, request }),
        }
      : {}),
    touch: (touch) => touchRoom(rooms, touch),
    async closeRun(siteId, runId) {
      const lobby = await lobbyState(lobbies, siteId);
      if (!isView(lobby, "nodes")) return;
      const nodes = (lobby as LobbyView).nodes.filter((n) => n.runs.some((r) => r.runId === runId));
      await Promise.allSettled(
        nodes.map((n) =>
          closeRoomRun(rooms, { siteId, kind: n.node.kind, nodeId: n.node.id }, runId),
        ),
      );
    },
    async room(siteId, node) {
      const body = await roomState(rooms, { siteId, kind: node.kind, nodeId: node.id });
      if (!isView(body, "presence")) throw new Error("the room answered no state");
      return body as RoomView;
    },
    async lobby(siteId) {
      const body = await lobbyState(lobbies, siteId);
      if (!isView(body, "nodes")) throw new Error("the lobby answered no state");
      return body as LobbyView;
    },
    coord: (siteId, node, request) =>
      coordRoom(rooms, { siteId, kind: node.kind, nodeId: node.id }, request),
    write: (siteId, node, request) =>
      writeRoom(rooms, { siteId, kind: node.kind, nodeId: node.id }, request),
    savePage: (siteId, pageId, request) =>
      saveRoom(rooms, { siteId, kind: "page", nodeId: pageId }, request),
    external: (siteId, node, change) =>
      externalRoom(rooms, { siteId, kind: node.kind, nodeId: node.id }, change),
    yieldTo: (siteId, node, request) =>
      yieldRoom(rooms, { siteId, kind: node.kind, nodeId: node.id }, request),
    // D4: agents read a live body from its room.
    readBody: (siteId, node) => readBodyRoom(rooms, { siteId, kind: node.kind, nodeId: node.id }),
    async stop(siteId, runIds, by) {
      const lobby = await lobbyState(lobbies, siteId);
      if (!isView(lobby, "nodes")) throw new Error("the lobby answered no state");
      const ids = new Set(runIds);
      const nodes = (lobby as LobbyView).nodes.filter((n) => n.runs.some((r) => ids.has(r.runId)));
      const requestId = crypto.randomUUID().replaceAll("-", "");
      await Promise.allSettled(
        nodes.map((n) =>
          coordRoom(
            rooms,
            { siteId, kind: n.node.kind, nodeId: n.node.id },
            { op: "stop", runIds, actor: by, requestId },
          ),
        ),
      );
    },
  };
}

/**
 * Phase C5 (§5): the store's observer over the rooms (`SiteGraphStoreOptions.live`), so a page or
 * entry write that did not go through its room is told to it; nothing without the bindings.
 */
export function liveStoreObserver(
  env: { ROOMS?: DurableObjectNamespace; LOBBIES?: DurableObjectNamespace },
  sql: SqlDriver,
): { live?: LiveObserver } {
  if (!env.ROOMS || !env.LOBBIES) return {};
  return { live: liveObserver(durableLiveRooms(env.ROOMS, env.LOBBIES), sql) };
}

/**
 * The live parts of the admin Worker's API (RFC-0020 §6, RFC-0058 §2): build events as frames of
 * the page's room, the rooms agents' MCP calls touch, and Studio's `/live` connections, whose join
 * tokens and signed actor headers derive their keys from `BETTER_AUTH_SECRET`.
 */
export function liveDeps(env: {
  ROOMS?: DurableObjectNamespace;
  LOBBIES?: DurableObjectNamespace;
  BETTER_AUTH_SECRET?: string;
}): {
  build?: ReturnType<typeof createDurableBuildHub>;
  live?: LiveRooms;
  liveHub?: LiveHub;
  liveSecret?: string;
} {
  const secret = env.BETTER_AUTH_SECRET;
  const both = env.ROOMS && env.LOBBIES ? { rooms: env.ROOMS, lobbies: env.LOBBIES } : undefined;
  return {
    ...(env.ROOMS ? { build: createDurableBuildHub(env.ROOMS) } : {}),
    ...(both ? { live: durableLiveRooms(both.rooms, both.lobbies, secret) } : {}),
    ...(both && secret && secret.length >= 32
      ? {
          liveHub: durableLiveHub({
            ROOMS: both.rooms,
            LOBBIES: both.lobbies,
            BETTER_AUTH_SECRET: secret,
          }),
          liveSecret: secret,
        }
      : {}),
  };
}
