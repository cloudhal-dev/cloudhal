/**
 * RFC-0058 phase E7: a body proposal read per block, for the run-branch review (one row per group
 * in Studio). The operations are grouped by the block they change, in the order of each block's
 * first operation; every insert is a group of its own. Each group is applied alone to the body as
 * it is now, exactly as accepting only its operations would apply them (`BodyProposals.pinned`:
 * the first operation on a block is checked against the hash the agent read, and in a run branch
 * the later ones are not), so the block's markdown now and after the group are what a person
 * accepting that row would get, or the group says why it no longer applies.
 *
 * Applying is a full pass over the body per group, so groups are read a page at a time
 * (`PROPOSAL_BLOCKS_PAGE`, at most `PROPOSAL_BLOCKS_PAGE_MAX`). A group of more operations than
 * accepting takes in one write (`decisionOpsMax`: a run branch's `BRANCH_OPS_MAX`, else
 * `MAX_BODY_OPS`) says so (`invalid`), as accepting would.
 */

import { splitMarkdown } from "./body-blocks.ts";
import { currentBlocks } from "./body-index.ts";
import { applyBodyOps, type BodyOp, BodyOpError } from "./body-ops.ts";
import { NotFoundError } from "./errors.ts";
import { decisionOpsMax } from "./proposal-branch.ts";
import { type BodyProposal, type BodyProposals, ProposalError } from "./proposals.ts";

/** Groups one read returns unless asked for fewer or more. */
export const PROPOSAL_BLOCKS_PAGE = 50;
/** Groups one read returns at most. */
export const PROPOSAL_BLOCKS_PAGE_MAX = 100;

/** Why a group no longer applies: its block changed since the agent read it, is gone, or the result would not read as written. */
export type BlockGroupReason = "changed" | "gone" | "invalid";

/** One group: the operations on one block, or one insert. */
export interface ProposalBlockGroup {
  kind: "block" | "insert";
  /** `block`: the block the operations change, move or delete. */
  block?: string;
  /**
   * `insert`: the block the new ones follow (null: the start). `block`: where the group moves
   * the block to, when it moves it.
   */
  follows?: string | null;
  /** Indexes of the proposal's operations in the group, ascending. */
  ops: number[];
  /** `block`: its markdown now; absent when it is gone. */
  now?: string;
  /** Its markdown after the group (`insert`: what it inserts); absent when it no longer applies or the group deletes the block. */
  after?: string;
  /** The group deletes the block. */
  deleted?: true;
  problem?: { reason: BlockGroupReason; message: string };
}

export interface ProposalBlocks {
  /** The groups of the page asked for. */
  groups: ProposalBlockGroup[];
  /** Groups in the whole proposal. */
  total: number;
  /** Where the next page starts; absent on the last. */
  nextOffset?: number;
  /** The body is gone or takes no proposals: no group applies. */
  problem?: string;
}

/** The operations of `ops` grouped per block (inserts one each), in order of first appearance. */
export function groupOps(ops: readonly BodyOp[]): ProposalBlockGroup[] {
  const groups: ProposalBlockGroup[] = [];
  const byBlock = new Map<string, ProposalBlockGroup>();
  ops.forEach((op, i) => {
    if (op.op === "insert") {
      groups.push({ kind: "insert", follows: op.after, ops: [i] });
      return;
    }
    const known = byBlock.get(op.block);
    if (known) known.ops.push(i);
    else {
      const group: ProposalBlockGroup = { kind: "block", block: op.block, ops: [i] };
      byBlock.set(op.block, group);
      groups.push(group);
    }
  });
  return groups;
}

const REASONS: Record<BodyOpError["code"], BlockGroupReason> = {
  conflict: "changed",
  not_found: "gone",
  invalid: "invalid",
};

/** The groups `page` selects of proposal `p`, each read against the body as it is now. */
export async function proposalBlocks(
  proposals: BodyProposals,
  p: BodyProposal,
  page: { offset?: number | undefined; limit?: number | undefined } = {},
): Promise<ProposalBlocks> {
  const all = groupOps(p.ops);
  const offset = Math.max(page.offset ?? 0, 0);
  const limit = Math.min(Math.max(page.limit ?? PROPOSAL_BLOCKS_PAGE, 1), PROPOSAL_BLOCKS_PAGE_MAX);
  const chosen = all.slice(offset, offset + limit);
  const paging = {
    total: all.length,
    ...(offset + limit < all.length ? { nextOffset: offset + limit } : {}),
  };
  let target: Awaited<ReturnType<BodyProposals["target"]>>;
  try {
    target = await proposals.target(p.siteId, p.nodeId, p.sectionId);
  } catch (e) {
    if (!(e instanceof NotFoundError || e instanceof ProposalError)) throw e;
    return { groups: chosen, ...paging, problem: e.message };
  }
  const blocks = await currentBlocks(target.markdown, target.blocks);
  const body = { markdown: target.markdown, blocks, ops: p.ops, maxOps: decisionOpsMax(p.landing) };
  const groups = chosen.map((group) => readGroup(group, body, proposals.pinned(p, group.ops)));
  return { groups, ...paging };
}

/** One group applied alone to the body now. */
function readGroup(
  group: ProposalBlockGroup,
  body: {
    markdown: string;
    blocks: { id: string; hash: string; markdown: string }[];
    ops: readonly BodyOp[];
    maxOps: number;
  },
  pinned: BodyOp[],
): ProposalBlockGroup {
  const { ops } = body;
  const now = group.block ? body.blocks.find((b) => b.id === group.block)?.markdown : undefined;
  const read: ProposalBlockGroup = { ...group, ...(now !== undefined ? { now } : {}) };
  let result: string;
  try {
    result = applyBodyOps(body.markdown, body.blocks, pinned, { maxOps: body.maxOps });
  } catch (e) {
    if (!(e instanceof BodyOpError)) throw e;
    return { ...read, problem: { reason: REASONS[e.code], message: e.message } };
  }
  const first = ops[group.ops[0] as number] as BodyOp;
  if (first.op === "insert") return { ...read, after: first.markdown.trim() };
  const order = orderAfter(
    body.blocks.map((b) => b.id),
    group.ops.map((i) => ops[i] as BodyOp),
  );
  const at = order.ids.indexOf(group.block as string);
  if (at < 0) return { ...read, deleted: true };
  const unit = splitMarkdown(result).units[at];
  return {
    ...read,
    ...(unit ? { after: unit.raw.trimEnd() } : {}),
    ...(order.follows !== undefined ? { follows: order.follows } : {}),
  };
}

/** The blocks' order after one block's operations (which only move or delete it, or edit it in place). */
function orderAfter(
  ids: readonly string[],
  ops: readonly BodyOp[],
): { ids: string[]; follows?: string | null } {
  let order = [...ids];
  let follows: string | null | undefined;
  for (const op of ops) {
    if (op.op === "delete") order = order.filter((id) => id !== op.block);
    if (op.op !== "move") continue;
    order = order.filter((id) => id !== op.block);
    const at = op.after === null ? 0 : order.indexOf(op.after) + 1;
    order.splice(at, 0, op.block);
    follows = op.after;
  }
  return { ids: order, ...(follows !== undefined ? { follows } : {}) };
}
