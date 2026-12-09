/**
 * The admin Worker's room writes (RFC-0058 §6a.3, §9; phase B4a): one `POST /write` per agent
 * write, its body always read or cancelled. A request that fails in flight (a workerd cluster
 * forwarding a moved object, where a call may fail once) is sent once more with the same
 * `requestId`, which the room answers as it did the first time: a write is never applied twice.
 *
 * Phase C4b: a person's whole-page save is one `POST /save` (`saveRoom`), sent once: it has no
 * `requestId`, and a caller whose save the room did not answer writes to the store instead.
 *
 * Phase C5: a write outside the room is one `POST /yield` before it (`yieldRoom`) and one
 * `POST /external` after its commit (`externalRoom`), each sent once; the store's observer bounds
 * them and goes on without an answer.
 *
 * Phase D4: an agent's read of a live body is one `GET /body` (`readBodyRoom`), sent once; the
 * MCP server bounds it and reads the store without an answer.
 */
import type { RoomWriteAnswer, RoomWriteRequest } from "@cloudhal/core-ts/live";
import { type LiveBodyRead, parseLiveBodyRead } from "@cloudhal/mcp-server/live-room";
import type {
  ExternalAnswer,
  ExternalChange,
  PageSaveAnswer,
  PageSaveRequest,
  YieldAnswer,
  YieldRequest,
} from "@cloudhal/mcp-server/tools";
import { roomStub } from "./live-client.ts";
import { ROOM_HEADER, ROOM_ORIGIN, ROOM_PATHS, type RoomRef, roomName } from "./live-protocol.ts";

/** The room answered, but not with an answer: sending again would not help. */
class RoomRefused extends Error {}

function isAnswer(body: unknown): body is RoomWriteAnswer {
  if (typeof body !== "object" || body === null) return false;
  const b = body as Record<string, unknown>;
  return (
    (b.status === "applied" || b.status === "proposed" || b.status === "refused") &&
    Array.isArray(b.notices)
  );
}

async function once(
  rooms: DurableObjectNamespace,
  ref: RoomRef,
  request: RoomWriteRequest,
): Promise<RoomWriteAnswer> {
  const res = await roomStub(rooms, ref).fetch(`${ROOM_ORIGIN}${ROOM_PATHS.write}`, {
    method: "POST",
    headers: { [ROOM_HEADER]: roomName(ref), "content-type": "application/json" },
    body: JSON.stringify(request),
  });
  if (res.status !== 200) {
    await res.body?.cancel();
    throw new RoomRefused(`the room answered ${res.status}`);
  }
  const body: unknown = await res.json();
  if (!isAnswer(body)) throw new RoomRefused("the room answered no write");
  return body;
}

/** One room write; throws when the room does not answer (the MCP server's budget decides). */
export async function writeRoom(
  rooms: DurableObjectNamespace,
  ref: RoomRef,
  request: RoomWriteRequest,
): Promise<RoomWriteAnswer> {
  try {
    return await once(rooms, ref, request);
  } catch (e) {
    if (e instanceof RoomRefused) throw e;
    return once(rooms, ref, request);
  }
}

const SAVE_STATUSES = new Set(["saved", "store", "refused", "unavailable"]);

/** A person's whole-page save in the page's room (C4b); throws when the room does not answer. */
export async function saveRoom(
  rooms: DurableObjectNamespace,
  ref: RoomRef,
  request: PageSaveRequest,
): Promise<PageSaveAnswer> {
  const res = await roomStub(rooms, ref).fetch(`${ROOM_ORIGIN}${ROOM_PATHS.save}`, {
    method: "POST",
    headers: { [ROOM_HEADER]: roomName(ref), "content-type": "application/json" },
    body: JSON.stringify(request),
  });
  if (res.status !== 200) {
    await res.body?.cancel();
    throw new RoomRefused(`the room answered ${res.status}`);
  }
  const body = (await res.json()) as { status?: unknown };
  if (typeof body?.status !== "string" || !SAVE_STATUSES.has(body.status))
    throw new RoomRefused("the room answered no save");
  return body as PageSaveAnswer;
}

/** One JSON request to the room, its 200 answer's body; throws on anything else. */
async function postRoom(
  rooms: DurableObjectNamespace,
  ref: RoomRef,
  path: string,
  body: unknown,
): Promise<Record<string, unknown>> {
  const res = await roomStub(rooms, ref).fetch(`${ROOM_ORIGIN}${path}`, {
    method: "POST",
    headers: { [ROOM_HEADER]: roomName(ref), "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (res.status !== 200) {
    await res.body?.cancel();
    throw new RoomRefused(`the room answered ${res.status}`);
  }
  const answer: unknown = await res.json();
  if (typeof answer !== "object" || answer === null) throw new RoomRefused("no answer");
  return answer as Record<string, unknown>;
}

/** C5: a write outside the node's room committed; the room's notices for the writer. */
export async function externalRoom(
  rooms: DurableObjectNamespace,
  ref: RoomRef,
  change: ExternalChange,
): Promise<ExternalAnswer> {
  const body = await postRoom(rooms, ref, ROOM_PATHS.external, change);
  if (typeof body.live !== "boolean" || !Array.isArray(body.notices))
    throw new RoomRefused("the room answered no fold");
  return body as unknown as ExternalAnswer;
}

/** C5: a write outside the node's room is about to commit; the room checkpoints first if it must. */
export async function yieldRoom(
  rooms: DurableObjectNamespace,
  ref: RoomRef,
  request: YieldRequest,
): Promise<YieldAnswer> {
  const body = await postRoom(rooms, ref, ROOM_PATHS.yield, request);
  if (typeof body.live !== "boolean" || typeof body.checkpointed !== "boolean")
    throw new RoomRefused("the room answered no yield");
  return body as unknown as YieldAnswer;
}

/** D4: the entry's body as an agent reads it while it is live in its room (else `undefined`). */
export async function readBodyRoom(
  rooms: DurableObjectNamespace,
  ref: RoomRef,
): Promise<LiveBodyRead | undefined> {
  const res = await roomStub(rooms, ref).fetch(`${ROOM_ORIGIN}${ROOM_PATHS.body}`, {
    headers: { [ROOM_HEADER]: roomName(ref) },
  });
  if (res.status !== 200) {
    await res.body?.cancel();
    throw new RoomRefused(`the room answered ${res.status}`);
  }
  return parseLiveBodyRead(await res.json());
}
