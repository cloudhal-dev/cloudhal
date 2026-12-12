/**
 * `pending_changes` (#279): what a `publish` of the current state would change against the live
 * snapshot, before anyone publishes. The diff is `pendingChanges` (publish bookkeeping left out,
 * held nodes at their live version), the lines are the `publish` approval prompt's, every node
 * names the fields that changed, and the approval part runs the same gate as `publish`: the
 * policy's decision, the own-only rule and `auto` mode's low-risk check (`publish-gate.ts`).
 */
import type { Decision } from "@cloudhal/agent-runtime";
import { describeAutoCheck } from "@cloudhal/agent-runtime";
import type { NodeRef } from "@cloudhal/core-contracts";
import type { SnapshotDiff } from "@cloudhal/core-ts";
import { changedFields } from "./body-tools.ts";
import { publishCounts, publishLines } from "./changes.ts";
import { id, obj, requireSite, type ToolContext, type ToolDefinition } from "./common.ts";
import { autoPublishGate, formsPublishGate, ownOnlyGate } from "./publish-gate.ts";

/** At most this many nodes are listed; `more` counts the rest (as `diff_node`, one site at a time). */
export const PENDING_NODE_LIMIT = 200;

type Getter = (ctx: ToolContext, id: string) => Promise<object | undefined>;
/** The working copy of a node by its kind. */
const CURRENT: Record<string, Getter> = {
  site: (ctx, i) => ctx.store.getSite(i),
  page: (ctx, i) => ctx.store.getPage(i),
  contentEntry: (ctx, i) => ctx.store.getContentEntry(i),
  taxonomy: (ctx, i) => ctx.store.getTaxonomy(i),
  term: (ctx, i) => ctx.store.getTerm(i),
  redirect: (ctx, i) => ctx.store.getRedirect(i),
  menu: (ctx, i) => ctx.store.getMenu(i),
  asset: (ctx, i) => ctx.store.getAsset(i),
};

interface PendingNode {
  change: "added" | "changed" | "removed";
  kind: string;
  id: string;
  /** A changed node's top-level fields that differ from the live version. */
  fields?: string[];
}

/** The site node's live pointer moves with every publish: never a field to explain (#248). */
const SITE_BOOKKEEPING = ["publishedSnapshotId"];

async function fieldsOf(
  ctx: ToolContext,
  siteId: string,
  before: NodeRef,
  after: NodeRef,
): Promise<string[]> {
  const was = await ctx.store.readSnapshotNode(before, siteId).catch(() => undefined);
  const now = await CURRENT[after.kind]?.(ctx, after.id);
  return changedFields(was, now, after.kind === "site" ? SITE_BOOKKEEPING : []);
}

async function pendingNodes(ctx: ToolContext, siteId: string, diff: SnapshotDiff) {
  const all: { change: PendingNode["change"]; ref: NodeRef; before?: NodeRef }[] = [
    ...diff.added.map((ref) => ({ change: "added" as const, ref })),
    ...diff.changed.map((c) => ({ change: "changed" as const, ref: c.after, before: c.before })),
    ...diff.removed.map((ref) => ({ change: "removed" as const, ref })),
  ];
  const nodes: PendingNode[] = [];
  for (const { change, ref, before } of all.slice(0, PENDING_NODE_LIMIT))
    nodes.push({
      change,
      kind: ref.kind,
      id: ref.id,
      ...(before ? { fields: await fieldsOf(ctx, siteId, before, ref) } : {}),
    });
  return { nodes, more: Math.max(0, all.length - PENDING_NODE_LIMIT) };
}

/** Whether the caller's `publish` would go live at once, wait for a person, or be refused. */
async function publishApproval(ctx: ToolContext, siteId: string) {
  if (!ctx.policy) return { verdict: "unknown" as const, reason: "no policy engine in this call" };
  let decision: Decision = ctx.policy.evaluate(ctx.principal, "publish", { args: { siteId } });
  decision = await ownOnlyGate(ctx, siteId, decision);
  const gate = await autoPublishGate(ctx, siteId, decision);
  // RFC-0053 §6: after the `auto` check, so its `forms` code is still reported.
  decision = await formsPublishGate(ctx, siteId, gate.decision);
  if (decision.kind === "deny") return { verdict: "refused" as const, reason: decision.reason };
  if (decision.kind === "approval-required" && !gate.autoNote)
    return {
      verdict: "asks-a-person" as const,
      reason: decision.reason,
      cause: decision.cause,
      ...(gate.autoCheck ? { autoCheck: describeAutoCheck(gate.autoCheck) } : {}),
    };
  return {
    verdict: "publishes" as const,
    ...(gate.autoNote ? { reason: gate.autoNote } : {}),
  };
}

const NODE = obj(
  {
    change: { type: "string", enum: ["added", "changed", "removed"] },
    kind: { type: "string" },
    id: { type: "string" },
    fields: { type: "array", items: { type: "string" } },
  },
  ["change", "kind", "id"],
);

export const pendingChangesTool: ToolDefinition = {
  name: "pending_changes",
  title: "What a publish would change",
  description:
    "Before `publish`: what publishing the current state would change against the live version. `lines` are the approval prompt's lines, `nodes` every node with the fields that changed (`diff_node` shows a page's or article's body block by block), and `approval` whether your `publish` would go live at once (`publishes`), wait for a person (`asks-a-person`, with the reason and, in `auto` mode, the rule that stopped it) or be refused. Needs no snapshot ids.",
  inputSchema: obj({ siteId: id }, ["siteId"]),
  outputSchema: obj(
    {
      live: {
        type: "string",
        description: "The live snapshot, or `none` before the first publish",
      },
      counts: obj(
        {
          added: { type: "integer" },
          changed: { type: "integer" },
          removed: { type: "integer" },
        },
        ["added", "changed", "removed"],
      ),
      summary: { type: "string" },
      lines: { type: "array", items: { type: "string" } },
      nodes: { type: "array", items: NODE },
      more: { type: "integer", description: "Nodes past the first 200, not listed" },
      approval: obj(
        {
          verdict: { type: "string", enum: ["publishes", "asks-a-person", "refused", "unknown"] },
          reason: { type: "string" },
          cause: { type: "string" },
          autoCheck: { type: "string" },
        },
        ["verdict"],
      ),
    },
    ["live", "counts", "summary", "lines", "nodes", "approval"],
  ),
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  scopes: ["site:read"],
  handler: async (a, ctx) => {
    const site = await requireSite(ctx, a.siteId as string);
    const diff = await ctx.store.pendingChanges(site.id);
    const { nodes, more } = await pendingNodes(ctx, site.id, diff);
    return {
      live: site.publishedSnapshotId ?? "none",
      counts: {
        added: diff.added.length,
        changed: diff.changed.length,
        removed: diff.removed.length,
      },
      summary: `${publishCounts(diff)} since the live version`,
      lines: await publishLines(ctx, diff, site),
      nodes,
      ...(more ? { more } : {}),
      approval: await publishApproval(ctx, site.id),
    };
  },
};
