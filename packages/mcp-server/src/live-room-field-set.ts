/**
 * People's live fields in a room (RFC-0058 §4, phase C4a), as every runtime's room takes them: the
 * `WorkspaceRoom` Durable Object and Node's in-process rooms both call these, so the order of the
 * checks and the frames are the same everywhere.
 *
 * A `fieldSet` frame:
 * 1. is taken only from an edit connection (the join's `content:write`, or an own grant on the
 *    person's article, #619) on a site at `coordination`; anything else is ignored, as viewers'
 *    frames are, and below `coordination` Studio saves fields over REST;
 * 2. spends from §10's human write limit of the connection (30 ops/s, bursts of 100): over it the
 *    sender is told `notice {code: "slow_down", retryAfterMs}` and nothing is set;
 * 3. is refused with `rejected {code: "claimed"}` under someone else's exclusive claim on the field;
 * 4. goes to the room's register in people's lane (`RoomWrites.setField`), under the person's
 *    actor: applied (the `fieldDelta` follows in a batch, once durable), unchanged (nothing),
 *    moved (`notice field_moved` with the current value, to the sender only), refused (`rejected`
 *    with the issues), `rejected {code: "room_unavailable"}` when the node could not be loaded, or,
 *    under an own grant the article no longer meets, `rejected {code: "not_own" | "draft_only"}`
 *    and the connection rejoins (`live-room-own.ts`, checked as the set applies).
 *
 * The batch (`fieldFrames`) carries the changes as `fieldDelta` frames, then the fields a
 * checkpoint saved as `notice {code: "saved", fields}`: a field is saved once a checkpoint holding
 * its last change landed, so a tab shows *Saved* when it got `saved` for each field it set after
 * that field's last `fieldDelta`. A joining tab gets the room's unsaved values as a `fieldDelta`
 * right after its `welcome` (`unsavedFrames`), which has no place for them.
 */
import type {
  LiveActor,
  LiveFieldChange,
  LiveFieldDeltaFrame,
  LiveFieldPath,
  LiveFieldSetFrame,
  LiveNoticeFrame,
  LiveRejectedFrame,
} from "@cloudhal/core-contracts";
import {
  FIELD_ITEMS,
  type LiveAccess,
  type LiveOwnGrant,
  nonEmpty,
  noticeFrame,
  rejectedFrame,
} from "@cloudhal/core-ts/live";
import type { RoomSide } from "./live-room-apply.ts";
import { ownRejected } from "./live-room-own.ts";
import type { RoomWrites } from "./live-room-writes.ts";

/** Who sent a `fieldSet`, as the room's join says. */
export interface FieldSender {
  actor: LiveActor;
  connId: string;
  access: LiveAccess;
  /** The site was at `coordination` when they joined. */
  coordination: boolean;
  /** Edit access only because the article is theirs (#619): every write is checked against it. */
  own?: LiveOwnGrant | undefined;
}

/** What the sender alone is told about its set, if anything. */
export type FieldSetReply = LiveNoticeFrame | LiveRejectedFrame;

/** True when the room takes field sets from this connection (otherwise they are ignored). */
export const takesFieldSets = (sender: Pick<FieldSender, "access" | "coordination">): boolean =>
  sender.access === "edit" && sender.coordination;

/** One `fieldSet` (see the module comment); `undefined` when the sender is told nothing. */
export async function fieldSetInRoom(
  side: RoomSide,
  sender: FieldSender,
  frame: LiveFieldSetFrame,
): Promise<FieldSetReply | undefined> {
  if (!takesFieldSets(sender)) return undefined;
  const { room, coord, writes } = side;
  const { actor, connId } = sender;
  const spent = writes.desk.buckets.spend(actor, 1, connId);
  if (!spent.ok) return noticeFrame(room.nextSeq(), spent.notice);
  coord.touch(actor);
  const at = { ...side.at, node: { ...side.at.node }, field: frame.field };
  const check = coord.book.check(actor.id, [at]);
  if (!check.ok) return rejectedFrame(room.nextSeq(), check.code, check.issues);
  const answer = await writes.setField({
    field: frame.field,
    value: frame.value,
    baseHash: frame.baseHash,
    actor,
    own: sender.own,
  });
  switch (answer.status) {
    case "moved":
      return noticeFrame(room.nextSeq(), answer.notice);
    case "refused":
      return rejectedFrame(room.nextSeq(), answer.code, answer.issues);
    case "unavailable":
      return rejectedFrame(room.nextSeq(), "room_unavailable", [
        { code: "room_unavailable", field: frame.field },
      ]);
    case "not_own":
      return ownRejected(room.nextSeq(), answer.code);
    default:
      return undefined;
  }
}

function chunks<T>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += FIELD_ITEMS) out.push(items.slice(i, i + FIELD_ITEMS));
  return out;
}

const deltaFrames = (
  changes: readonly LiveFieldChange[],
  nextSeq: () => number,
): LiveFieldDeltaFrame[] =>
  chunks(changes).map((fields) => ({
    schemaVersion: 1,
    kind: "fieldDelta",
    seq: nextSeq(),
    fields: nonEmpty(fields),
  }));

const savedFrames = (saved: readonly LiveFieldPath[], nextSeq: () => number): LiveNoticeFrame[] =>
  chunks(saved).map((fields) => ({
    schemaVersion: 1,
    kind: "notice",
    seq: nextSeq(),
    code: "saved",
    fields: nonEmpty(fields),
  }));

/** The batch's field frames for everyone: changes now durable, then the fields saved. */
export function fieldFrames(
  writes: RoomWrites,
  nextSeq: () => number,
): (LiveFieldDeltaFrame | LiveNoticeFrame)[] {
  const { changes, saved } = writes.takeFields();
  return [...deltaFrames(changes, nextSeq), ...savedFrames(saved, nextSeq)];
}

/** For a tab that just got its `welcome`: the room's values not in the store yet (§4's rejoin). */
export function unsavedFrames(writes: RoomWrites, nextSeq: () => number): LiveFieldDeltaFrame[] {
  return deltaFrames(writes.unsavedFields(), nextSeq);
}
