/**
 * The `WorkspaceRoom`'s side of writes outside it (RFC-0058 §5, phase C5): the admin Worker's
 * store calls `POST /yield` before such a write and `POST /external` after its commit
 * (`live-write-client.ts`). Both come from the deployment's own store, never from a client.
 *
 * - `/yield` asks only a room that holds writes (no room is opened for it): `live` when it holds
 *   the node or someone is in it; `checkpointed` when it wrote its unsaved ops first.
 * - `/external` opens the room's writes (they read the node only if the room had loaded it) and
 *   folds the write in; its `changed` frame goes out first in the next batch (`changedFrames`).
 * - `GET /body` (D4) is the other way round, an agent's read: the body as the room holds it while
 *   people edit it live, or `null` (no room is opened for it).
 */
import {
  externalInRoom,
  parseExternal,
  parseYield,
  type RoomWrites,
} from "@cloudhal/mcp-server/live-room";
import type { LiveNode } from "@cloudhal/mcp-server/tools";
import { problem, readJson } from "./live-sockets.ts";

/** A page room's node with its body: the size a write may have (as a build event's). */
const MAX_YIELD_BODY = 8 * 1024 * 1024;
const MAX_EXTERNAL_BODY = 4 * 1024;

/** What a handler reads of the room. */
export interface OutsideRoom {
  at: { siteId: string; node: LiveNode };
  /** People or listening agents are in the room. */
  present: boolean;
  /** The room's writes if open. */
  writes: RoomWrites | undefined;
  /** Opens them (nothing without a store). */
  open(): RoomWrites | undefined;
}

export type OutsideHandler = (request: Request, room: OutsideRoom) => Promise<Response>;

/** `POST /external` (see the module comment). */
export const externalRequest: OutsideHandler = async (request, room) => {
  const change = parseExternal(await readJson(request, MAX_EXTERNAL_BODY));
  if (!change) return problem(400, "external_invalid");
  const writes = room.open();
  if (!writes) return Response.json({ live: false, notices: [] });
  const answer = await externalInRoom({ writes, at: room.at, present: room.present, change });
  return Response.json(answer);
};

/** `POST /yield` (see the module comment). */
export const yieldRequest: OutsideHandler = async (request, room) => {
  const text = await request.text();
  if (text.length > MAX_YIELD_BODY) return problem(413, "yield_too_large");
  let parsed: ReturnType<typeof parseYield>;
  try {
    parsed = parseYield(JSON.parse(text));
  } catch {
    parsed = undefined;
  }
  if (!parsed) return problem(400, "yield_invalid");
  const answer = (await room.writes?.external.yieldTo(parsed)) ?? {
    live: false,
    checkpointed: false,
  };
  return Response.json({ ...answer, live: answer.live || room.present });
};

/** `GET /body` (see the module comment). */
export const bodyRead: OutsideHandler = async (_request, room) =>
  Response.json({ read: (await room.writes?.body.read()) ?? null });
