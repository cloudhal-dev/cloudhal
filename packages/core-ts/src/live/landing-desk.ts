/**
 * A room's side of RFC-0058 §6's landings and §6a.7's fairness, without a runtime: one per node
 * room, beside its op log. The room asks it twice per agent write:
 *
 * 1. `admit`, before the write is planned: `live.maxAgents` (the agent identities one principal
 *    may run on the node at once; past it the call is refused `too_many_agents`) and the token
 *    buckets (over budget is never an error: the write goes on and its reply carries
 *    `slow_down {retryAfterMs}`; a run told so again and again is flagged).
 * 2. `land`, once the write is planned (what it does to the node is known): `landWrite` with the
 *    run's blocks of this body in this session segment and the flag. `routeOf` says where it goes:
 *    applied, a proposal, the run's branch (a body's or, since phase C3, a page's), or, for
 *    fields (they take no proposals), held back and refused with the reason.
 *
 * After a write landed, `landed` counts its blocks and sections for the next decision;
 * `endSegment` forgets them. Pure and Worker-safe; `now` is injected.
 */
import type { LiveActor, LiveClaim, LiveLocator, LivePresence } from "@cloudhal/core-contracts";
import { Buckets, type BucketsOptions, runKey } from "./buckets.ts";
import { type Landing, landWrite, type PageChange } from "./landing.ts";
import { RunTally } from "./landing-tally.ts";
import type { LiveNotice } from "./notices.ts";

/** What a write changes: a markdown body, a page's sections (both take proposals), or fields. */
export type WriteKind = "body" | "page" | "fields";

/**
 * Where a write goes (§11a gate 5: every agent op lands exactly once, as one of the first three;
 * `held` is answered as a refusal and never lands).
 */
export type LandingRoute = "apply" | "proposal" | "run_branch" | "held";

/** The route of a landing for a write of `kind`. */
export function routeOf(kind: WriteKind, landing: Landing): LandingRoute {
  if (landing.mode === "apply") return "apply";
  if (kind === "fields") return "held";
  return landing.mode === "propose" ? "proposal" : "run_branch";
}

export type Admission =
  | { ok: true; notices: LiveNotice[] }
  | { ok: false; problem: "too_many_agents" };

/** A planned write as the decision reads it. */
export interface PlannedWrite {
  actor: LiveActor;
  kind: WriteKind;
  /** The blocks, fields or pointers it changes. */
  targets: readonly LiveLocator[];
  presence: readonly LivePresence[];
  claims: readonly LiveClaim[];
  /** The entry's owner (a person's actor id). */
  ownerId?: string;
  /** Actors whose work the room has not checkpointed yet. */
  unflushed?: readonly LiveActor[];
  /** For a body write: which body (`entry`, or `page:<sectionId>`) and the blocks it changes. */
  body?: { key: string; blocks: readonly string[] };
  /** For a page write: its structure. */
  page?: PageChange;
}

export class LandingDesk {
  readonly buckets: Buckets;
  readonly tally = new RunTally();

  constructor(options: BucketsOptions) {
    this.buckets = new Buckets(options);
  }

  /**
   * An actor's write arrives (`ops` operations). Agents are admitted against `maxAgents` among
   * the agents `present` on the node; then everyone spends from their bucket.
   */
  admit(
    actor: LiveActor,
    input: { ops: number; maxAgents?: number; present: ReadonlySet<string>; connId?: string },
  ): Admission {
    if (actor.kind !== "human") {
      this.buckets.retain(new Set([...input.present, actor.id]));
      const admitted = this.buckets.admit(actor, input.maxAgents);
      if (!admitted.ok) return admitted;
    }
    const spent = this.buckets.spend(actor, Math.max(1, input.ops), input.connId);
    return { ok: true, notices: spent.ok ? [] : [spent.notice] };
  }

  /** §6's decision for a planned write. */
  land(write: PlannedWrite): Landing {
    const body = write.body;
    return landWrite({
      actor: write.actor,
      targets: write.targets,
      presence: write.presence,
      claims: write.claims,
      ...(write.ownerId !== undefined ? { ownerId: write.ownerId } : {}),
      ...(write.unflushed ? { unflushed: write.unflushed } : {}),
      ...(body
        ? { runBodyBlocks: this.tally.count(runKey(write.actor), body.key, body.blocks) }
        : {}),
      ...(write.page ? { page: write.page } : {}),
      flagged: this.buckets.flagged(write.actor),
    });
  }

  /** The write landed by `route`; `sections` are the page sections an applied write changed. */
  landed(write: PlannedWrite, route: LandingRoute, sections: readonly string[] = []): void {
    if (route === "held") return;
    if (write.body) this.tally.record(runKey(write.actor), write.body.key, write.body.blocks);
    if (route === "apply" && sections.length > 0) this.tally.touched(write.actor.id, sections);
  }

  /** The session segment ended (§4): its counts go. */
  endSegment(): void {
    this.tally.reset();
  }
}
