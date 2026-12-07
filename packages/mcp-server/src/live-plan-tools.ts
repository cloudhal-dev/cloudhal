/**
 * RFC-0058 §6a.5's work items (phase B3): an orchestrator posts its decomposition with
 * `plan_work`, sub-agents take items with `claim_work {workItemId}`, and `update_work` marks an
 * item done or abandoned or moves it. Items live in the node's room beside its claims.
 *
 * Scopes (§7): as `claim_work`, without `content:propose` — `content:write`, or its own variants
 * on one's own article.
 */
import type { PlanItemInput } from "@cloudhal/core-ts/live";
import { obj, type ToolDefinition, ToolError } from "./common.ts";
import {
  askRoom,
  COORD_ANSWER,
  COORDINATION,
  INTENT,
  locatorsOf,
  nodeShape,
  resultOf,
  SCOPE,
  TARGET,
  targetOf,
  WORK_ITEM_ID,
} from "./live-coord.ts";

const site = { type: "string", minLength: 1 };
const ORDER = { type: "integer", minimum: 0, description: "Place on the board (0 first)" };
/** Most items one `plan_work` call posts (a node holds at most 200). */
const PLAN_MAX = 50;

const ITEM = obj(
  {
    scope: SCOPE,
    intent: INTENT,
    order: ORDER,
    parentId: { ...WORK_ITEM_ID, description: "An item already on the board" },
    parent: {
      type: "integer",
      minimum: 0,
      description: "Or an earlier item of this call, by its index",
    },
  },
  ["scope", "intent"],
);

function planWork(): ToolDefinition {
  return {
    name: "plan_work",
    title: "Post planned work",
    description:
      "Post your plan for a node as work items people and agents can see: each a scope and an intent, in order, optionally under a parent. Your sub-agents take items with claim_work {workItemId}; a released claim marks its item done, an expired one puts it back. Planning claims nothing by itself.",
    inputSchema: obj(
      {
        siteId: site,
        target: TARGET,
        items: { type: "array", minItems: 1, maxItems: PLAN_MAX, items: ITEM },
      },
      ["siteId", "target", "items"],
    ),
    outputSchema: COORD_ANSWER,
    annotations: COORDINATION,
    scopes: ["content:write"],
    own: "entry",
    handler: async (a, ctx) => {
      const siteId = a.siteId as string;
      const node = targetOf(a.target);
      if (!Array.isArray(a.items) || a.items.length === 0 || a.items.length > PLAN_MAX)
        throw new ToolError("invalid", `items: 1–${PLAN_MAX} work items`);
      await nodeShape(ctx, siteId, node);
      const items = a.items.map((raw): PlanItemInput => {
        const item = raw as Record<string, unknown>;
        return {
          scope: locatorsOf(siteId, node, item.scope),
          intent: typeof item.intent === "string" ? item.intent : "",
          ...(typeof item.order === "number" ? { order: item.order } : {}),
          ...(typeof item.parentId === "string" ? { parentId: item.parentId } : {}),
          ...(typeof item.parent === "number" ? { parent: item.parent } : {}),
        };
      });
      const op = { op: "plan" as const, items };
      return resultOf(await askRoom(ctx, { siteId, node, tool: "plan_work", op }));
    },
  };
}

function updateWork(): ToolDefinition {
  return {
    name: "update_work",
    title: "Update a work item",
    description:
      "Mark a planned work item done or abandoned, put it back to planned, or move it (order). An active item follows its claim: release the claim instead.",
    inputSchema: obj(
      {
        siteId: site,
        target: TARGET,
        workItemId: WORK_ITEM_ID,
        state: { type: "string", enum: ["planned", "done", "abandoned"] },
        order: ORDER,
      },
      ["siteId", "target", "workItemId"],
    ),
    outputSchema: COORD_ANSWER,
    annotations: { ...COORDINATION, idempotentHint: true },
    scopes: ["content:write"],
    own: "entry",
    handler: async (a, ctx) => {
      const siteId = a.siteId as string;
      const node = targetOf(a.target);
      const state = a.state as "planned" | "done" | "abandoned" | undefined;
      if (state === undefined && typeof a.order !== "number")
        throw new ToolError("invalid", "update_work needs state or order");
      await nodeShape(ctx, siteId, node);
      const op = {
        op: "update" as const,
        workItemId: a.workItemId as string,
        ...(state ? { state } : {}),
        ...(typeof a.order === "number" ? { order: a.order } : {}),
      };
      return resultOf(await askRoom(ctx, { siteId, node, tool: "update_work", op }));
    },
  };
}

/** The work item tools, in `tools/list` order. */
export function planTools(): ToolDefinition[] {
  return [planWork(), updateWork()];
}
