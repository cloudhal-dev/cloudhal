/**
 * How an agent's write lands on a live node (RFC-0058 §6), decided after policy (scopes and
 * mode) and the exclusive-claim check (`ClaimBook.check`). Plain data in, a decision out; no
 * store access, so every runtime decides the same way.
 *
 * 1. **Run branch.** Someone else (a person) is present or has unflushed work on the node, and
 *    the run touches more than 20 blocks of one body, restructures a page, or kept going over its
 *    budget (§6a.7): the run's ops gather into one proposal. Checked first, because a run branch
 *    takes the whole run, including writes that would otherwise apply.
 * 2. **Proposal.** A person occupies or claims a target, or the entry is a present person's:
 *    `apply` is downgraded to `propose`.
 * 3. **Direct.** Otherwise the write applies. On a node nobody else is working on, every write
 *    is direct; other agents are never a reason for a branch or a proposal (they coordinate
 *    through claims).
 *
 * The reply carries `notice {code: "downgraded_to_proposal", reason, holders}`; a tool call
 * never fails because a person is present.
 */
import type { LiveActor, LiveClaim, LiveLocator, LivePresence } from "@cloudhal/core-contracts";
import { distinctActors } from "./claim-types.ts";
import { RUN_BRANCH_BLOCKS } from "./limits.ts";
import { type LiveDowngradedNotice, nonEmpty } from "./notices.ts";
import { isNodeLevel, overlaps, scopesOverlap } from "./scopes.ts";

/** A page write's structure (§6's *restructure*). Section ids are top-level sections. */
export interface PageChange {
  /** Sections the write removes or reorders. */
  removedOrMoved: readonly string[];
  /** Sections someone else touched in this session segment. */
  touchedByOthers: readonly string[];
  /** Sections the write replaces, of `sections` on the page. */
  replaced: number;
  sections: number;
  /**
   * One planned `patch_draft` that builds or extends the page (RFC-0054 §3: one call per change,
   * up to 500 ops): never a restructure by size. Removing or moving what others touched still is.
   */
  buildsPage?: boolean;
}

/**
 * §6: removing or reordering top-level sections someone else touched in this session segment,
 * or replacing more than half of the page's sections.
 */
export function isRestructure(change: PageChange): boolean {
  const touched = new Set(change.touchedByOthers);
  if (change.removedOrMoved.some((id) => touched.has(id))) return true;
  if (change.buildsPage) return false;
  return change.sections > 0 && change.replaced * 2 > change.sections;
}

export interface LandingInput {
  /** The writer. People's writes always apply. */
  actor: LiveActor;
  /** The blocks, fields or pointers the write touches. */
  targets: readonly LiveLocator[];
  /** Everyone present on the node (`PresenceRoom.presence()`). */
  presence: readonly LivePresence[];
  /** The node's open claims (`ClaimBook.claims()`). */
  claims: readonly LiveClaim[];
  /** The entry's owner (a person's actor id), when the node is an entry. */
  ownerId?: string;
  /** Actors with work the room has not checkpointed yet. */
  unflushed?: readonly LiveActor[];
  /** Blocks of one body this run touched in this session segment, this write's included (the largest count over the node's bodies). */
  runBodyBlocks?: number;
  /** For a page write, its structure. */
  page?: PageChange;
  /** The run kept going over its budget (`Buckets.flagged`). */
  flagged?: boolean;
}

export type Landing =
  | { mode: "apply" }
  | { mode: "propose"; notice: LiveDowngradedNotice }
  | { mode: "run_branch"; notice: LiveDowngradedNotice };

const IDLE: ReadonlySet<LivePresence["activity"]> = new Set(["idle", "stalled"]);

const downgrade = (
  mode: "propose" | "run_branch",
  reason: LiveDowngradedNotice["reason"],
  holders: readonly LiveActor[],
): Landing => ({
  mode,
  notice: { code: "downgraded_to_proposal", reason, holders: nonEmpty(distinctActors(holders)) },
});

/** RFC-0058 §6's decision for one write. */
export function landWrite(input: LandingInput): Landing {
  const self = input.actor;
  if (self.kind === "human") return { mode: "apply" };
  const people = input.presence.filter((p) => p.actor.kind === "human" && p.actor.id !== self.id);
  const others = [
    ...people.map((p) => p.actor),
    ...(input.unflushed ?? []).filter((a) => a.kind === "human" && a.id !== self.id),
  ];
  const big =
    (input.runBodyBlocks ?? 0) > RUN_BRANCH_BLOCKS ||
    (input.page !== undefined && isRestructure(input.page)) ||
    input.flagged === true;
  if (others.length > 0 && big) return downgrade("run_branch", "run_branch", others);

  // Occupying means being at a block, field or pointer the write touches, and not idle.
  const occupying = people.filter(
    (p) =>
      !isNodeLevel(p.at) &&
      !IDLE.has(p.activity) &&
      input.targets.some((target) => overlaps(p.at, target)),
  );
  if (occupying.length > 0)
    return downgrade(
      "propose",
      "occupied",
      occupying.map((p) => p.actor),
    );
  const claiming = input.claims.filter(
    (c) =>
      c.actor.kind === "human" && c.actor.id !== self.id && scopesOverlap(c.scope, input.targets),
  );
  if (claiming.length > 0)
    return downgrade(
      "propose",
      "claimed",
      claiming.map((c) => c.actor),
    );
  const owner = people.find((p) => input.ownerId !== undefined && p.actor.id === input.ownerId);
  if (owner) return downgrade("propose", "owner_present", [owner.actor]);
  return { mode: "apply" };
}
