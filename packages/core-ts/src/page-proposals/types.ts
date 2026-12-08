/**
 * RFC-0058 §6's page proposals (phase C3): `patch_draft` writes a live room filed for a person
 * instead of applying them, because a person was in the way (`proposal`) or the run was big
 * (`run_branch`: one proposal per run per page, its writes appended). The rows, as stored in
 * `page_proposals` (migration `0040_page_proposals`).
 */
import type { Actor } from "@cloudhal/core-contracts";
import type { PageShape } from "../live/page-shape.ts";
import type { PatchOp } from "../surfaces/patch/json-patch.ts";

export type PageProposalStatus = "open" | "accepted" | "partial" | "rejected";

/** How a live room filed a page proposal (as `ProposalLanding` for bodies). */
export type PageProposalLanding = "proposal" | "run_branch";

/**
 * One `patch_draft` write a proposal holds: its ops (after `patchPage`'s repairs), the draft
 * `rev` they were planned against and that draft's shape, so accepting rebases them by id onto the
 * current draft. `shape` is left out when it equals the previous write's.
 */
export interface PageProposalPatch {
  /** Minted when filed; a write with an id the proposal holds is filed once. */
  id: string;
  rev: number;
  shape?: PageShape;
  ops: PatchOp[];
  at: string;
}

export interface PageProposal {
  id: string;
  siteId: string;
  /** The page. */
  nodeId: string;
  /** The first write's `rev`. */
  baseRev: number;
  /** In the order they were filed (a `proposal` holds one). */
  patches: PageProposalPatch[];
  /** The agent whose writes these are. */
  actor: Actor;
  runId?: string;
  landing: PageProposalLanding;
  status: PageProposalStatus;
  createdAt: string;
  decidedBy?: Actor;
  decidedAt?: string;
  /** Component ids (see `components.ts`) a person accepted that applied. */
  accepted?: string[];
  /** Component ids chosen that no longer applied to the draft when accepting. */
  stale?: string[];
  /** The page's `rev` after accepting. */
  resultRev?: number;
}

export interface PageProposalRow extends Record<string, unknown> {
  id: string;
  site_id: string;
  node_id: string;
  base_rev: number;
  ops: string;
  actor: string;
  run_id: string | null;
  landing: PageProposalLanding;
  status: PageProposalStatus;
  created_at: string;
  decided_by: string | null;
  decided_at: string | null;
  accepted: string | null;
  stale: string | null;
  result_rev: number | null;
}

export function pageProposalOf(r: PageProposalRow): PageProposal {
  return {
    id: r.id,
    siteId: r.site_id,
    nodeId: r.node_id,
    baseRev: r.base_rev,
    patches: JSON.parse(r.ops) as PageProposalPatch[],
    actor: JSON.parse(r.actor) as Actor,
    ...(r.run_id ? { runId: r.run_id } : {}),
    landing: r.landing,
    status: r.status,
    createdAt: r.created_at,
    ...(r.decided_by ? { decidedBy: JSON.parse(r.decided_by) as Actor } : {}),
    ...(r.decided_at ? { decidedAt: r.decided_at } : {}),
    ...(r.accepted ? { accepted: JSON.parse(r.accepted) as string[] } : {}),
    ...(r.stale ? { stale: JSON.parse(r.stale) as string[] } : {}),
    ...(r.result_rev !== null ? { resultRev: r.result_rev } : {}),
  };
}

/** Each write's shape, the ones left out filled from the write before. */
export function shapesOf(patches: readonly PageProposalPatch[]): PageShape[] {
  const out: PageShape[] = [];
  let last: PageShape = { sections: [] };
  for (const p of patches) {
    last = p.shape ?? last;
    out.push(last);
  }
  return out;
}
