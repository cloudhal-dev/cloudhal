/** The claim book's inputs, answers and events (RFC-0058 §6), and how a conflict is described. */
import type { LiveActor, LiveClaim, LiveIssue, LiveLocator } from "@cloudhal/core-contracts";
import type { Waiter } from "./claim-queue.ts";
import type { ClaimProblem, LiveRole } from "./claim-rules.ts";
import { NEAREST_FREE_SCOPES } from "./limits.ts";
import type { AddressedNotice } from "./notices.ts";
import { nearestFree, overlapping } from "./scopes.ts";

export interface ClaimBookOptions {
  siteId: string;
  node: LiveLocator["node"];
  now: () => number;
  /** Mints `clm_` ids (tests pass a counter). */
  newId?: () => string;
  /**
   * The fence for a claim granted later (from the queue, or to a taker): the node's `rev` and
   * the scope's block hashes at that moment. Without it the request's fence is kept.
   */
  fence?: (scope: readonly LiveLocator[]) => LiveClaim["fence"];
}

export interface ClaimRequest {
  actor: LiveActor;
  /** A person's site role (exclusive claims and takeover need editor or above). */
  role?: LiveRole;
  scope: readonly LiveLocator[];
  intent: string;
  mode: LiveClaim["mode"];
  ttlSec: number;
  /** The node's `rev` and the scope's block hashes now, read by the caller. */
  fence: LiveClaim["fence"];
  /** On overlap, queue for the scope instead of answering `claim_conflict` (§6a.4). */
  wait?: boolean;
  /** The work item this claim takes (`WorkPlan.take`). */
  workItem?: string;
  /** The node's addressable scopes in document order, for the nearest free ones (§6b.4). */
  candidates?: readonly LiveLocator[];
}

/**
 * A claim request's answer. `conflict` is `claim_conflict`: `issues` go in a `rejected` frame,
 * `holders` and the nearest `free` scopes in the MCP reply.
 */
export type ClaimResult =
  | { status: "granted"; claim: LiveClaim }
  | { status: "queued"; claimId: string; position: number; holders: LiveActor[] }
  | { status: "conflict"; issues: LiveIssue[]; holders: LiveActor[]; free: LiveLocator[] }
  | { status: "refused"; problem: ClaimProblem };

export type RenewResult =
  | { status: "renewed"; claim: LiveClaim }
  | { status: "queued"; claimId: string; expiresAt: string }
  | { status: "refused"; problem: ClaimProblem };

export type TakeoverResult =
  | { status: "taken"; claim: LiveClaim; ended: LiveClaim[] }
  | { status: "refused"; problem: ClaimProblem };

export type ClaimEndReason =
  | "released"
  | "expired"
  | "taken_over"
  | "preempted"
  | "stopped"
  | "closed";

/** What the work plan (and the runtime) hear from the book. */
export type ClaimEvent =
  | { type: "granted"; claim: LiveClaim }
  | { type: "ended"; claim: LiveClaim; why: ClaimEndReason };

/**
 * What a room keeps of its claims in its own storage (RFC-0058 §2): the open claims with their
 * expiry, the queue in order, and notices not taken yet. Times are milliseconds.
 */
export interface SavedClaims {
  held: { claim: LiveClaim; expires: number; ttlMs: number }[];
  queue: Waiter[];
  notices: AddressedNotice[];
}

export type ExclusiveCheck = { ok: true } | { ok: false; code: "claimed"; issues: LiveIssue[] };

/** One issue of a conflict: the first wanted locator the other scope covers, and its holder. */
export function issueOf(input: {
  code: "claimed" | "queued";
  wanted: readonly LiveLocator[];
  scope: readonly LiveLocator[];
  claimId: string;
  holder: LiveActor;
}): LiveIssue {
  const issue: LiveIssue = { code: input.code, claimId: input.claimId, holders: [input.holder] };
  const at = overlapping(input.wanted, input.scope)[0];
  if (at?.block !== undefined) issue.block = at.block;
  if (at?.field !== undefined) issue.field = at.field;
  if (at?.pointer !== undefined) issue.pointer = at.pointer;
  return issue;
}

/** Actors once each, at most 50 (the contract's `holders` cap). */
export function distinctActors(actors: readonly LiveActor[]): LiveActor[] {
  const seen = new Map<string, LiveActor>();
  for (const actor of actors) if (!seen.has(actor.id)) seen.set(actor.id, actor);
  return [...seen.values()].slice(0, 50);
}

/** A claim's scope, id and holder, as `issueOf` takes them. */
export const partsOf = (claim: LiveClaim) => ({
  scope: claim.scope,
  claimId: claim.id,
  holder: claim.actor,
});

/**
 * `claim_conflict` (§6, §6b.4): one issue per claim or earlier queued request in the way, their
 * holders, and the nearest free scopes among the node's `candidates`.
 */
export function conflictOf(input: {
  wanted: readonly LiveLocator[];
  claims: readonly LiveClaim[];
  waiters: readonly Waiter[];
  candidates: readonly LiveLocator[];
  isFree: (at: LiveLocator) => boolean;
}): Extract<ClaimResult, { status: "conflict" }> {
  const { wanted } = input;
  const issues = [
    ...input.claims.map((c) => issueOf({ code: "claimed", wanted, ...partsOf(c) })),
    ...input.waiters.map((w) =>
      issueOf({ code: "queued", wanted, scope: w.scope, claimId: w.id, holder: w.actor }),
    ),
  ];
  return {
    status: "conflict",
    issues: issues.slice(0, 100),
    holders: distinctActors([
      ...input.claims.map((c) => c.actor),
      ...input.waiters.map((w) => w.actor),
    ]),
    free: nearestFree(wanted, input.candidates, input.isFree, NEAREST_FREE_SCOPES),
  };
}
