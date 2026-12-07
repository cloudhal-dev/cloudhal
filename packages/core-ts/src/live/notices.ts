/**
 * RFC-0058 §6, §6a's notices as data: `LiveNotice` (common `$defs`, one variant per closed
 * `code`) is no root schema, so its TypeScript shape lives here. MCP replies carry these in
 * `notices[]`; a room wraps one in a `notice` frame. Server-written only, never prose.
 */
import type {
  LiveActor,
  LiveDowngradeReason,
  LiveIssue,
  LiveNoticeFrame,
  LiveRejectedFrame,
} from "@cloudhal/core-contracts";

/** An array of at least one (the contract's `minItems: 1`). */
export type NonEmpty<T> = [T, ...T[]];

/** `items` as a non-empty array; an empty one is a bug in the caller. */
export function nonEmpty<T>(items: readonly T[]): NonEmpty<T> {
  const [first, ...rest] = items;
  if (first === undefined) throw new Error("expected at least one item");
  return [first, ...rest];
}

export interface LivePreemptedNotice {
  code: "preempted";
  claimId: string;
  blocks: NonEmpty<string>;
  by: LiveActor;
}
export interface LiveClaimGrantedNotice {
  code: "claim_granted";
  claimId: string;
}
export interface LiveSlowDownNotice {
  code: "slow_down";
  retryAfterMs: number;
}
export interface LiveDowngradedNotice {
  code: "downgraded_to_proposal";
  reason: LiveDowngradeReason;
  holders: NonEmpty<LiveActor>;
}
export interface LiveRunStoppedNotice {
  code: "run_stopped";
  runId: string;
  by?: LiveActor;
}
/** An editor or above took the claim over (§6); `by` holds its scope now. */
export interface LiveTakenOverNotice {
  code: "taken_over";
  claimId: string;
  by: LiveActor;
}
export interface LiveClaimExpiredNotice {
  code: "claim_expired";
  claimId: string;
}

export type LiveNotice =
  | LivePreemptedNotice
  | LiveClaimGrantedNotice
  | LiveSlowDownNotice
  | LiveDowngradedNotice
  | LiveRunStoppedNotice
  | LiveTakenOverNotice
  | LiveClaimExpiredNotice;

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
