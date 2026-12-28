/**
 * RFC-0051 §4 "Tools": `list_broken_blocks` (`content:read`) and `repair_blocks`
 * (`content:write`), over core-ts's `listBrokenBlocks` and `repairBrokenBlocks`.
 *
 * - Listing judges the draft by default (what agents edit and a repair writes); `state:
 *   "published"` reads what visitors get now. Paged by node: `limit` nodes, `nextCursor`.
 * - A repair writes drafts only, through the store's writers (CAS per node), takes one snapshot
 *   (reason `agentMutation`, like `autoSnapshot`) and never publishes. One call writes at most
 *   `REPAIR_BLOCKS_MAX_WRITES` nodes (#924); `nextCursor` goes on. It goes through the policy
 *   engine like every write (plan mode refuses, manual mode asks a person). Invariant 4: with
 *   `cloudhal blocks rename`, the only way read-time migrations reach the store.
 */
import {
  BROKEN_BLOCKS_MAX_IDS,
  BROKEN_BLOCKS_PAGE_LIMIT,
  listBrokenBlocks,
  REPAIR_BLOCKS_MAX_WRITES,
  repairBrokenBlocks,
} from "@cloudhal/core-ts";
import { DROP_REASONS } from "@cloudhal/core-ts/surfaces";
import {
  id,
  type JsonSchema,
  obj,
  requireSite,
  str,
  type ToolContext,
  type ToolDefinition,
} from "./common.ts";

const strings = { type: "array", items: { type: "string" } };

/** One broken block, as both tools report it. */
export const BROKEN_BLOCK: JsonSchema = obj(
  {
    nodeId: id,
    nodeKind: { type: "string", enum: ["site", "page", "contentEntry"] },
    title: { type: "string" },
    where: str("sections/<id>, footer, body or fields/<key> (a markdown field value)"),
    componentId: str(
      "The dropped node in `where`: <surfaceId>/<componentId>, a section id, a surface id (the whole surface), or ::<name>#<n> for a body directive",
    ),
    component: str("The component or block type as stored"),
    reason: { type: "string", enum: [...DROP_REASONS] },
    issues: strings,
    migratable: {
      type: "boolean",
      description: "repair_blocks would make it draw",
    },
  },
  ["nodeId", "nodeKind", "title", "where", "componentId", "reason", "issues", "migratable"],
);

const PAGING: JsonSchema = {
  limit: {
    type: "integer",
    minimum: 1,
    maximum: BROKEN_BLOCKS_PAGE_LIMIT,
    description: "Nodes (the site, pages, entries) to read in this call, default 100",
  },
  cursor: {
    type: "string",
    minLength: 1,
    maxLength: 32,
    description: "nextCursor from the previous call (same arguments otherwise)",
  },
  nodeIds: {
    type: "array",
    minItems: 1,
    maxItems: BROKEN_BLOCKS_MAX_IDS,
    uniqueItems: true,
    items: id,
    description: "Only these pages, entries or the site (its footer region); no paging",
  },
};

const listBrokenBlocksTool: ToolDefinition = {
  name: "list_broken_blocks",
  title: "List broken blocks",
  description:
    "Blocks and components the site no longer draws (RFC-0051): stored content that stopped fitting the site's catalog after a theme or catalog change, so the page shows a gap (a reason-only marker on the live site). Covers page sections and surfaces, rich text, entry bodies and markdown fields, and the footer region. `reason`: unknown (no catalog of the site has the name), props (its props or visibility do not check), structure (the surface does not hold together; all of it goes), removed (the catalog removed it without a migration). `migratable`: repair_blocks would fix it; fix the others by hand (patch_draft, update_page, edit_body) or replace them. Judges the draft unless `state` is published. Paged by node: pass nextCursor back. When `unconfirmed` is true the site's Worker has not told Cloudhal its blocks, so the theme's own blocks are not judged. Read-only.",
  inputSchema: obj(
    {
      siteId: id,
      state: {
        type: "string",
        enum: ["draft", "published"],
        description: "draft (default): what you edit; published: what visitors get now",
      },
      ...PAGING,
    },
    ["siteId"],
  ),
  outputSchema: obj(
    {
      siteId: id,
      state: { type: "string", enum: ["draft", "published"] },
      catalogVersion: { type: "string" },
      unconfirmed: { type: "boolean" },
      blocks: { type: "array", items: BROKEN_BLOCK },
      scanned: { type: "integer" },
      nodes: { type: "integer" },
      nextCursor: { type: "string" },
    },
    ["siteId", "state", "catalogVersion", "unconfirmed", "blocks", "scanned", "nodes"],
  ),
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  scopes: ["content:read"],
  handler: async (a, ctx: ToolContext) => {
    const site = await requireSite(ctx, a.siteId as string);
    return listBrokenBlocks(ctx.store, site.id, {
      state: a.state as "draft" | "published" | undefined,
      nodeIds: a.nodeIds as string[] | undefined,
      limit: a.limit as number | undefined,
      cursor: a.cursor as string | undefined,
    });
  },
};

const repairBlocksTool: ToolDefinition = {
  name: "repair_blocks",
  title: "Repair broken blocks",
  description: `Fix the broken blocks list_broken_blocks marks \`migratable\`, in the drafts: the catalog's migrations, then deterministic repairs (unknown props deleted, missing required settings filled from the type's example, motion and child lists fixed; every change is listed in \`notes\`). Never guesses a component name and never rewrites markdown. Each node is written against the revision read (a node changed meanwhile is skipped and listed in \`skipped\`); \`left\` lists the broken blocks it could not fix. One snapshot follows the writes. Never publishes. \`dryRun\` reports without writing. Paged by node like list_broken_blocks; one call writes at most ${REPAIR_BLOCKS_MAX_WRITES} nodes, whatever \`limit\` is. While there is a nextCursor, nodes remain: call again with it.`,
  inputSchema: obj(
    {
      siteId: id,
      dryRun: { type: "boolean", description: "Report what would change; write nothing" },
      ...PAGING,
    },
    ["siteId"],
  ),
  outputSchema: obj(
    {
      siteId: id,
      dryRun: { type: "boolean" },
      repaired: {
        type: "array",
        items: obj(
          {
            nodeId: id,
            nodeKind: { type: "string", enum: ["site", "page", "contentEntry"] },
            title: { type: "string" },
            fixed: strings,
            notes: strings,
          },
          ["nodeId", "nodeKind", "title", "fixed", "notes"],
        ),
      },
      left: { type: "array", items: BROKEN_BLOCK },
      skipped: {
        type: "array",
        items: obj({ nodeId: id, reason: { type: "string" } }, ["nodeId", "reason"]),
      },
      written: { type: "integer" },
      scanned: { type: "integer" },
      nodes: { type: "integer" },
      nextCursor: { type: "string" },
      snapshot: obj({ id: str("The snapshot taken after the writes (list_snapshots, rollback)") }, [
        "id",
      ]),
    },
    ["siteId", "dryRun", "repaired", "left", "skipped", "written", "scanned", "nodes"],
  ),
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  scopes: ["content:write"],
  handler: async (a, ctx: ToolContext) => {
    const site = await requireSite(ctx, a.siteId as string);
    const actor = ctx.principal.actor;
    const { snapshotId, ...result } = await repairBrokenBlocks(ctx.store, site.id, {
      actor,
      via: "mcp",
      nodeIds: a.nodeIds as string[] | undefined,
      limit: a.limit as number | undefined,
      cursor: a.cursor as string | undefined,
      dryRun: a.dryRun === true,
      snapshot: {
        reason: "agentMutation",
        label: `repair_blocks by ${actor.name ?? actor.id}`,
      },
    });
    // `snapshot.id` links the call's audit row to the snapshot (`runTool`)
    return { ...result, ...(snapshotId ? { snapshot: { id: snapshotId } } : {}) };
  },
};

/** list_broken_blocks, repair_blocks, in `tools/list` order. */
export function brokenBlockTools(): ToolDefinition[] {
  return [listBrokenBlocksTool, repairBlocksTool];
}
