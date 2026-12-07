/**
 * The admin Worker's side of an agent's listen (RFC-0058 §6a.1, B5 #588): `LiveRooms.listen` over
 * `WorkspaceRoom`. The Worker holds the agent's MCP stream; for each target it opens the room's
 * `GET /listen` socket with the agent signed like a join (`access: view`, the listener id as its
 * connection, `until` the stream's end) and its scopes, and hands the room's frames to the stream,
 * a batch per room tick (the frames of one tick arrive together). A ping every 30 s keeps the
 * socket open (the room's runtime answers it without waking the room). The socket's close ends the stream (`rejoin`): the client
 * listens again and is authorized again.
 */
import { isValid, type LiveFrame } from "@cloudhal/core-contracts";
import { LISTEN_TTL_MS, PING_TEXT, PONG_TEXT } from "@cloudhal/core-ts/live";
import type { LiveNode, RoomListen, RoomListenRequest } from "@cloudhal/mcp-server/tools";
import { actorHeader, roomStub } from "./live-client.ts";
import { ROOM_HEADER, ROOM_ORIGIN, ROOM_PATHS, type RoomRef, roomName } from "./live-protocol.ts";
import { SCOPES_HEADER } from "./room-listeners.ts";

const PING_MS = 30_000;
/** The largest frame read from the room (a welcome of a full room is well under this). */
const MAX_FRAME = 1024 * 1024;

/** Opens one listener socket on the node's room. */
export async function listenRoom(
  rooms: DurableObjectNamespace,
  secret: string,
  input: { siteId: string; node: LiveNode; request: RoomListenRequest },
): Promise<RoomListen> {
  const { request } = input;
  const ref: RoomRef = { siteId: input.siteId, kind: input.node.kind, nodeId: input.node.id };
  const name = roomName(ref);
  const res = await roomStub(rooms, ref).fetch(`${ROOM_ORIGIN}${ROOM_PATHS.listen}`, {
    headers: {
      upgrade: "websocket",
      [ROOM_HEADER]: name,
      [SCOPES_HEADER]: encodeURIComponent(JSON.stringify(request.scopes)),
      ...(await actorHeader(secret, name, {
        actor: request.actor,
        access: "view",
        conn: request.listenerId,
        until: Date.now() + LISTEN_TTL_MS,
      })),
    },
  });
  if (res.status === 429) {
    await res.body?.cancel();
    return { status: "full" };
  }
  const ws = res.webSocket;
  if (res.status !== 101 || !ws) {
    await res.body?.cancel();
    throw new Error(`the room refused the listener (${res.status})`);
  }
  ws.accept();
  return relay(ws, request.sink);
}

/** The socket's frames to the sink, batched per turn; its close ends the stream. */
function relay(ws: WebSocket, sink: RoomListenRequest["sink"]): RoomListen {
  let queue: LiveFrame[] = [];
  let ended = false;
  const ping = setInterval(() => {
    try {
      ws.send(PING_TEXT);
    } catch {
      // closing
    }
  }, PING_MS);
  const end = (reason: string) => {
    if (ended) return;
    ended = true;
    clearInterval(ping);
    sink.end(reason);
  };
  ws.addEventListener("message", (event) => {
    const data = event.data;
    if (typeof data !== "string" || data === PONG_TEXT || data.length > MAX_FRAME) return;
    let frame: unknown;
    try {
      frame = JSON.parse(data);
    } catch {
      return;
    }
    if (!isValid("live-frame", frame)) return;
    if (queue.length === 0)
      setTimeout(() => {
        const batch = queue;
        queue = [];
        if (!ended && batch.length > 0) sink.frames(batch);
      }, 0);
    queue.push(frame as LiveFrame);
  });
  ws.addEventListener("close", () => end("rejoin"));
  ws.addEventListener("error", () => end("rejoin"));
  return {
    status: "open",
    close: () => {
      ended = true;
      clearInterval(ping);
      try {
        ws.close(1000, "closed");
      } catch {
        // already closed
      }
    },
  };
}
