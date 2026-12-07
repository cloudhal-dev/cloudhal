/**
 * `@cloudhal/api`'s `LiveHub` over the live Durable Objects (RFC-0058 §2, phase A5): the admin
 * Worker's `/live` routes authenticate the session, check access, the node and the join token,
 * then come here, which forwards to the `WorkspaceRoom` or `SiteLobby` with the actor signed
 * under `BETTER_AUTH_SECRET` (`live-client.ts`).
 *
 * - A socket is the object's own 101 (or refusal), passed back as it is.
 * - The server-sent events fallback opens the same socket from the Worker and relays it: the
 *   route streams its frames, pings it every 20 s (answered by the object without waking it,
 *   which counts as the client's heartbeat) and closes it when the client goes. Frames up are
 *   `POST /frames` to the room, naming the connection in the signed header.
 */
import type { LiveHub, LiveStream } from "@cloudhal/api";
import type { LobbyView } from "@cloudhal/mcp-server/tools";
import { connectLobby, connectRoom, lobbyState, postRoomFrame } from "./live-client.ts";
import type { RoomRef } from "./live-protocol.ts";
import { closeQuietly, refuseWith, sendText, workerdRuntime } from "./live-sockets.ts";

export interface LiveHubEnv {
  ROOMS: DurableObjectNamespace;
  LOBBIES: DurableObjectNamespace;
  BETTER_AUTH_SECRET: string;
}

/**
 * A socket from the Worker to a room, read as the fallback's stream. Frames and the close are
 * kept until the relay listens (it starts streaming a moment later).
 */
function socketStream(ws: WebSocket, conn: string): LiveStream {
  const early: string[] = [];
  let onText: ((text: string) => void) | undefined;
  let onClose: (() => void) | undefined;
  let closed = false;
  ws.addEventListener("message", (event) => {
    if (typeof event.data !== "string") return;
    if (onText) onText(event.data);
    else early.push(event.data);
  });
  const end = () => {
    if (closed) return;
    closed = true;
    onClose?.();
  };
  ws.addEventListener("close", end);
  ws.addEventListener("error", end);
  ws.accept();
  return {
    conn,
    onText(listener) {
      onText = listener;
      for (const text of early.splice(0)) listener(text);
    },
    onClose(listener) {
      onClose = listener;
      if (closed) listener();
    },
    ping: () => {
      sendText(ws, "ping");
    },
    close: () => closeQuietly(ws, 1000, "client gone"),
  };
}

function isLobbyView(body: unknown): body is LobbyView {
  if (typeof body !== "object" || body === null) return false;
  const b = body as Record<string, unknown>;
  return typeof b.seq === "number" && Array.isArray(b.nodes) && Array.isArray(b.runs);
}

export function durableLiveHub(env: LiveHubEnv): LiveHub {
  const secret = env.BETTER_AUTH_SECRET;
  return {
    socket(_c, target, join) {
      if ("room" in target) return connectRoom(env.ROOMS, target.room as RoomRef, join, secret);
      return connectLobby(env.LOBBIES, target.lobby, join, secret);
    },
    refuse: async (_c, code, closeCode) => refuseWith(workerdRuntime, code, closeCode),
    async stream(ref, join) {
      const res = await connectRoom(env.ROOMS, ref as RoomRef, join, secret);
      const ws = res.webSocket;
      if (!ws) return res;
      return socketStream(ws, join.conn);
    },
    frame: (ref, sender, text) =>
      postRoomFrame(env.ROOMS, ref as RoomRef, sender, { text, secret }),
    async lobby(siteId) {
      const view = await lobbyState(env.LOBBIES, siteId);
      if (!isLobbyView(view)) throw new Error("the lobby answered no state");
      return view;
    },
  };
}
