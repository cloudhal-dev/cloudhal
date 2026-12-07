/**
 * The admin Worker's phase B calls to the rooms (RFC-0058 §6, §9): one `POST /coord` per call,
 * its body always read or cancelled. A request that fails in flight (a workerd cluster forwarding
 * a moved object, where a call may fail once) is sent once more with the same `requestId`, which
 * the room answers as it did the first time.
 */
import type { CoordAnswer, CoordRequest } from "@cloudhal/core-ts/live";
import { roomStub } from "./live-client.ts";
import { ROOM_HEADER, ROOM_ORIGIN, ROOM_PATHS, type RoomRef, roomName } from "./live-protocol.ts";

/** The room answered, but not with an answer: sending again would not help. */
class RoomRefused extends Error {}

function isAnswer(body: unknown): body is CoordAnswer {
  if (typeof body !== "object" || body === null) return false;
  const b = body as Record<string, unknown>;
  return typeof b.status === "string" && Array.isArray(b.notices);
}

async function once(
  rooms: DurableObjectNamespace,
  ref: RoomRef,
  request: CoordRequest,
): Promise<CoordAnswer> {
  const res = await roomStub(rooms, ref).fetch(`${ROOM_ORIGIN}${ROOM_PATHS.coord}`, {
    method: "POST",
    headers: { [ROOM_HEADER]: roomName(ref), "content-type": "application/json" },
    body: JSON.stringify(request),
  });
  if (res.status !== 200) {
    await res.body?.cancel();
    throw new RoomRefused(`the room answered ${res.status}`);
  }
  const body: unknown = await res.json();
  if (!isAnswer(body)) throw new RoomRefused("the room answered no coordination");
  return body;
}

/** One room API request; throws when the room does not answer (the caller's budget decides). */
export async function coordRoom(
  rooms: DurableObjectNamespace,
  ref: RoomRef,
  request: CoordRequest,
): Promise<CoordAnswer> {
  try {
    return await once(rooms, ref, request);
  } catch (e) {
    if (e instanceof RoomRefused || request.requestId === undefined) throw e;
    return once(rooms, ref, request);
  }
}
