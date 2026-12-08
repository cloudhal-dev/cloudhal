/**
 * Filing a room write that a person was in the way of (RFC-0058 §6). Nothing changes on the node
 * and nothing enters the op log, so a replayed log never files it again: each op lands once
 * (§11a gate 5). The room seeds the store's ids from the request (`seededIds`), so a request
 * filed again finds what it filed (a page write is filed once by its id).
 *
 * - `fileLanding` (phase B4b): `edit_body`'s operations, planned against the room's node exactly as
 *   `mode: "propose"` plans them (`prepare`), become an RFC-0014 §5 proposal, or join the run's
 *   branch on that body (`BodyProposals.land`: one proposal per run per body, its operations
 *   appended).
 * - `filePageLanding` (phase C3): `patch_draft`'s operations, checked against the room's node as
 *   `patch_draft` checks them, become a page proposal, or join the run's branch on that page
 *   (`PageProposals.land`), for a person to accept per component.
 */
import { BodyOpError, ProposalError } from "@cloudhal/core-ts";
import type { PatchOp } from "@cloudhal/core-ts/surfaces";
import { bodyError, prepare } from "./body-tools.ts";
import { mapError, type ToolContext, ToolError } from "./common.ts";
import type { Verdict } from "./live-landing.ts";

/** A branch is the run's; a call outside a run files each write as its own proposal. */
const landingOf = (verdict: Verdict, runId: string | undefined) =>
  verdict.route === "run_branch" && runId ? ("run_branch" as const) : ("proposal" as const);

/** The proposal (or branch) a downgraded `edit_body` filed: the tool's propose reply. */
export async function fileLanding(
  args: Record<string, unknown>,
  ctx: ToolContext,
  verdict: Verdict,
  runId: string | undefined,
): Promise<Record<string, unknown>> {
  try {
    const { body, ops } = await prepare(args, ctx);
    const proposal = await ctx.store.proposals.land({
      siteId: body.siteId,
      nodeId: (args.entryId ?? args.pageId) as string,
      sectionId: args.sectionId as string | undefined,
      ops,
      actor: ctx.principal.actor,
      runId,
      landing: landingOf(verdict, runId),
    });
    // The notice (`downgraded_to_proposal`, reason `run_branch` for a branch) says which.
    return { proposal: { id: proposal.id, status: proposal.status } };
  } catch (e) {
    if (e instanceof BodyOpError) throw bodyError(e);
    mapError(e);
  }
}

/** The page proposal (or branch) a downgraded `patch_draft` filed. */
export async function filePageLanding(
  args: Record<string, unknown>,
  ctx: ToolContext,
  verdict: Verdict,
  runId: string | undefined,
): Promise<Record<string, unknown>> {
  try {
    const proposal = await ctx.store.pageProposals.land({
      siteId: args.siteId as string,
      nodeId: args.pageId as string,
      ops: args.ops as PatchOp[],
      actor: ctx.principal.actor,
      runId,
      landing: landingOf(verdict, runId),
    });
    return { proposal: { id: proposal.id, status: proposal.status } };
  } catch (e) {
    if (e instanceof ProposalError)
      throw new ToolError(e.code === "invalid" ? "invalid_surface" : "conflict", e.message);
    mapError(e);
  }
}
