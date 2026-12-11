/**
 * RFC-0058 §6, §6a's notices as data: `LiveNotice` (one variant per closed `code`, generated
 * from the live-frame contract's `$defs` since phase B4a). MCP replies carry these in
 * `notices[]`; a room wraps one in a `notice` frame. Server-written only, never prose.
 */
import type {
  LiveIssue,
  LiveNotice,
  LiveNoticeFrame,
  LiveRejectedFrame,
} from "@cloudhal/core-contracts";

export type {
  LiveClaimExpiredNotice,
  LiveClaimGrantedNotice,
  LiveDowngradedNotice,
  LiveFieldMovedNotice,
  LiveMergedLiveNotice,
  LiveNotice,
  LivePreemptedNotice,
  LiveProposalFiledNotice,
  LiveRunStoppedNotice,
  LiveSaveRefusedNotice,
  LiveSlowDownNotice,
  LiveTakenOverNotice,
} from "@cloudhal/core-contracts";

/** An array of at least one (the contract's `minItems: 1`). */
export type NonEmpty<T> = [T, ...T[]];

/** `items` as a non-empty array; an empty one is a bug in the caller. */
export function nonEmpty<T>(items: readonly T[]): NonEmpty<T> {
  const [first, ...rest] = items;
  if (first === undefined) throw new Error("expected at least one item");
  return [first, ...rest];
}

/** A notice for one actor: the room sends it on their stream, MCP in their next reply. */
export interface AddressedNotice {
  actorId: string;
  notice: LiveNotice;
}

/** A notice in a frame's envelope. */
export const noticeFrame = (seq: number, notice: LiveNotice): LiveNoticeFrame => ({
  schemaVersion: 1,
  kind: "notice",
  seq,
  ...notice,
});

/** A `rejected` frame for the client's last operation (at most 100 issues, the contract's cap). */
export const rejectedFrame = (
  seq: number,
  code: string,
  issues: readonly LiveIssue[],
): LiveRejectedFrame => ({
  schemaVersion: 1,
  kind: "rejected",
  seq,
  code,
  issues: issues.slice(0, 100),
});
