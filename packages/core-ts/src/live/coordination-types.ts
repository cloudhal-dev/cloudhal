/**
 * The room API of RFC-0058 phase B (§6, §6a.4–5): what the MCP server and the REST routes ask a
 * node's room about claims and work items, and what it answers. One request per call (a
 * `fetch()` to the Durable Object, a method call on Node); every answer carries the caller's
 * pending `notices` (§6: MCP replies carry `notices[]`).
 *
 * The actor and role come from the server that authenticated the call, never from the caller's
 * arguments. A `requestId` makes a retried request answer what the first one did (§9: every room
 * endpoint is idempotent).
 */
import type {
  LiveActor,
  LiveClaim,
  LiveIssue,
  LiveLocator,
  LivePresence,
  LiveWorkItem,
} from "@cloudhal/core-contracts";
import type { WaitingClaim } from "./claim-queue.ts";
import type { ClaimProblem, LiveRole } from "./claim-rules.ts";
import type { SavedClaims } from "./claim-types.ts";
import type { AddressedNotice, LiveNotice } from "./notices.ts";
import type { LiveRun } from "./runs.ts";
import type { ToolCall } from "./steps.ts";
import type { PlanItemInput, SavedWork, WorkProblem } from "./work-plan.ts";

/**
 * Why the room refused. Besides the claim book's and the work plan's: `run_stopped` (the caller's
 * run was stopped), `view_only` (a viewer's frame), `coordination_off` (the site's `live` level is
 * below `coordination`) and `not_allowed` (Stop by someone who is neither the run's principal nor
 * an editor or above).
 */
export type CoordProblem =
  | ClaimProblem
  | WorkProblem
  | "run_stopped"
  | "view_only"
  | "coordination_off"
  | "not_allowed";

/** Who asks: the actor the server signed, and a person's role on the site. */
export interface CoordCaller {
  actor: LiveActor;
  role?: LiveRole;
}

/** What the room should know of the node when it grants a claim: its `rev` and block hashes. */
export type ClaimFence = LiveClaim["fence"];

export type CoordOp =
  | {
      op: "claim";
      scope: LiveLocator[];
      intent: string;
      mode: LiveClaim["mode"];
      ttlSec: number;
      wait?: boolean;
      fence?: ClaimFence;
      /** The node's addressable scopes in document order, for `claim_conflict`'s `free`. */
      candidates?: LiveLocator[];
    }
  | {
      /** `claim_work {workItemId}`: the item's scope and intent. */
      op: "take";
      workItemId: string;
      mode: LiveClaim["mode"];
      ttlSec: number;
      wait?: boolean;
      fence?: ClaimFence;
      candidates?: LiveLocator[];
    }
  | { op: "renew"; claimId: string; ttlSec?: number }
  | { op: "release"; claimId: string }
  | { op: "takeover"; claimId: string; ttlSec?: number }
  | { op: "plan"; items: PlanItemInput[] }
  | {
      op: "update";
      workItemId: string;
      state?: "planned" | "done" | "abandoned";
      order?: number;
    }
  /** Stop (§6): the runs given (a root and its child runs), already checked by the server. */
  | { op: "stop"; runIds: string[] }
  /**
   * Preemption (§6, phase B4b): a person's write outside the room (a REST save) changed these
   * blocks; the parts of agents' claims over them end. People only.
   */
  | { op: "preempt"; blocks: string[] }
  | { op: "view" };

/**
 * An agent's call shows in presence (§3): the room touches the node for it in the same request
 * (§6a.8: a write's touch rides along), unless its run was stopped.
 */
export interface CoordTouch {
  call: ToolCall;
  run?: LiveRun;
}

export type CoordRequest = CoordCaller & CoordOp & { requestId?: string; touch?: CoordTouch };

/** A claim with the number of requests waiting on its scope (`get_activity`, §6b.4). */
export interface ClaimView {
  claim: LiveClaim;
  queue: number;
}

export type CoordResult =
  | { status: "granted"; claim: LiveClaim }
  | { status: "queued"; claimId: string; position: number; holders: LiveActor[] }
  | { status: "conflict"; issues: LiveIssue[]; holders: LiveActor[]; free: LiveLocator[] }
  | { status: "renewed"; claim: LiveClaim }
  | { status: "waiting"; claimId: string; expiresAt: string }
  | { status: "released"; claimId: string }
  | { status: "taken"; claim: LiveClaim; ended: LiveClaim[] }
  | { status: "planned"; items: LiveWorkItem[] }
  | { status: "updated"; item: LiveWorkItem }
  | { status: "stopped"; runIds: string[]; ended: LiveClaim[] }
  | { status: "preempted"; claimIds: string[] }
  | {
      status: "view";
      claims: ClaimView[];
      waiting: WaitingClaim[];
      workItems: LiveWorkItem[];
      stopped: string[];
    }
  | { status: "refused"; problem: CoordProblem };

/** The room's presence, as `GET /state` has it (a `view` answer carries it too). */
export interface RoomState {
  seq: number;
  presence: LivePresence[];
  runs: LiveRun[];
}

/** An answer: the result, the caller's notices, and for `view` the room's presence. */
export type CoordAnswer = CoordResult & { notices: LiveNotice[]; room?: RoomState };

/** What a room saves of its coordination (`Coordination.save`), in its own storage. */
export interface SavedCoordination {
  v: 1;
  claims: SavedClaims;
  work: SavedWork;
  /** The last `rev` a caller's fence named (claims granted later are fenced with it). */
  rev: number;
  /** Stopped runs and when (ms), with who stopped them. */
  stopped: { runId: string; at: number; by?: LiveActor }[];
  /** Notices waiting for agents' next calls. */
  mailbox: (AddressedNotice & { at: number })[];
  /** Actor ids known to be people (their notices go to their sockets). */
  people: string[];
}

/**
 * A run and every run under it that this room knows of (`LiveRun.parentRunId`), the root first:
 * Stop on an orchestrator's run stops its sub-agents' runs too (§6b.1).
 */
export function runTree(rootId: string, runs: readonly LiveRun[]): string[] {
  const out = [rootId];
  const seen = new Set(out);
  for (let i = 0; i < out.length; i++) {
    for (const run of runs) {
      if (run.parentRunId !== out[i] || seen.has(run.runId)) continue;
      seen.add(run.runId);
      out.push(run.runId);
    }
  }
  return out;
}
