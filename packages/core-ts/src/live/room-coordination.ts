/**
 * What every runtime's room does with phase B's requests (RFC-0058 §6): the Durable Object and
 * Node's in-process rooms both hold a `PresenceRoom` and a `Coordination` and join them here, so
 * the rules are the same on both.
 */
import type { LiveLocator } from "@cloudhal/core-contracts";
import type { Coordination, FrameSender } from "./coordination.ts";
import type { CoordAnswer, CoordRequest } from "./coordination-types.ts";
import { runTree } from "./coordination-types.ts";
import type { LiveClaimClientFrame } from "./frames.ts";
import type { PresenceRoom } from "./presence-room.ts";

/**
 * One room API request. An agent's call shows in presence in the same request (§6a.8), unless
 * its run was stopped here; a `view` answer carries the room's presence.
 */
export function applyInRoom(
  room: PresenceRoom,
  coord: Coordination,
  node: Pick<LiveLocator, "siteId" | "node">,
  request: CoordRequest,
): CoordAnswer {
  const { actor, touch } = request;
  if (request.op === "stop") {
    // Stop reaches the runs' children this room knows of, and everyone present hears it.
    return { ...stopInRoom(room, coord, actor, request.runIds), notices: [] };
  }
  if (touch && !coord.isStopped(actor.runId)) {
    const at = { siteId: node.siteId, node: { kind: node.node.kind, id: node.node.id } };
    room.touch(actor, at, touch.call, touch.run);
  }
  const answer = coord.apply(request);
  if (request.op !== "view") return answer;
  return { ...answer, room: { seq: room.seq, presence: room.presence(), runs: room.runs() } };
}

/** A person's claim frame, with what the room knows around it (its runs, its presence). */
export function receiveInRoom(
  room: PresenceRoom,
  coord: Coordination,
  sender: FrameSender,
  frame: LiveClaimClientFrame,
) {
  return coord.receive(sender, frame, { runs: room.runs(), presence: room.presence() });
}

/**
 * Stop from the server (`LiveRooms.stop`): the runs given and every child run this room knows of
 * (the server's tree may miss a run only the room has seen), told to everyone present.
 */
export function stopInRoom(
  room: PresenceRoom,
  coord: Coordination,
  by: CoordRequest["actor"],
  runIds: readonly string[],
) {
  const all = [...new Set(runIds.flatMap((id) => runTree(id, room.runs())))];
  return coord.stop(by, all, room.presence());
}
