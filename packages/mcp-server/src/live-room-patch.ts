/**
 * People's page patches in a room (RFC-0058 §4, phase C4b), as every runtime's room takes them:
 * the `WorkspaceRoom` Durable Object and Node's in-process rooms both call these, so the order of
 * the checks and the frames are the same everywhere.
 *
 * A `patch` frame:
 * 1. is taken only from an edit connection on a site at `coordination` (`takesFieldSets`: the
 *    join's edit access is the policy); anything else is ignored, as viewers' frames are. Pages
 *    need full `content:write`: a sender with an own grant (#619, articles only) is refused
 *    `not_own` and rejoins;
 * 2. resent with a `batchId` the room has answered, gets that answer again (§9): the commit's
 *    `pagePatched` (once durable; nothing while it waits) or the refusal, and is not applied twice;
 * 3. spends one token per op from §10's human write limit of the connection: over it the sender is
 *    told `notice {code: "slow_down", retryAfterMs}` and nothing is applied;
 * 4. is refused with `rejected {code: "claimed"}` under someone else's exclusive claim on the page
 *    or the part every op lies under;
 * 5. goes to the room's page in people's lane (`RoomWrites.pages.patch`), under the person's actor
 *    and their `forms:write`: applied (the `pagePatched` goes to everyone, the sender included,
 *    in a batch once durable), or `rejected {code, issues[{pointer}]}` to the sender only —
 *    `structure_changed` when a section or component it reaches into was removed or moved since
 *    its `rev`, `resync` when its `rev` is too old, the store's code (`catalog_unsupported`,
 *    `missing_scope` for a Form without `forms:write`, `captions_missing`, …) when the per-op
 *    checks refuse it — or `room_unavailable` when the page could not be loaded.
 */
import type {
  LiveNoticeFrame,
  LivePagePatchedFrame,
  LivePatchFrame,
  LiveRejectedFrame,
} from "@cloudhal/core-contracts";
import { noticeFrame, PERSON_OPS_BURST, rejectedFrame } from "@cloudhal/core-ts/live";
import type { PatchOp } from "@cloudhal/core-ts/surfaces";
import { commonPointer } from "./live-locator.ts";
import type { RoomSide } from "./live-room-apply.ts";
import { type FieldSender, takesFieldSets } from "./live-room-field-set.ts";
import { ownRejected } from "./live-room-own.ts";
import type { BatchAnswer, PagePatched } from "./live-room-pages.ts";
import type { RoomWrites } from "./live-room-writes.ts";

/** What the sender alone is told about its patch, if anything. */
export type PatchReply = LiveNoticeFrame | LiveRejectedFrame | LivePagePatchedFrame;

const numbered = (frame: PagePatched, nextSeq: () => number): LivePagePatchedFrame => ({
  ...frame,
  seq: nextSeq(),
});

/** A remembered answer to a resent batch. */
function again(answer: BatchAnswer, nextSeq: () => number): PatchReply | undefined {
  if (answer.status === "applied") return numbered(answer.frame, nextSeq);
  if (answer.status === "rejected") return rejectedFrame(nextSeq(), answer.code, answer.issues);
  return undefined;
}

/** One `patch` (see the module comment); `undefined` when the sender is told nothing now. */
export async function patchInRoom(
  side: RoomSide,
  sender: FieldSender & { formsWrite: boolean },
  frame: LivePatchFrame,
): Promise<PatchReply | undefined> {
  if (!takesFieldSets(sender)) return undefined;
  if (sender.own) return ownRejected(side.room.nextSeq(), "not_own");
  const { room, coord, writes } = side;
  const { actor, connId } = sender;
  const nextSeq = () => room.nextSeq();
  const seen = writes.pages.answered(actor.id, frame.batchId);
  if (seen) return again(seen, nextSeq);
  const spent = writes.desk.buckets.spend(
    actor,
    Math.min(frame.ops.length, PERSON_OPS_BURST),
    connId,
  );
  if (!spent.ok) return noticeFrame(nextSeq(), spent.notice);
  coord.touch(actor);
  const pointer = commonPointer(frame.ops);
  const at = { ...side.at, node: { ...side.at.node }, ...(pointer ? { pointer } : {}) };
  const check = coord.book.check(actor.id, [at]);
  if (!check.ok) return rejectedFrame(nextSeq(), check.code, check.issues);
  const answer = await writes.pages.patch({
    rev: frame.rev,
    ops: frame.ops as readonly PatchOp[],
    actor,
    clientId: frame.clientId,
    batchId: frame.batchId,
    formsWrite: sender.formsWrite,
  });
  switch (answer.status) {
    case "rejected":
      return rejectedFrame(nextSeq(), answer.code, answer.issues);
    case "duplicate":
      return again(answer.answer, nextSeq);
    case "unavailable":
      return rejectedFrame(nextSeq(), "room_unavailable", [{ code: "room_unavailable" }]);
    default:
      return undefined;
  }
}

/** The batch's page frames for everyone: commits now durable, as `pagePatched` in order. */
export function pageFrames(writes: RoomWrites, nextSeq: () => number): LivePagePatchedFrame[] {
  return writes.pages.take().map((frame) => numbered(frame, nextSeq));
}

/**
 * For a tab that just got its `welcome` (whose `version` is the draft's): what the draft changed
 * since the last checkpoint, as one `pagePatched` at that version.
 */
export function unsavedPageFrames(
  writes: RoomWrites,
  nextSeq: () => number,
): LivePagePatchedFrame[] {
  return writes.pages.unsaved().map((frame) => numbered(frame, nextSeq));
}
