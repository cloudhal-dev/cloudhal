/**
 * What a room's batch sends everyone from its writes (RFC-0058 §4, §5, §6), in order: outside
 * writes' `changed` (C5), field changes now durable and the fields saved (C4a), page commits
 * (C4b), then the page proposals the room filed for agents (#627: `notice {code:
 * "proposal_filed", proposalId, by}`, so a person's list of the page's proposals is asked again
 * at once). Listeners never hear the notices: they hear notices by actor only.
 */
import type { LiveNoticeFrame } from "@cloudhal/core-contracts";
import { noticeFrame } from "@cloudhal/core-ts/live";
import { changedFrames } from "./live-room-external.ts";
import { fieldFrames } from "./live-room-field-set.ts";
import { pageFrames } from "./live-room-patch.ts";
import type { RoomWrites } from "./live-room-writes.ts";

/** The batch's `proposal_filed` notices for the room's people (#627). */
export function proposalFrames(writes: RoomWrites, nextSeq: () => number): LiveNoticeFrame[] {
  return writes.takeFiled().map((n) => noticeFrame(nextSeq(), n));
}

/** A frame of the batch, numbered. */
export type RoomFrame =
  | ReturnType<typeof changedFrames>[number]
  | ReturnType<typeof fieldFrames>[number]
  | ReturnType<typeof pageFrames>[number]
  | LiveNoticeFrame;

/** The batch's frames from the room's writes, for everyone in the room (see the module comment). */
export function roomFrames(writes: RoomWrites, nextSeq: () => number): RoomFrame[] {
  return [
    ...changedFrames(writes, nextSeq),
    ...fieldFrames(writes, nextSeq),
    ...pageFrames(writes, nextSeq),
    ...proposalFrames(writes, nextSeq),
  ];
}
