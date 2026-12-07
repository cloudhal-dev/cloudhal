/**
 * Who may make which claim (RFC-0058 §6): the checks on a claim request before overlap is
 * looked at. Policy (may this actor write the node at all) is decided before the claim book is
 * asked; these are the claim rules on top of it.
 */
import type { LiveActor, LiveClaim, LiveLocator } from "@cloudhal/core-contracts";
import { AGENT_EXCLUSIVE_BLOCKS, CLAIM_SCOPE_MAX, CLAIM_TTL_MAX_SEC } from "./limits.ts";
import { blocksOf, isBlockSized, sameNode } from "./scopes.ts";

/** A person's role on the site (agent-runtime's `Role`; core-ts does not depend on it). */
export type LiveRole = "owner" | "administrator" | "editor" | "author" | "contributor";

const EDITOR_OR_ABOVE: ReadonlySet<LiveRole> = new Set(["owner", "administrator", "editor"]);
const ROLES: ReadonlySet<unknown> = new Set([
  "owner",
  "administrator",
  "editor",
  "author",
  "contributor",
]);

export const isLiveRole = (value: unknown): value is LiveRole => ROLES.has(value);

export const isEditorOrAbove = (role: LiveRole | undefined): boolean =>
  role !== undefined && EDITOR_OR_ABOVE.has(role);

/**
 * A role counts for people only (§6: people win; Take over and Stop are people's controls). An
 * agent or automation never carries one, whoever created its key: its rights come from its mode.
 */
export const roleOfActor = (actor: LiveActor, role: LiveRole | undefined): LiveRole | undefined =>
  actor.kind === "human" ? role : undefined;

/** Why a claim request (or a release, renew or takeover) was refused before any overlap. */
export type ClaimProblem =
  | "wrong_node"
  | "invalid_claim"
  | "exclusive_needs_mode"
  | "exclusive_too_large"
  | "exclusive_needs_role"
  | "too_many_claims"
  | "queue_full"
  | "not_found"
  | "not_holder"
  | "takeover_needs_role"
  | "person_claim";

// biome-ignore lint/suspicious/noControlCharactersInRegex: the contract forbids control characters
const UNSAFE_TEXT = /[\x00-\x1F\x7F\u202A-\u202E\u2066-\u2069]/;

/** A claim's TTL in seconds: a whole number from 1 to 900. */
export const validTtl = (ttlSec: number): boolean =>
  Number.isInteger(ttlSec) && ttlSec >= 1 && ttlSec <= CLAIM_TTL_MAX_SEC;

/** The contract's limits on a scope and its intent (claims and work items alike). */
export function scopeProblem(
  here: Pick<LiveLocator, "siteId" | "node">,
  scope: readonly LiveLocator[],
  intent: string,
): ClaimProblem | undefined {
  if (scope.length === 0 || scope.length > CLAIM_SCOPE_MAX) return "invalid_claim";
  if (intent.length > 280 || UNSAFE_TEXT.test(intent)) return "invalid_claim";
  const node = { siteId: here.siteId, node: here.node };
  if (!scope.every((at) => sameNode(at, node))) return "wrong_node";
  return undefined;
}

/** A claim's shape: its scope and intent, and a TTL of 1–900 s. */
export const shapeProblem = (
  here: Pick<LiveLocator, "siteId" | "node">,
  scope: readonly LiveLocator[],
  intent: string,
  ttlSec: number,
): ClaimProblem | undefined =>
  scopeProblem(here, scope, intent) ?? (validTtl(ttlSec) ? undefined : "invalid_claim");

/**
 * May this actor hold an exclusive claim on `scope`? Agents only in `auto` or `bypass` mode and
 * on block-sized scopes of at most 20 blocks; people only as editor or above.
 */
export function exclusiveProblem(
  actor: LiveActor,
  role: LiveRole | undefined,
  scope: readonly LiveLocator[],
): ClaimProblem | undefined {
  if (actor.kind === "agent") {
    if (actor.mode !== "auto" && actor.mode !== "bypass") return "exclusive_needs_mode";
    if (!isBlockSized(scope) || blocksOf(scope).length > AGENT_EXCLUSIVE_BLOCKS)
      return "exclusive_too_large";
    return undefined;
  }
  return isEditorOrAbove(role) ? undefined : "exclusive_needs_role";
}

/**
 * May `by` take over `claim`? Editors and above only, and an agent never takes over a
 * person's work (§0.5).
 */
export function takeoverProblem(
  claim: LiveClaim,
  by: LiveActor,
  role: LiveRole | undefined,
): ClaimProblem | undefined {
  if (!isEditorOrAbove(role)) return "takeover_needs_role";
  if (by.kind !== "human" && claim.actor.kind === "human") return "person_claim";
  return undefined;
}
