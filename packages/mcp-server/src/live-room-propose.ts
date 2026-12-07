/**
 * Filing a room write that a person was in the way of (RFC-0058 §6, phase B4b): `edit_body`'s
 * operations, planned against the room's node exactly as `mode: "propose"` plans them (`prepare`),
 * become an RFC-0014 §5 proposal, or join the run's branch on that body (`BodyProposals.land`: one
 * proposal per run per body, its operations appended). Nothing changes on the node and nothing
 * enters the op log, so a replayed log never files it again: each op lands once (§11a gate 5).
 */
import { BodyOpError } from "@cloudhal/core-ts";
import { bodyError, prepare } from "./body-tools.ts";
import { mapError, type ToolContext } from "./common.ts";
import type { Verdict } from "./live-landing.ts";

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
      // A branch is the run's; a call outside a run files each write as its own proposal.
      landing: verdict.route === "run_branch" && runId ? "run_branch" : "proposal",
    });
    // The notice (`downgraded_to_proposal`, reason `run_branch` for a branch) says which.
    return { proposal: { id: proposal.id, status: proposal.status } };
  } catch (e) {
    if (e instanceof BodyOpError) throw bodyError(e);
    mapError(e);
  }
}
