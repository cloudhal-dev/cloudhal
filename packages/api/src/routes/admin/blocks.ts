/**
 * RFC-0051 §2: `POST /api/admin/sites/:siteId/blocks/rename` ← `{ from, to, dryRun?, continued? }`
 * → the rename's result (`cloudhal blocks rename --remote`). The operator's only: it sits behind
 * `/api/admin`'s deployment-token check like the field operations, and no person or agent route
 * exists. The store's registry (the deployed theme) decides whether `to` is declared. Drafts only;
 * `done: false` when the budget ran out, then the CLI calls again with `continued: true`.
 */
import { renameBlockType } from "@cloudhal/core-ts";
import { Hono } from "hono";
import type { Env } from "../../context.ts";
import { badRequest } from "../../errors.ts";
import { param } from "../../params.ts";
import { NO_STORE, OPERATOR_ACTOR } from "./shared.ts";

const NAME_MAX = 64;

const flag = (b: Record<string, unknown>, key: string): boolean => {
  const v = b[key];
  if (v !== undefined && typeof v !== "boolean") throw badRequest(`${key} must be a boolean`);
  return v === true;
};

export function blocksAdminRoutes(): Hono<Env> {
  return new Hono<Env>().post("/sites/:siteId/blocks/rename", async (c) => {
    const b = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!b || typeof b !== "object" || Array.isArray(b))
      throw badRequest("a JSON body { from, to, dryRun?, continued? }");
    const { from, to } = b;
    if (typeof from !== "string" || typeof to !== "string" || !from || !to)
      throw badRequest("from and to are block type names");
    if (from.length > NAME_MAX || to.length > NAME_MAX) throw badRequest("a block name is short");
    const result = await renameBlockType(c.get("store"), param(c, "siteId"), {
      from,
      to,
      actor: OPERATOR_ACTOR,
      dryRun: flag(b, "dryRun"),
      continued: flag(b, "continued"),
    });
    return c.json(result, 200, NO_STORE);
  });
}
