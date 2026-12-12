/**
 * One node's history and its selective revert (RFC-0059 §1.6).
 *
 * - `node_history` lists what each snapshot did to one node (`node_history`, migration 0041),
 *   newest first: the hashes `revert_node` takes.
 * - `revert_node` writes a page's or an article's body at such a hash back to the working copy
 *   through the same writer `update_page` and `update_entry` use (CAS on `rev`, own limits, catalog
 *   and form checks, the agents' markdown-only rule), then snapshots with `cloudhal.revert`. It is
 *   `git checkout <sha> -- <file>`: nothing in the history changes.
 */
import type { ContentEntry, Page } from "@cloudhal/core-contracts";
import {
  isRevertRefusal,
  type NodeHistoryEntry,
  nodeHistory,
  type RevertTarget,
  revertTarget,
} from "@cloudhal/core-ts";
import { catalogReport, catalogWarnings, unknownBlocks } from "./catalog-report.ts";
import {
  autoSnapshot,
  entryLimitCheck,
  id,
  mapError,
  notifyBuild,
  obj,
  quote,
  requireSite,
  type ToolContext,
  type ToolDefinition,
  ToolError,
} from "./common.ts";
import { ENTRY, mcpWriter, PAGE, SNAPSHOT_SUMMARY } from "./content-shared.ts";
import { reportDeltas } from "./entry-terms.ts";
import { checkSectionQueries } from "./section-queries.ts";

const HASH_INPUT = {
  type: "string",
  minLength: 64,
  maxLength: 64,
  pattern: "^[0-9a-f]{64}$",
  description: "A body hash from node_history (64 lower-case hex digits)",
};

const HISTORY_ENTRY = obj(
  {
    snapshotId: { type: "string" },
    kind: { type: "string" },
    change: { type: "string", enum: ["added", "changed", "removed"] },
    rev: { type: "integer" },
    hash: { type: "string" },
    reason: { type: "string" },
    actor: { type: "object" },
    createdAt: { type: "string" },
  },
  ["snapshotId", "kind", "change", "rev", "hash", "reason", "actor", "createdAt"],
);

const nodeHistoryTool: ToolDefinition = {
  name: "node_history",
  title: "History of a page or article",
  description:
    "What each snapshot did to one node, newest first: `added`, `changed` or `removed`, with the node's `rev` and body `hash`, why (`reason`), who and when. The table starts with RFC-0059: older changes are only in the snapshots (list_snapshots, diff_node). Pass an `added` or `changed` hash to revert_node to restore that version; `cursor` pages to older entries.",
  inputSchema: obj(
    {
      siteId: id,
      nodeId: id,
      limit: { type: "integer", minimum: 1, maximum: 200, description: "Default 50" },
      cursor: { type: "string", maxLength: 200, description: "From the previous answer" },
    },
    ["siteId", "nodeId"],
  ),
  outputSchema: obj(
    { entries: { type: "array", items: HISTORY_ENTRY }, cursor: { type: "string" } },
    ["entries"],
  ),
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  scopes: ["content:read"],
  handler: async (a, ctx) => {
    const siteId = a.siteId as string;
    await requireSite(ctx, siteId);
    try {
      const page = await nodeHistory(ctx.store.sql, siteId, a.nodeId as string, {
        limit: a.limit as number | undefined,
        cursor: a.cursor as string | undefined,
      });
      return {
        entries: page.entries.map((e: NodeHistoryEntry) => ({ ...e })),
        ...(page.cursor ? { cursor: page.cursor } : {}),
      };
    } catch (e) {
      if (e instanceof Error && e.message === "invalid node history cursor")
        throw new ToolError("invalid", "cursor is not one node_history gave; start without it");
      mapError(e);
    }
  },
};

/** Agents write markdown only (security review H3): restoring raw HTML a person wrote is theirs. */
function assertNoNewHtml(target: RevertTarget): void {
  const refuse = (what: string) =>
    new ToolError(
      "invalid",
      `that version has ${what} in HTML, which differs from the current one; only a person can restore HTML in Studio`,
    );
  if (target.kind === "contentEntry") {
    const { body, current } = target;
    if (
      body.body.format !== "markdown" &&
      (body.body.format !== current.body.format || body.body.value !== current.body.value)
    )
      throw refuse("its body");
    return;
  }
  const now = new Map(target.current.sections.map((s) => [s.id, s]));
  for (const s of target.body.sections) {
    if (s.kind !== "richText" || s.format === "markdown") continue;
    const c = now.get(s.id);
    if (c?.kind !== "richText" || c.format !== s.format || c.body !== s.body)
      throw refuse(`section ${s.id}`);
  }
}

/** The refusals an edit of the same node meets before anything is written (precheck and handler). */
async function checkRevert(ctx: ToolContext, target: RevertTarget): Promise<void> {
  assertNoNewHtml(target);
  if (target.kind === "page") {
    if (ctx.limit)
      throw new ToolError(
        "denied",
        "pages are edited by Editors; you may revert your own articles",
      );
    await checkSectionQueries(
      ctx,
      target.current.siteId,
      target.body.sections,
      target.current.sections,
    );
    return;
  }
  const { body } = target;
  await entryLimitCheck(ctx, "update", target.current, {
    author: body.author,
    status: body.status,
    ...(body.publishedAt ? { publishedAt: body.publishedAt } : {}),
  });
}

const targetOf = (a: Record<string, unknown>, ctx: ToolContext) =>
  revertTarget(ctx.store, {
    siteId: a.siteId as string,
    nodeId: a.nodeId as string,
    hash: a.hash,
    rev: a.rev as number,
  });

/** The version to write, checked: refusals as tool errors, a stale `rev` as `conflict`. */
async function plannedRevert(a: Record<string, unknown>, ctx: ToolContext): Promise<RevertTarget> {
  const target = await targetOf(a, ctx);
  if (isRevertRefusal(target)) throw new ToolError(target.refused, target.message);
  const { current } = target;
  if (current.rev !== a.rev)
    throw new ToolError(
      "conflict",
      `${target.kind === "page" ? "page" : "entry"} ${current.id} is at rev ${current.rev}, you sent ${a.rev}; reload and retry`,
    );
  await checkRevert(ctx, target);
  return target;
}

async function writeRevert(ctx: ToolContext, target: RevertTarget) {
  const report = catalogReport();
  const options = { writer: mcpWriter(ctx), ...report.options };
  if (target.kind === "contentEntry") {
    const entry: ContentEntry = await ctx.store.updateContentEntry(target.body, options);
    await reportDeltas(ctx, target.current, entry);
    return { written: { entry }, output: report.output() };
  }
  const page: Page = await ctx.store.updatePage(target.body, options);
  await notifyBuild(() =>
    ctx.build?.pageChanged({
      siteId: page.siteId,
      page,
      tool: "revert_node",
      actor: ctx.principal.actor,
    }),
  );
  return { written: { page }, output: report.output() };
}

const revertNodeTool: ToolDefinition = {
  name: "revert_node",
  title: "Restore an earlier version of a page or article",
  description:
    "Restore one page or article to its content at `hash` (from node_history: an `added` or `changed` entry) as a new draft version: its content (title, body or sections, slug or path, terms, fields, SEO) is written back to the working copy like an edit (current `rev` required, same checks), while its status, dates, gates, author and corrections stay as they are now; a snapshot follows. Nothing is deleted: every snapshot keeps every version, so a revert can itself be reverted. Restoring deleted nodes and other kinds is not supported. Goes live with the next publish.",
  inputSchema: obj(
    {
      siteId: id,
      nodeId: id,
      hash: HASH_INPUT,
      rev: { type: "integer", minimum: 0, description: "The node's current rev" },
    },
    ["siteId", "nodeId", "hash", "rev"],
  ),
  outputSchema: obj(
    {
      entry: ENTRY,
      page: PAGE,
      snapshot: SNAPSHOT_SUMMARY,
      unknownBlocks,
      warnings: catalogWarnings,
    },
    ["snapshot"],
  ),
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  // The same as editing that node: `update_entry`'s own limit for articles, `update_page`'s full
  // `content:write` for pages (checked in `checkRevert`).
  scopes: ["content:write"],
  own: "entry",
  precheck: async (a, ctx) => {
    const target = await targetOf(a, ctx);
    if (!isRevertRefusal(target)) await checkRevert(ctx, target);
  },
  approvalPrompt: async (a, ctx) => {
    const target = await targetOf(a, ctx).catch(() => undefined);
    const hash = typeof a.hash === "string" ? a.hash.slice(0, 12) : "";
    if (!target || isRevertRefusal(target)) return `Restore ${a.nodeId} to version ${hash}?`;
    const what = target.kind === "page" ? "page" : "article";
    return `Restore ${what} "${quote(target.current.title)}" to its version ${hash} ("${quote(target.body.title)}")?`;
  },
  handler: async (a, ctx) => {
    const target = await plannedRevert(a, ctx);
    try {
      const { written, output } = await writeRevert(ctx, target);
      const snapshot = await autoSnapshot(ctx, a.siteId as string, "revert_node", {
        "cloudhal.revert": a.hash as string,
      });
      return { ...written, snapshot, ...output };
    } catch (e) {
      mapError(e);
    }
  },
};

/** RFC-0059 §1.6, after `diff_node`. */
export function historyTools(): ToolDefinition[] {
  return [nodeHistoryTool, revertNodeTool];
}
