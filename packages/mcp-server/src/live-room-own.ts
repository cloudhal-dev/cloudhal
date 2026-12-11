/**
 * Own-only live edits in a room (RFC-0058 §4, #619), as every runtime's room checks them: a person
 * whose join gave `edit` access only because the article is their own (`LiveOwnGrant`) has each
 * write checked again against the node the room holds when the write applies.
 *
 * - **The check is REST's.** `ownRefusal` runs `checkEntryLimit` (op `update`), the check REST's
 *   entry writers run for `content:write:own` and `content:draft:own`: the person owns the stored
 *   article, and `draft` needs one never published and still a draft or in review. Who owns it is
 *   the join's judgment (the deployment's ownership resolver): the author it named is the person's
 *   while the article names it; any other author is not, until a new join judges again.
 * - **In order.** Field sets and body steps are checked inside the room's queue, right before they
 *   apply (`RoomWrites.setField`, `RoomBody.receive`), so a publish or an author change the room
 *   took first refuses them. Claim frames (`claim`, `release`, `takeover`, `stop`) wait for the
 *   same check (`ownClaimRefusal`). A page's `patch` never comes with a grant (pages need
 *   `content:write`) and is refused if one does.
 * - **Refused, then rejoin.** The sender hears `rejected {code}` with REST's code (`not_own`,
 *   `draft_only`), then `notice {code: "rejoin"}`, and the connection is closed (1012): its next
 *   join is judged again, as a viewer once the article is no longer theirs (`isOwnRefusal`).
 */

import {
  checkEntryLimit,
  type OwnershipResolver,
  OwnLimitError,
  type OwnProblemCode,
} from "@cloudhal/agent-runtime";
import type { LiveActor, LiveRejectedFrame } from "@cloudhal/core-contracts";
import { type LiveOwnGrant, rejectedFrame } from "@cloudhal/core-ts/live";
import type { HeldNode } from "./live-room-graph.ts";
import type { RoomWrites } from "./live-room-writes.ts";

/** The codes of an own refusal: the sender rejoins, as a viewer if the article is not theirs. */
const OWN_REFUSALS: ReadonlySet<string> = new Set<OwnProblemCode>([
  "not_own",
  "draft_only",
  "author_immutable",
  "no_person",
]);

/**
 * Why `person`'s write under `own` is refused on `held` (REST's code), or nothing when it may
 * apply. No grant: nothing to check (full `content:write`).
 */
export async function ownRefusal(
  own: LiveOwnGrant | undefined,
  person: string,
  held: HeldNode | undefined,
): Promise<OwnProblemCode | undefined> {
  if (!own) return undefined;
  if (held?.kind !== "entry") return "not_own";
  const owner: OwnershipResolver = {
    personOf: async (actor) =>
      actor.kind === own.author.kind && actor.id === own.author.id ? person : undefined,
  };
  try {
    await checkEntryLimit({
      limit: { level: own.level, target: "entry" },
      op: "update",
      person,
      owner,
      stored: held.node,
    });
    return undefined;
  } catch (e) {
    if (e instanceof OwnLimitError) return e.code;
    throw e;
  }
}

/** The `rejected` frame of an own refusal. */
export const ownRejected = (seq: number, code: OwnProblemCode): LiveRejectedFrame =>
  rejectedFrame(seq, code, [{ code }]);

/** True for a reply that must make its connection rejoin (see the module comment). */
export const isOwnRefusal = (reply: { kind: string; code?: string } | undefined): boolean =>
  reply?.kind === "rejected" && OWN_REFUSALS.has(reply.code ?? "");

/**
 * A claim frame from a sender with an own grant: the node is loaded and checked first (in people's
 * lane). Refused without the room's writes (no store to check against). Nothing without a grant.
 */
export async function ownClaimRefusal(
  writes: RoomWrites | undefined,
  sender: { actor: LiveActor; own?: LiveOwnGrant | undefined },
  nextSeq: () => number,
): Promise<LiveRejectedFrame | undefined> {
  if (!sender.own) return undefined;
  const unavailable = () =>
    rejectedFrame(nextSeq(), "room_unavailable", [{ code: "room_unavailable" }]);
  if (!writes) return unavailable();
  const held = await writes.held().catch(() => undefined);
  if (!held) return unavailable();
  const code = await ownRefusal(sender.own, sender.actor.id, held);
  return code ? ownRejected(nextSeq(), code) : undefined;
}
