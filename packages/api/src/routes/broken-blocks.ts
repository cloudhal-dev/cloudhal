/**
 * `/api/sites/:siteId/broken-blocks` (RFC-0051 §4 "Tools"), for Studio's health view and the
 * editors' banner. People only, like every REST route; agents use `list_broken_blocks` and
 * `repair_blocks`.
 *
 * - `GET ?state=draft|published&limit&cursor&nodeId=<id>[&nodeId=…]` (`content:read`) → one page
 *   of broken blocks (core-ts `listBrokenBlocks`): the draft by default, paged by node.
 * - `POST /repair` ← `{ nodeIds?, limit?, cursor?, dryRun? }` (`content:write`) → what it fixed,
 *   left and skipped (`repairBrokenBlocks`): the drafts only, through the store's writers, one
 *   snapshot (reason `manual`) after the writes, audited as `repair_blocks`. Never publishes. One
 *   request writes at most `REPAIR_BLOCKS_MAX_WRITES` nodes (#924), whatever `limit` is: while the
 *   answer has a `nextCursor`, nodes remain, and the next request goes on from it.
 */
import {
  BROKEN_BLOCKS_MAX_IDS,
  BROKEN_BLOCKS_PAGE_LIMIT,
  listBrokenBlocks,
  repairBrokenBlocks,
} from "@cloudhal/core-ts";
import { type Context, Hono } from "hono";
import type { Env } from "../context.ts";
import { badRequest, notFound } from "../errors.ts";
import { writerOf } from "../governance.ts";
import { param } from "../params.ts";

const ID = /^[a-z]+_[A-Za-z0-9]{6,32}$/;

function limitOf(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > BROKEN_BLOCKS_PAGE_LIMIT)
    throw badRequest(`limit: a whole number from 1 to ${BROKEN_BLOCKS_PAGE_LIMIT}`);
  return n;
}

function cursorOf(raw: unknown): string | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (typeof raw !== "string" || raw.length > 32) throw badRequest("cursor: nextCursor as given");
  return raw;
}

function idsOf(raw: unknown): string[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > BROKEN_BLOCKS_MAX_IDS)
    throw badRequest(`nodeIds: 1 to ${BROKEN_BLOCKS_MAX_IDS} node ids`);
  if (!raw.every((v) => typeof v === "string" && ID.test(v))) throw badRequest("nodeIds: node ids");
  return raw as string[];
}

async function requireSite(c: Context<Env>): Promise<string> {
  const siteId = param(c, "siteId");
  if (!(await c.get("store").getSite(siteId))) throw notFound("site not found");
  return siteId;
}

export const brokenBlocks: Hono<Env> = new Hono<Env>()
  .get("/", async (c) => {
    const siteId = await requireSite(c);
    const state = c.req.query("state") ?? "draft";
    if (state !== "draft" && state !== "published") throw badRequest("state: draft or published");
    const nodeIds = c.req.queries("nodeId");
    const page = await listBrokenBlocks(c.get("store"), siteId, {
      state,
      limit: limitOf(c.req.query("limit")),
      cursor: cursorOf(c.req.query("cursor")),
      ...(nodeIds?.length ? { nodeIds: idsOf(nodeIds) } : {}),
    });
    return c.json(page);
  })
  .post("/repair", async (c) => {
    const siteId = await requireSite(c);
    const b = ((await c.req.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
    if (typeof b !== "object" || Array.isArray(b)) throw badRequest("a JSON object");
    if (b.dryRun !== undefined && typeof b.dryRun !== "boolean")
      throw badRequest("dryRun: true or false");
    const writer = writerOf(c);
    const started = Date.now();
    const result = await repairBrokenBlocks(c.get("store"), siteId, {
      actor: writer.actor,
      via: writer.via,
      nodeIds: idsOf(b.nodeIds),
      limit: limitOf(b.limit),
      cursor: cursorOf(b.cursor),
      dryRun: b.dryRun === true,
      snapshot: { reason: "manual", label: "repair_blocks" },
    });
    if (result.written > 0)
      await c.get("audit")?.record({
        at: new Date().toISOString(),
        actor: writer.actor,
        siteId,
        tool: "repair_blocks",
        decision: "allow",
        outcome: "ok",
        input: {
          nodeIds: result.repaired.map((n) => n.nodeId),
          fixed: result.repaired.reduce((n, r) => n + r.fixed.length, 0),
          left: result.left.length,
          via: writer.via,
        },
        snapshotId: result.snapshotId,
        durationMs: Date.now() - started,
      });
    return c.json(result);
  });
