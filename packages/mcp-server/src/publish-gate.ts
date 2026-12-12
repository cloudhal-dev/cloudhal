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
  holds,
  ownOnlyChangeSet,
} from "@cloudhal/agent-runtime";
import {
  droppingEntries,
  expiringEntries,
  type FormChange,
  formChangeNodes,
  formRefOf,
  formsMissingNotice,
  pendingFormChanges,
  type SiteGraphStore,
  type SnapshotDiff,
} from "@cloudhal/core-ts";
import { needsPerson } from "@cloudhal/core-ts/surfaces";
import { formsPublishProblem } from "@cloudhal/forms";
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
      before: (ref) => store.readSnapshotNode(ref, siteId).catch(() => undefined),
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
 * on live articles (RFC-0042 §3.5), entries whose blocks do not draw (RFC-0051 §4), and nodes
 * that add or change a reader form (RFC-0053 §6).
 */
async function autoPublishFacts(store: SiteGraphStore, siteId: string, pending: SnapshotDiff) {
  return {
    ridingAssets: await store.ridingAssets(siteId, pending),
    corrections: await store.correctingEntries(siteId, pending),
    expiries: await expiringEntries(store, siteId, pending),
    drops: await droppingEntries(store, siteId, pending),
    forms: formChangeNodes(await pendingFormChanges(store, siteId, pending)),
  };
}

/**
 * The gates `runTool` puts in front of a call besides the policy: the own-only rule, and for
 * `publish` the reader-form rule (RFC-0053 §6). `approved`: an approval was redeemed or confirmed.
 */
export async function publishGates(
  ctx: ToolContext,
  call: {
    tool: string;
    siteId?: string | undefined;
    approved?: boolean | undefined;
    confirmed?: boolean | undefined;
  },
  decision: Decision,
): Promise<Decision> {
  const own = await ownOnlyGate(ctx, call.siteId, decision, call.approved);
  if (call.tool !== "publish") return own;
  return formsPublishGate(ctx, call.siteId, own, call.approved === true || call.confirmed === true);
}

/**
 * RFC-0053 §6 (kept by RFC-0057 §6): a publish that adds or changes a reader form waits for a
 * person who holds `forms:write`, in every mode, `bypass` included; the approval check asks the
 * person deciding for the scope. A person calling over MCP publishes it only with the scope.
 * `approved`: a person's approval was redeemed or confirmed.
 */
export async function formsPublishGate(
  ctx: ToolContext,
  siteId: string | undefined,
  decision: Decision,
  approved = false,
): Promise<Decision> {
  if (decision.kind === "deny" || !siteId) return decision;
  const changes = await pendingFormChanges(
    ctx.store,
    siteId,
    await ctx.store.pendingChanges(siteId),
  );
  if (changes.length === 0) return decision;
  // RFC-0053 §7: a Form asking for personal data goes live only with its purpose's notice.
  const unnoticed = formsMissingNotice(await ctx.store.getSite(siteId), changes);
  if (unnoticed.length > 0)
    return {
      kind: "deny",
      reason: `needs a person (forms_notice_missing): this publish adds or changes a reader form that asks for personal data (${unnoticed.map((c) => `${c.node.id}:${c.ref}`).join(", ")}) but the site has no notice for its purpose (${[...new Set(unnoticed.map((c) => c.purpose))].join(", ")}); stop and ask a person to ${needsPerson("forms_notice_missing").action}, then publish again`,
    };
  // RFC-0057 §6: checked again when an approval is carried out, since settings may have changed.
  const delivery = await formsDeliveryDenial(ctx, siteId, changes);
  if (delivery) return delivery;
  if (approved) return decision;
  const forms = changes.map((c) => `${c.node.id}:${c.ref}`).join(", ");
  if (ctx.principal.actor.kind !== "agent" && !holds(ctx.principal.scopes, "forms:write"))
    return {
      kind: "deny",
      reason: `missing scope forms:write: this publish adds or changes a reader form (${forms})`,
      code: "missing_scope",
      missing: ["forms:write"],
    };
  if (ctx.principal.actor.kind !== "agent" && decision.kind === "allow") return decision;
  // Waits with cause `tool`: `auto`'s low-risk path never applies to it.
  return {
    kind: "approval-required",
    reason: `it adds or changes a reader form (${forms}): a person who holds forms:write approves it, in every mode`,
    cause: "tool",
    ...(decision.limit ? { limit: decision.limit } : {}),
  };
}

/**
 * RFC-0057 §6: a Form goes live only where its posts can go — the site's forms on, and a
 * destination naming it. Either is a person's fix ("needs a person"), so the publish is refused
 * rather than queued. Without form settings on this server (`ctx.forms`) the Forms render
 * disabled and nothing is refused here.
 */
async function formsDeliveryDenial(
  ctx: ToolContext,
  siteId: string,
  changes: readonly FormChange[],
): Promise<Decision | undefined> {
  if (!ctx.forms) return undefined;
  const problem = formsPublishProblem(await ctx.forms.settings(siteId), changes.map(formRefOf));
  if (!problem) return undefined;
  const forms = problem.forms.map((f) => `${f.nodeId}:${f.surfaceId}:${f.componentId}`).join(", ");
  const { action } = needsPerson(problem.code);
  const why =
    problem.code === "forms_off"
      ? "the site's forms are off"
      : "no destination of the site's form settings names it";
  return {
    kind: "deny",
    reason: `needs a person (${problem.code}): this publish adds or changes a reader form (${forms}) but ${why}; stop and ask a person to ${action}, then publish again`,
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
