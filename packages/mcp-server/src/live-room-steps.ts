/**
 * People's body steps in a room (RFC-0058 §4, phase D3), as every runtime's room takes them: the
 * `WorkspaceRoom` Durable Object and Node's in-process rooms both call these, so the order of the
 * checks and the frames are the same everywhere.
 *
 * A `steps` frame:
 * 1. is taken only from an edit connection (the join's `content:write`, or an own grant on the
 *    person's article, #619) in an entry's room on a site at `bodies` (`takesSteps`); anything
 *    else is ignored, as viewers' frames are, and Studio saves the body over REST;
 * 2. spends one token per step from §10's human write limit of the connection: over it the sender
 *    is told `notice {code: "slow_down", retryAfterMs}` and nothing is applied;
 * 3. goes to the room's body in people's lane (`RoomWrites.body`), under the person's actor, their
 *    `forms:write` and the room's claims: committed (the sender gets `accepted`, everyone else
 *    `bodySteps`, in the room's next batch; a refused suffix is in the sender's `accepted`),
 *    `rejected {code: "resync"}` when its version is behind what the room keeps or ahead of it, or
 *    `rejected {code: "room_unavailable"}` when the room holds no live body (over the block cap,
 *    not markdown, or not loaded), or, under an own grant the article no longer meets, `rejected
 *    {code: "not_own" | "draft_only"}` with nothing applied, and the connection rejoins.
 *
 * A `welcome` carries the body (`bodyHello`): the version, and the document unless the client's
 * `bodyVersion` is one the room can catch it up from, with `bodySteps` right after the `welcome`.
 * The sender's `accepted` and everyone else's `bodySteps` of one batch share a `seq`: they reach
 * different connections, so no one sees a gap.
 */
import type {
  LiveFrame,
  LiveHelloFrame,
  LiveNoticeFrame,
  LiveRejectedFrame,
  LiveStepsFrame,
  LiveWelcomeBody,
} from "@cloudhal/core-contracts";
import { noticeFrame, PERSON_OPS_BURST, rejectedFrame } from "@cloudhal/core-ts/live";
import type { RoomSide } from "./live-room-apply.ts";
import type { NumberedBodyFrame } from "./live-room-body-frames.ts";
import { type FieldSender, takesFieldSets } from "./live-room-field-set.ts";
import { ownRejected } from "./live-room-own.ts";
import type { RoomWrites } from "./live-room-writes.ts";

/** Who sent `steps`, as the room's join says. */
export interface StepsSender extends FieldSender {
  formsWrite: boolean;
  /** The site was at `bodies` when they joined. */
  bodies: boolean;
}

/** What the sender alone is told now, if anything (`accepted` goes out with the batch). */
export type StepsReply = LiveNoticeFrame | LiveRejectedFrame;

/** True when the room takes body steps from this connection (otherwise they are ignored). */
export const takesSteps = (
  sender: Pick<StepsSender, "access" | "coordination" | "bodies">,
): boolean => takesFieldSets(sender) && sender.bodies;

/** One `steps` frame (see the module comment); `undefined` when the sender is told nothing now. */
export async function stepsInRoom(
  side: RoomSide,
  sender: StepsSender,
  frame: LiveStepsFrame,
): Promise<StepsReply | undefined> {
  if (!takesSteps(sender) || side.at.node.kind !== "entry") return undefined;
  const { room, coord, writes } = side;
  const { actor, connId } = sender;
  const nextSeq = () => room.nextSeq();
  const n = Math.max(1, Math.min(frame.steps.length, PERSON_OPS_BURST));
  const spent = writes.desk.buckets.spend(actor, n, connId);
  if (!spent.ok) return noticeFrame(nextSeq(), spent.notice);
  coord.touch(actor);
  const answer = await writes.body.receive({
    frame,
    actor,
    connId,
    formsWrite: sender.formsWrite,
    own: sender.own,
    claimed: (ids) =>
      !coord.book.check(
        actor.id,
        ids.map((block) => ({ ...side.at, field: "body", block })),
      ).ok,
  });
  if (answer.status === "resync") return rejectedFrame(nextSeq(), "resync", [{ code: "resync" }]);
  if (answer.status === "unavailable")
    return rejectedFrame(nextSeq(), "room_unavailable", [{ code: "room_unavailable" }]);
  if (answer.status === "not_own") return ownRejected(nextSeq(), answer.code);
  return undefined;
}

/**
 * An editor joined an entry's room: its body is loaded and made live (`RoomBody.ready`); false
 * when it stays on REST saves.
 */
export function readyBody(
  writes: RoomWrites,
  sender: Pick<StepsSender, "access" | "coordination" | "bodies">,
): Promise<boolean> {
  return takesSteps(sender) ? writes.body.ready() : Promise.resolve(false);
}

/**
 * The batch's body frames, numbered, each with who gets it (`to` one connection, or everyone but
 * `except`): an `accepted` and the `bodySteps` after it for the others share one `seq`.
 */
export function bodyFrames(writes: RoomWrites, nextSeq: () => number): NumberedBodyFrame[] {
  const out: NumberedBodyFrame[] = [];
  let last: NumberedBodyFrame | undefined;
  for (const routed of writes.body.take()) {
    const pair = last?.to !== undefined && routed.except === last.to;
    const seq = pair && last ? last.frame.seq : nextSeq();
    const numbered = { ...routed, frame: { ...routed.frame, seq } } as NumberedBodyFrame;
    out.push(numbered);
    last = pair ? undefined : numbered;
  }
  return out;
}

/** Whether connection `connId` gets a routed frame. */
export const bodyFrameReaches = (routed: NumberedBodyFrame, connId: string): boolean =>
  (routed.to === undefined || routed.to === connId) && routed.except !== connId;

/**
 * A client's `hello` in an entry's room at `bodies`: the `welcome`'s `body` and the `bodySteps`
 * that follow it, numbered. Nothing while the room holds no live body.
 */
export function bodyHello(
  writes: RoomWrites,
  hello: LiveHelloFrame,
  nextSeq: () => number,
): { body?: LiveWelcomeBody; frames: LiveFrame[] } {
  const { body, frames } = writes.body.hello(hello);
  return {
    ...(body ? { body } : {}),
    frames: frames.map((frame) => ({ ...frame, seq: nextSeq() }) as LiveFrame),
  };
}
