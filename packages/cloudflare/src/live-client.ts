/**
 * The admin Worker's calls to the live Durable Objects (RFC-0058 §2), in the shape the `/live`
 * routes and the MCP server's touches use (phase A5). Each is a `fetch()` (forwarded by a workerd
 * cluster when the object moved, where a JS RPC call may fail once, §9), names its object in a
 * header (workerd#9017), and reads or cancels the response body, because an unread body holds up
 * a workerd handoff.
 */
import type { LiveActor } from "@cloudhal/core-contracts";
import type { LiveRun, NodeRollup } from "@cloudhal/core-ts/live";
import {
  ACCESS_HEADER,
  ACTOR_HEADER,
  type BuildBody,
  encodeActor,
  type LiveAccess,
  LOBBY_ORIGIN,
  LOBBY_PATHS,
  ROOM_HEADER,
  ROOM_ORIGIN,
  ROOM_PATHS,
  type RoomRef,
  roomName,
  SITE_HEADER,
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

/**
 * Forwards a person's WebSocket upgrade to the room, with the actor the Worker authenticated.
 * The answer (101, or a refusal) goes back to the client as it is.
 */
export function connectRoom(
  rooms: DurableObjectNamespace,
  ref: RoomRef,
  join: { actor: LiveActor; access: LiveAccess },
): Promise<Response> {
  return roomStub(rooms, ref).fetch(`${ROOM_ORIGIN}${ROOM_PATHS.connect}`, {
    headers: {
      upgrade: "websocket",
      ...roomHeaders(ref),
      [ACTOR_HEADER]: encodeActor(join.actor),
      [ACCESS_HEADER]: join.access,
    },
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
export async function touchRoom(rooms: DurableObjectNamespace, touch: TouchBody): Promise<boolean> {
  const ref: RoomRef = {
    siteId: touch.at.siteId,
    kind: touch.at.node.kind,
    nodeId: touch.at.node.id,
  };
  const url = `${ROOM_ORIGIN}${ROOM_PATHS.touch}`;
  const sent = post(roomStub(rooms, ref), url, roomHeaders(ref), touch).then(
    (status) => status === 204,
    () => false,
  );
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

/** Forwards a list's WebSocket upgrade to the site's lobby. */
export function connectLobby(
  lobbies: DurableObjectNamespace,
  siteId: string,
  actor: LiveActor,
): Promise<Response> {
  return lobbyStub(lobbies, siteId).fetch(`${LOBBY_ORIGIN}${LOBBY_PATHS.connect}`, {
    headers: { upgrade: "websocket", [SITE_HEADER]: siteId, [ACTOR_HEADER]: encodeActor(actor) },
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
