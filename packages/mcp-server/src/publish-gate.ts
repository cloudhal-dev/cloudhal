/**
 * What stands between a publish and the live site, beyond the policy's own decision: the own-only
 * rule (RFC-0005 I10) and `auto` mode's low-risk check (ADR-0015). `runTool` applies both to a
 * `publish` call; `pending_changes` (#279) applies the same steps without publishing, so an agent
 * learns in advance whether a person will be asked.
 */
import type { AutoCheck, Decision, OwnOnlyResult } from "@cloudhal/agent-runtime";
import {
  checkAutoPublish,
  describeAutoCheck,
  describeOwnOnly,
  ownOnlyChangeSet,
} from "@cloudhal/agent-runtime";
import {
  droppingEntries,
  expiringEntries,
  type SiteGraphStore,
  type SnapshotDiff,
} from "@cloudhal/core-ts";
import { ACTOR_OWNERSHIP, callerPerson, type ToolContext } from "./common.ts";

/**
 * Is publishing the current state own-only for the caller (RFC-0005 §4, I10)? Every publicly
 * visible pending change must be an entry the caller's person owns.
 */
export async function ownOnlyPublish(ctx: ToolContext, siteId: string): Promise<OwnOnlyResult> {
  const store = ctx.store;
  return ownOnlyChangeSet(
    await store.pendingChanges(siteId),
    callerPerson(ctx),
    ctx.ownership ?? ACTOR_OWNERSHIP,
    {
      before: (ref) => store.readSnapshotNode(ref).catch(() => undefined),
      after: async (ref) =>
        ref.kind === "contentEntry"
          ? store.getContentEntry(ref.id)
          : ref.kind === "site"
            ? store.getSite(ref.id)
            : undefined,
    },
  );
}

/**
 * Own-only publish (I10): an Author's (or their agent's) publish that carries someone else's work,
 * or structure, waits for someone whose role allows it (cause `role`). `approved`: an out-of-band
 * approval was redeemed, so the own limit no longer applies.
 */
export async function ownOnlyGate(
  ctx: ToolContext,
  siteId: string | undefined,
  decision: Decision,
  approved = false,
): Promise<Decision> {
  if (decision.kind === "deny" || decision.limit?.target !== "changeset" || approved || !siteId)
    return decision;
  const check = await ownOnlyPublish(ctx, siteId).catch(() => undefined);
  if (check?.ownOnly) return decision;
  const why = check ? describeOwnOnly(check) : "the site could not be read";
  return {
    kind: "approval-required",
    reason: `your role publishes only your own work, but ${why}`,
    cause: "role",
    limit: decision.limit,
  };
}

/**
 * What the store knows about a pending publish for the `auto`-mode check: new images riding with
 * articles (RFC-0004 §6.3), corrections (RFC-0019 §2.4) and derived gates added or moved earlier
 * on live articles (RFC-0042 §3.5), and entries whose blocks do not draw (RFC-0051 §4).
 */
async function autoPublishFacts(store: SiteGraphStore, siteId: string, pending: SnapshotDiff) {
  return {
    ridingAssets: await store.ridingAssets(siteId, pending),
    corrections: await store.correctingEntries(siteId, pending),
    expiries: await expiringEntries(store, siteId, pending),
    drops: await droppingEntries(store, siteId, pending),
  };
}

export interface AutoGate {
  readonly decision: Decision;
  /** The `auto`-mode check, when the decision offered it. */
  readonly autoCheck?: AutoCheck;
  /** Set when the check lets the publish through without a person (English, for the agent). */
  readonly autoNote?: string;
}

/**
 * `auto` mode: a publish that only adds or edits a few articles goes live without a person. When
 * the check fails, the decision keeps waiting and its reason names the rule that stopped it.
 */
export async function autoPublishGate(
  ctx: ToolContext,
  siteId: string | undefined,
  decision: Decision,
): Promise<AutoGate> {
  if (
    decision.kind !== "approval-required" ||
    decision.autoApprove !== "low-risk-publish" ||
    !siteId
  )
    return { decision };
  const pending = await ctx.store.pendingChanges(siteId);
  // New raster images used only by the articles in this publish ride along (RFC-0004 §6.3).
  const autoCheck = checkAutoPublish(pending, await autoPublishFacts(ctx.store, siteId, pending));
  if (autoCheck.lowRisk)
    return {
      decision,
      autoCheck,
      autoNote: `auto mode: published without approval (${describeAutoCheck(autoCheck)})`,
    };
  return {
    decision: {
      ...decision,
      reason: `auto mode waits for a person: ${describeAutoCheck(autoCheck)}`,
    },
    autoCheck,
  };
}
