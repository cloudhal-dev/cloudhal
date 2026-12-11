/**
 * The admin Worker's calls to the live Durable Objects (RFC-0058 §2), in the shape the `/live`
 * routes and the MCP server's touches use (phase A5). Each is a `fetch()` (forwarded by a workerd
 * cluster when the object moved, where a JS RPC call may fail once, §9), names its object in a
 * header (workerd#9017), and reads or cancels the response body, because an unread body holds up
 * a workerd handoff.
 */
import {
  type LiveNotice,
  type LiveRun,
  liveKey,
  lobbyKey,
  type NodeRollup,
  SIGNED_ACTOR_TTL_MS,
  signActor,
} from "@cloudhal/core-ts/live";
import {
  ACTOR_HEADER,
  type BuildBody,
  LOBBY_ORIGIN,
  LOBBY_PATHS,
  ROOM_HEADER,
  ROOM_ORIGIN,
  ROOM_PATHS,
  type RoomRef,
  roomName,
  SITE_HEADER,
  type SignedJoin,
  type TouchBody,
} from "./live-protocol.ts";

/** A touch never holds up the tool call for longer than this (§3). */
export const TOUCH_BUDGET_MS = 250;

export const roomStub = (rooms: DurableObjectNamespace, ref: RoomRef): DurableObjectStub =>
  rooms.get(rooms.idFromName(roomName(ref)));

export const lobbyStub = (lobbies: DurableObjectNamespace, siteId: string): DurableObjectStub =>
  lobbies.get(lobbies.idFromName(siteId));

/** POSTs JSON and returns the status, the body read away. */
async function post(stub: DurableObjectStub, url: string, headers: HeadersInit, body: unknown) {
  const res = await stub.fetch(url, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  await res.body?.cancel();
  return res.status;
}

const roomHeaders = (ref: RoomRef) => ({ [ROOM_HEADER]: roomName(ref) });

/** The `Cloudhal-Actor` header for the object `room` (signed; good for a minute). */
export async function actorHeader(secret: string, room: string, join: SignedJoin) {
  const key = await liveKey(secret, "actor");
  const value = await signActor(key, {
    actor: join.actor,
    access: join.access,
    room,
    exp: Date.now() + SIGNED_ACTOR_TTL_MS,
    conn: join.conn,
    ...(join.jti ? { jti: join.jti } : {}),
    ...(join.until ? { until: join.until } : {}),
    ...(join.role ? { role: join.role } : {}),
    ...(join.coordination ? { coordination: true } : {}),
    ...(join.formsWrite ? { formsWrite: true } : {}),
    ...(join.bodies ? { bodies: true } : {}),
    ...(join.own ? { own: join.own } : {}),
  });
  return { [ACTOR_HEADER]: value };
}

/**
 * Forwards a person's WebSocket upgrade to the room, with the actor the Worker authenticated,
 * signed under `secret` (`BETTER_AUTH_SECRET`). The answer (101, or a refusal) goes back to the
 * client as it is.
 */
export async function connectRoom(
  rooms: DurableObjectNamespace,
  ref: RoomRef,
  join: SignedJoin,
  secret: string,
): Promise<Response> {
  return roomStub(rooms, ref).fetch(`${ROOM_ORIGIN}${ROOM_PATHS.connect}`, {
    headers: {
      upgrade: "websocket",
      ...roomHeaders(ref),
      ...(await actorHeader(secret, roomName(ref), join)),
    },
  });
}

/**
 * One client frame of a server-sent events connection (`join.conn`), as the socket would carry
 * it. The room's answer goes back as it is: 204, 404 `connection_unknown`, 429 `slow_down`.
 */
export async function postRoomFrame(
  rooms: DurableObjectNamespace,
  ref: RoomRef,
  join: SignedJoin,
  input: { text: string; secret: string },
): Promise<Response> {
  return roomStub(rooms, ref).fetch(`${ROOM_ORIGIN}${ROOM_PATHS.frames}`, {
    method: "POST",
    headers: {
      ...roomHeaders(ref),
      ...(await actorHeader(input.secret, roomName(ref), join)),
      "content-type": "application/json",
    },
    body: input.text,
  });
}

/** Opens a build listener on the page's room (the Build view's stream reads its frames). */
export function listenBuild(rooms: DurableObjectNamespace, ref: RoomRef): Promise<Response> {
  return roomStub(rooms, ref).fetch(`${ROOM_ORIGIN}${ROOM_PATHS.build}`, {
    headers: { upgrade: "websocket", ...roomHeaders(ref) },
  });
}

/** Sends a build event to the page's listeners; 204 when the room took it. */
export function postBuildEvent(
  rooms: DurableObjectNamespace,
  ref: RoomRef,
  body: BuildBody,
): Promise<number> {
  return post(roomStub(rooms, ref), `${ROOM_ORIGIN}${ROOM_PATHS.build}`, roomHeaders(ref), body);
}

/**
 * An agent's tool call on a node, after the policy decision (§3). The room is the locator's.
 * Never throws and never waits past `TOUCH_BUDGET_MS`: true when the room took it in time.
 */
export async function touchRoom(
  rooms: DurableObjectNamespace,
  touch: TouchBody,
): Promise<boolean | { notices: LiveNotice[] }> {
  const ref: RoomRef = {
    siteId: touch.at.siteId,
    kind: touch.at.node.kind,
    nodeId: touch.at.node.id,
  };
  const url = `${ROOM_ORIGIN}${ROOM_PATHS.touch}`;
  const sent = sendTouch(roomStub(rooms, ref), url, roomHeaders(ref), touch).catch(() => false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), TOUCH_BUDGET_MS);
  });
  try {
    return await Promise.race([sent, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** One touch: 204 taken, 200 taken with the agent's notices (B4b), anything else not taken. */
async function sendTouch(
  stub: DurableObjectStub,
  url: string,
  headers: HeadersInit,
  touch: TouchBody,
): Promise<boolean | { notices: LiveNotice[] }> {
  const res = await stub.fetch(url, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify(touch),
  });
  if (res.status !== 200) {
    await res.body?.cancel();
    return res.status === 204;
  }
  const body = (await res.json()) as { notices?: unknown };
  return Array.isArray(body.notices) ? { notices: body.notices as LiveNotice[] } : true;
}

/** A run opened on the node (`open_run`, `begin_run`). */
export function openRoomRun(rooms: DurableObjectNamespace, ref: RoomRef, run: LiveRun) {
  return post(roomStub(rooms, ref), `${ROOM_ORIGIN}${ROOM_PATHS.openRun}`, roomHeaders(ref), {
    run,
  });
}

/** A run closed. */
export function closeRoomRun(rooms: DurableObjectNamespace, ref: RoomRef, runId: string) {
  return post(roomStub(rooms, ref), `${ROOM_ORIGIN}${ROOM_PATHS.closeRun}`, roomHeaders(ref), {
    runId,
  });
}

/** The room's presence now: `{seq, presence, runs}`. */
export async function roomState(rooms: DurableObjectNamespace, ref: RoomRef): Promise<unknown> {
  const res = await roomStub(rooms, ref).fetch(`${ROOM_ORIGIN}${ROOM_PATHS.state}`, {
    headers: roomHeaders(ref),
  });
  return res.json();
}

/** Forwards a list's WebSocket upgrade to the site's lobby, the actor signed like a room's. */
export async function connectLobby(
  lobbies: DurableObjectNamespace,
  siteId: string,
  join: SignedJoin,
  secret: string,
): Promise<Response> {
  return lobbyStub(lobbies, siteId).fetch(`${LOBBY_ORIGIN}${LOBBY_PATHS.connect}`, {
    headers: {
      upgrade: "websocket",
      [SITE_HEADER]: siteId,
      ...(await actorHeader(secret, lobbyKey(siteId), join)),
    },
  });
}

/** A room's roll-up to its site's lobby (rooms call it at most once a second). */
export function pushRollup(lobbies: DurableObjectNamespace, rollup: NodeRollup): Promise<number> {
  const url = `${LOBBY_ORIGIN}${LOBBY_PATHS.rollup}`;
  return post(lobbyStub(lobbies, rollup.siteId), url, { [SITE_HEADER]: rollup.siteId }, rollup);
}

/** The lobby's picture now: `{seq, nodes, runs}` (lists past the cap poll this). */
export async function lobbyState(
  lobbies: DurableObjectNamespace,
  siteId: string,
): Promise<unknown> {
  const res = await lobbyStub(lobbies, siteId).fetch(`${LOBBY_ORIGIN}${LOBBY_PATHS.state}`, {
    headers: { [SITE_HEADER]: siteId },
  });
  return res.json();
}
