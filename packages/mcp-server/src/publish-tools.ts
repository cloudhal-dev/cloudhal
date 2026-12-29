/** Snapshot, diff, preview, publish and rollback tools (approval-gated publishing). */

import { diffWithAuthors, notFolded, SnapshotSquashedError, squashedInto } from "@cloudhal/core-ts";
import { publishCounts, publishLines } from "./changes.ts";
import {
  id,
  mapError,
  obj,
  quote,
  requireSite,
  str,
  summaries,
  summarize,
  type ToolDefinition,
  ToolError,
} from "./common.ts";
import { SITE, SNAPSHOT_SUMMARY } from "./content-shared.ts";
import { pendingChangesTool } from "./pending-changes.ts";
import { previewDoc } from "./preview-doc.ts";
import { PREVIEW_UI_URI } from "./preview-view.ts";

const createSnapshotTool: ToolDefinition = {
  name: "create_snapshot",
  title: "Create snapshot",
  description: "Freeze the current state of the site as an immutable, labelled snapshot.",
  inputSchema: obj({ siteId: id, label: str("Short label, e.g. 'Before: retitle about page'") }, [
    "siteId",
  ]),
  outputSchema: obj({ snapshot: SNAPSHOT_SUMMARY }, ["snapshot"]),
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  scopes: ["content:draft:own"],
  handler: async (a, ctx) => {
    await requireSite(ctx, a.siteId as string);
    const snapshot = await ctx.store.createSnapshot(a.siteId as string, {
      actor: ctx.principal.actor,
      reason: "manual",
      ...(a.label ? { label: a.label as string } : {}),
    });
    return { snapshot: await summarize(ctx.store, snapshot) };
  },
};

const listSnapshotsTool: ToolDefinition = {
  name: "list_snapshots",
  title: "List snapshots",
  description:
    "Snapshots of a site, newest first, and which one is live. Each is a summary (counts, no node refs); diff_snapshots and diff_node compare two of them.",
  inputSchema: obj(
    { siteId: id, limit: { type: "integer", minimum: 1, maximum: 200, default: 20 } },
    ["siteId"],
  ),
  outputSchema: obj(
    {
      snapshots: { type: "array", items: SNAPSHOT_SUMMARY },
      publishedSnapshotId: { type: ["string", "null"] },
    },
    ["snapshots", "publishedSnapshotId"],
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
    return {
      snapshots: await summaries(ctx.store, site.id, (a.limit as number | undefined) ?? 20),
      publishedSnapshotId: site.publishedSnapshotId ?? null,
    };
  },
};

const diffSnapshotsTool: ToolDefinition = {
  name: "diff_snapshots",
  title: "Diff snapshots",
  description:
    "Added, changed and removed nodes between two snapshots, and who made each change. The site node is listed only when its settings differ: the live pointer, rev and updatedAt that every publish rewrites are not a change (the same rule as publish's approval). `authors` has one entry per node: `author` changed it last, `others` counts the other authors recorded in between, and `author: null` means that nobody was recorded (never assume that whoever took the snapshot made the change). `authors` is left out when `toSnapshotId` is not a later snapshot than `fromSnapshotId` in the same history, or more than 2,000 snapshots lie between them.",
  inputSchema: obj({ siteId: id, fromSnapshotId: id, toSnapshotId: id }, [
    "siteId",
    "fromSnapshotId",
    "toSnapshotId",
  ]),
  outputSchema: obj(
    {
      added: { type: "array" },
      removed: { type: "array" },
      changed: { type: "array" },
      authors: {
        type: "array",
        items: obj(
          {
            id,
            author: { type: ["object", "null"], description: "`{ kind, id, name? }`" },
            others: { type: "integer", minimum: 1 },
          },
          ["id", "author"],
        ),
      },
    },
    ["added", "removed", "changed"],
  ),
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  scopes: ["site:read"],
  handler: async (a, ctx) => {
    try {
      for (const id of [a.fromSnapshotId as string, a.toSnapshotId as string]) {
        if (!(await ctx.store.snapshotRefs.headerOf(a.siteId as string, id)))
          throw new ToolError("not_found", `snapshot ${id} not found`);
      }
      return await diffWithAuthors(ctx.store, a.fromSnapshotId as string, a.toSnapshotId as string);
    } catch (e) {
      if (e instanceof ToolError) throw e;
      mapError(e);
    }
  },
};

const previewPageTool: ToolDefinition = {
  name: "preview_page",
  title: "Preview page",
  description:
    "Render a page (or an article by entryId) to HTML as the site would show it, plus a preview link (signed, to the deployed site, or the `cloudhal dev` URL). To see how it looks in a browser, with screenshots and automatic checks, use render_page.",
  inputSchema: obj({ siteId: id, pageId: id, entryId: id }, ["siteId"]),
  outputSchema: obj(
    {
      title: { type: "string" },
      path: { type: "string" },
      html: { type: "string" },
      url: { type: ["string", "null"] },
    },
    ["title", "path", "html", "url"],
  ),
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  scopes: ["preview:create"],
  // RFC-0020 §6: MCP Apps hosts show the rendered page in Cloudhal's View.
  ui: { resourceUri: PREVIEW_UI_URI },
  handler: (a, ctx) => previewDoc(a, ctx),
};

const publishTool: ToolDefinition = {
  name: "publish",
  title: "Publish site",
  description:
    "Snapshot the current state and make it live. Waits for a person, except a low-risk article publish in `auto` mode (only articles added or edited, nothing removed, within the mode's limits; get_mode shows your mode).",
  inputSchema: obj({ siteId: id, label: str("Label for the published snapshot") }, ["siteId"]),
  outputSchema: obj({ site: SITE, snapshot: SNAPSHOT_SUMMARY }, ["site", "snapshot"]),
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: false,
  },
  scopes: ["site:publish"],
  own: "changeset",
  requiresApproval: true,
  approvalPrompt: async (a, ctx) => {
    const site = await requireSite(ctx, a.siteId as string);
    // What the person approves is what goes live: the current state against the live snapshot.
    const diff = await ctx.store.pendingChanges(site.id);
    const lines = await publishLines(ctx, diff, site);
    return `Publish "${quote(site.name)}" to production (${publishCounts(diff)} since the live version)?${lines.length ? `\n${lines.join("\n")}` : ""}`;
  },
  handler: async (a, ctx) => {
    const site = await requireSite(ctx, a.siteId as string);
    const snapshot = await ctx.store.createSnapshot(site.id, {
      actor: ctx.principal.actor,
      reason: "publish",
      ...(a.label ? { label: a.label as string } : {}),
    });
    try {
      return {
        site: await ctx.store.publish(site, snapshot.id),
        snapshot: await summarize(ctx.store, snapshot),
      };
    } catch (e) {
      mapError(e);
    }
  },
};

const rollbackTool: ToolDefinition = {
  name: "rollback",
  title: "Roll back site",
  description:
    "Point production at an earlier snapshot (must be an ancestor of the live one). Always asks for human approval. A snapshot with `squashedInto` was folded into a later one and has no content of its own: the call is refused with `snapshot_squashed` and names that one; after checking with the person, repeat it with `confirmSquashedInto` to roll back there.",
  inputSchema: obj(
    {
      siteId: id,
      snapshotId: id,
      confirmSquashedInto: {
        ...id,
        description: "Only for a folded snapshot: the id of its `squashedInto`, where it goes",
      },
    },
    ["siteId", "snapshotId"],
  ),
  outputSchema: obj({ site: SITE, snapshot: SNAPSHOT_SUMMARY }, ["site", "snapshot"]),
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: false,
  },
  scopes: ["site:rollback"],
  requiresApproval: true,
  // Nobody is asked to approve a rollback that would land somewhere the caller did not name.
  precheck: async (a, ctx) => {
    const into = await squashedInto(ctx.store.sql, a.snapshotId as string);
    if (into !== undefined && a.confirmSquashedInto !== into)
      mapError(new SnapshotSquashedError(a.snapshotId as string, into));
    // Approvals shows the confirmed id as the target, so it must be the real one.
    if (into === undefined && a.confirmSquashedInto !== undefined)
      throw new ToolError("invalid", notFolded(a.snapshotId as string));
  },
  approvalPrompt: async (a, ctx) => {
    const snap = await ctx.store.snapshotRefs.header(a.snapshotId as string);
    const into = await squashedInto(ctx.store.sql, a.snapshotId as string);
    if (into !== undefined) {
      const target = await ctx.store.snapshotRefs.header(into);
      return `Snapshot "${snap?.label ?? a.snapshotId}" (${snap?.createdAt ?? "unknown time"}) was folded into a later one. Roll back to that one instead, "${target?.label ?? into}" (${into}, ${target?.createdAt ?? "unknown time"})? The current live version stays in history.`;
    }
    return `Roll back to snapshot "${snap?.label ?? a.snapshotId}" (${snap?.createdAt ?? "unknown time"})? The current live version stays in history.`;
  },
  handler: async (a, ctx) => {
    const site = await requireSite(ctx, a.siteId as string);
    try {
      const rolled = await ctx.store.rollback(site, a.snapshotId as string, ctx.principal.actor, {
        confirmSquashedInto: a.confirmSquashedInto as string | undefined,
      });
      return { site: rolled.site, snapshot: await summarize(ctx.store, rolled.snapshot) };
    } catch (e) {
      if (
        e instanceof Error &&
        /not an ancestor|no published snapshot|not folded into/.test(e.message)
      )
        throw new ToolError("invalid", e.message);
      mapError(e);
    }
  },
};

/** create_snapshot … rollback, in `tools/list` order (`pending_changes` right before `publish`). */
export function publishTools(): ToolDefinition[] {
  return [
    createSnapshotTool,
    listSnapshotsTool,
    diffSnapshotsTool,
    previewPageTool,
    pendingChangesTool,
    publishTool,
    rollbackTool,
  ];
}

/** Moved to `publish-gate.ts` with the rest of the publish gate; kept here for importers. */
export { ownOnlyPublish } from "./publish-gate.ts";
