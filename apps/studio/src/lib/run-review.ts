/**
 * The run review's choices (RFC-0058 E8, DESIGN.md §2as), without React. A run's branch on one
 * article is read per block group (`proposals.blocks`, E7); a person ticks the groups to accept,
 * and the screen decides each branch once (the decision on #538): the ticked groups' operations as
 * one `accept {ops}`, or `reject` when none is ticked.
 *
 * - **All ticked:** `accept` with every applicable group's operations, always named. The store
 *   records it as `accepted` when they are all of the branch's operations (core-ts
 *   `BodyProposals.accept`), and naming them means an operation the branch gained after the
 *   screen read it is never accepted unseen.
 * - **Some ticked:** `accept {ops}`, the union of the ticked groups' indexes; the branch closes
 *   as `partial` and the rest is rejected with it.
 * - **None ticked:** `reject`.
 *
 * A group that no longer applies (`problem`) is never ticked. A group the screen has not seen
 * before (the branch grew) comes in ticked; a group already seen keeps the person's choice, even
 * when the branch added operations to its block.
 */
import type { ProposalBlockGroup } from "./api.ts";

/** A group's identity across reads: its block, or the operation an insert is. */
export function groupKey(group: Pick<ProposalBlockGroup, "kind" | "block" | "ops">): string {
  return group.kind === "insert" ? `insert:${group.ops[0] ?? -1}` : `block:${group.block ?? ""}`;
}

/** Whether a group can be accepted now. */
export const applies = (group: Pick<ProposalBlockGroup, "problem">): boolean =>
  group.problem === undefined;

/** What one group does, for its label. */
export type GroupChange = "added" | "deleted" | "moved" | "edited";

export function changeOf(
  group: Pick<ProposalBlockGroup, "kind" | "deleted" | "follows">,
): GroupChange {
  if (group.kind === "insert") return "added";
  if (group.deleted) return "deleted";
  if (group.follows !== undefined) return "moved";
  return "edited";
}

/** One branch's choice: the keys of its ticked groups, and every key the screen has shown. */
export interface BranchChoice {
  ticked: ReadonlySet<string>;
  seen: ReadonlySet<string>;
}

const EMPTY: BranchChoice = { ticked: new Set(), seen: new Set() };

/**
 * The choice after a read of the branch's groups: groups not seen before come in ticked when they
 * apply, groups that stopped applying leave it, the rest keep the person's choice. Returns the
 * same object when nothing changed.
 */
export function mergeChoice(
  prev: BranchChoice | undefined,
  groups: readonly ProposalBlockGroup[],
): BranchChoice {
  const before = prev ?? EMPTY;
  const ticked = new Set<string>();
  const seen = new Set(before.seen);
  let changed = prev === undefined;
  for (const group of groups) {
    const key = groupKey(group);
    const fresh = !before.seen.has(key);
    if (fresh) {
      seen.add(key);
      changed = true;
    }
    if (applies(group) && (fresh || before.ticked.has(key))) ticked.add(key);
  }
  if (!changed && ticked.size === before.ticked.size) return before;
  return { ticked, seen };
}

/** Every applicable group ticked (`all`) or none. */
export function chooseAll(
  prev: BranchChoice | undefined,
  groups: readonly ProposalBlockGroup[],
  all: boolean,
): BranchChoice {
  const seen = new Set(prev?.seen ?? []);
  for (const group of groups) seen.add(groupKey(group));
  const ticked = all ? groups.filter(applies).map(groupKey) : [];
  return { ticked: new Set(ticked), seen };
}

/** One group ticked or not. */
export function chooseOne(
  prev: BranchChoice | undefined,
  group: ProposalBlockGroup,
  on: boolean,
): BranchChoice {
  const key = groupKey(group);
  const ticked = new Set(prev?.ticked ?? []);
  if (on && applies(group)) ticked.add(key);
  else ticked.delete(key);
  return { ticked, seen: new Set([...(prev?.seen ?? []), key]) };
}

/** What the screen sends for one branch. */
export type BranchDecision = { kind: "accept"; ops: number[] } | { kind: "reject" };

/** The union of the ticked applicable groups' operations, ascending; `reject` when it is empty. */
export function decisionOf(
  groups: readonly ProposalBlockGroup[],
  choice: BranchChoice | undefined,
): BranchDecision {
  const ops = new Set<number>();
  for (const group of groups)
    if (applies(group) && choice?.ticked.has(groupKey(group)))
      for (const i of group.ops) ops.add(i);
  return ops.size === 0
    ? { kind: "reject" }
    : { kind: "accept", ops: [...ops].sort((a, b) => a - b) };
}

/** Ticked and applicable groups of one branch, for "Accept n of m". */
export function countOf(
  groups: readonly ProposalBlockGroup[],
  choice: BranchChoice | undefined,
): { ticked: number; total: number } {
  const open = groups.filter(applies);
  return {
    ticked: open.filter((g) => choice?.ticked.has(groupKey(g))).length,
    total: open.length,
  };
}

/** How one branch's decision ended, for the per-article report. */
export type BranchOutcome = "accepted" | "partial" | "rejected" | "failed";

/** The error codes after which the screen reads the run again (decided, stale or moved on). */
export const REFETCH_CODES: ReadonlySet<string> = new Set([
  "not_open",
  "proposal_decided",
  "stale",
  "conflict",
]);
