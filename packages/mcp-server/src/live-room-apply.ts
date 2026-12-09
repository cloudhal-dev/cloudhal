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
 * 6. Fairness (§6a.7, B4b): an agent past `live.maxAgents` for its principal on this node is
 *    refused (`too_many_agents`); an actor over its budget goes on, and its reply carries
 *    `slow_down {retryAfterMs}`.
 * 7. The room plans the write (`RoomWrites.write`) and `landingOf`'s judge decides how it lands
 *    (`landWrite`, B4b): applied to the log; a proposal or the run's branch (bodies, and pages
 *    since C3); or held back (fields, which take no proposals) and refused with the reason. A
 *    downgrade's reply carries `downgraded_to_proposal {reason, holders}`.
 * 8. The reply carries the caller's notices (its mailbox: `preempted`, `claim_granted`,
 *    `claim_expired`, `run_stopped`, `taken_over`, `save_refused`), and the run's tally counts
 *    what landed.
 */
import type { LiveActor, LiveLocator } from "@cloudhal/core-contracts";
import type {
  Coordination,
  LiveNotice,
  PresenceRoom,
  RoomWriteAnswer,
  RoomWriteRequest,
} from "@cloudhal/core-ts/live";
import { type Lander, landerFor, type Verdict } from "./live-landing.ts";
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
 * How the write lands (§6): the judge `RoomWrites` asks once the write is planned, with who is
 * present, the claims, the entry's owner, the ops waiting for a checkpoint, the run's size and
 * budget (`live-landing.ts`). It remembers its verdict, so the room's tally can count what landed.
 */
export function landingOf(
  side: RoomSide,
  request: RoomWriteRequest,
): Lander & { verdict?: Verdict } {
  const judge = landerFor(request, {
    room: side.room,
    claims: () => side.coord.book.claims(),
    desk: side.writes.desk,
    unflushed: () => side.writes.pendingActors(),
  });
  const lander: Lander & { verdict?: Verdict } = (before, after, blocks) => {
    lander.verdict = judge(before, after, blocks);
    return lander.verdict;
  };
  return lander;
}

/** Operations a call carries (what it spends from its bucket). */
const opsOf = (request: RoomWriteRequest): number =>
  Array.isArray(request.args.ops) ? request.args.ops.length : 1;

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
  const admitted = writes.desk.admit(actor, {
    ops: opsOf(request),
    ...(request.maxAgents !== undefined ? { maxAgents: request.maxAgents } : {}),
    present: new Set(room.presence().map((p) => p.actor.id)),
  });
  if (!admitted.ok)
    return withNotices(
      refusal(
        "too_many_agents",
        "your principal already runs the most agents this site allows on this node (live.maxAgents); finish or close another agent's run first",
      ),
    );
  const lander = landingOf(side, request);
  const answer = await writes.write(request, lander);
  const verdict = lander.verdict;
  if (verdict && answer.status !== "refused")
    writes.desk.landed(verdict.write, verdict.route, verdict.sections);
  const slow: LiveNotice[] = admitted.notices;
  return withNotices({ ...answer, notices: [...slow, ...answer.notices] });
}
