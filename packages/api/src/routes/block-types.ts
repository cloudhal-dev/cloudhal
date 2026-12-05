/**
 * `/api/sites/:siteId/block-types` (RFC-0015 §6): the block registry of the renderer serving the
 * site — the built-ins and its theme's types — for Studio's "Add section" menu, generated forms
 * and surface outline. `content:read`. Since RFC-0051 §3 it is the site's own registry: on an admin
 * Worker the site Worker's manifest for that binding (an attached site's theme blocks), else the
 * installation's bundle.
 */
import { siteCatalogOf } from "@cloudhal/core-ts/surfaces";
import { Hono } from "hono";
import type { Env } from "../context.ts";
import { param } from "../params.ts";

export const blockTypes: Hono<Env> = new Hono<Env>().get("/", async (c) => {
  const { blocks } = await siteCatalogOf(c.get("store"), param(c, "siteId"));
  return c.json({ types: blocks.list() });
});
