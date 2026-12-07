/**
 * One room write as every runtime's room takes it (RFC-0058 §6, §6a.3): the Durable Object's
 * `POST /write` and Node's in-process rooms both call `writeInRoom`, so the order of the checks is
 * the same everywhere.
 *
 * 1. A `requestId` the room answered before is answered the same (§9).
 * 2. A stopped run is refused (`run_stopped`) and shows nowhere.
 * 3. The call shows in presence (its touch rides along, §6a.8) and the caller's claims renew.
 * 4. A `claimId` the call names must be open and the caller's own.
 * 5. Someone else's exclusive claim over the call's locator refuses it (`conflict`, `claimed`).
 * 6. `landingOf` decides how it lands. Phase B4a applies every write; B4b calls `landWrite` there
 *    (proposals, run branches, preemption).
 * 7. The room's log applies it (`RoomWrites.write`), and the reply carries the caller's notices.
 */
import type { LiveActor, LiveLocator } from "@cloudhal/core-contracts";
import type {
  Coordination,
  Landing,
  PresenceRoom,
  RoomWriteAnswer,
  RoomWriteRequest,
} from "@cloudhal/core-ts/live";
import type { RoomWrites } from "./live-room-writes.ts";

export interface RoomSide {
  room: PresenceRoom;
  coord: Coordination;
  writes: RoomWrites;
  at: Pick<LiveLocator, "siteId" | "node">;
}

const refusal = (
  code: string,
  message: string,
  details?: Record<string, unknown>,
): RoomWriteAnswer => ({
  status: "refused",
  error: { code, message, ...(details ? { details } : {}) },
  notices: [],
});

/**
 * How the write lands (§6). The seam phase B4b fills with `landWrite` (who is present, the
 * claims, the run's size and budget); until then every write applies directly.
 */
export function landingOf(_side: RoomSide, _request: RoomWriteRequest): Landing {
  return { mode: "apply" };
}

const sameNode = (a: Pick<LiveLocator, "siteId" | "node">, b: LiveLocator) =>
  a.siteId === b.siteId && a.node.kind === b.node.kind && a.node.id === b.node.id;

function claimProblem(coord: Coordination, actor: LiveActor, claimId: string) {
  const claim = coord.book.get(claimId);
  if (!claim)
    return refusal(
      "not_found",
      `claim ${claimId} is not open on this node (it ended or expired); claim the scope again (claim) or write without claimId`,
    );
  if (claim.actor.id !== actor.id)
    return refusal("denied", `claim ${claimId} is someone else's; write under your own claim`);
  return undefined;
}

/** One write (see the module comment). Never throws for a refusal. */
export async function writeInRoom(
  side: RoomSide,
  request: RoomWriteRequest,
): Promise<RoomWriteAnswer> {
  const { room, coord, writes } = side;
  const { actor } = request;
  const seen = writes.answered(request.requestId);
  if (seen) return seen;
  const withNotices = (answer: RoomWriteAnswer): RoomWriteAnswer => ({
    ...answer,
    notices: [...answer.notices, ...coord.noticesFor(actor)],
  });
  if (!sameNode(side.at, request.at))
    return refusal("invalid", "this write names another node than the room's");
  if (coord.isStopped(actor.runId))
    return withNotices(
      refusal(
        "run_stopped",
        "a person stopped this run; it may not write here any more. Open a new run if you are asked to go on",
      ),
    );
  if (request.touch) room.touch(actor, request.at, request.touch.call, request.touch.run);
  coord.touch(actor);
  const claim = request.claimId ? claimProblem(coord, actor, request.claimId) : undefined;
  if (claim) return withNotices(claim);
  const check = coord.book.check(actor.id, [request.at]);
  if (!check.ok)
    return withNotices(
      refusal(
        "conflict",
        "someone else holds an exclusive claim over this part; wait for it (claim queues you) or work elsewhere",
        { code: check.code, issues: check.issues },
      ),
    );
  landingOf(side, request);
  return withNotices(await writes.write(request));
}
