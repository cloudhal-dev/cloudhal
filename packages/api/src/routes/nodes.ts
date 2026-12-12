/**
 * One node's history and its selective revert over REST (RFC-0059 §1.6), beside MCP's
 * `node_history` and `revert_node`:
 *
 * - `GET /api/sites/:siteId/nodes/:nodeId/history` — what each snapshot did to the node, newest
 *   first (`node_history`), `limit` and `cursor` paging.
 * - `POST /api/sites/:siteId/nodes/:nodeId/revert` `{ hash, rev }` — a page's or an article's body
 *   at `hash` written back to the working copy through the same writes as `PUT …/pages/:pageId`
 *   and `PUT …/entries/:entryId` (the live room for pages, own limits for entries, CAS on `rev`,
 *   catalog and form checks), then one `manual` snapshot. Pages need `content:write`, as their PUT
 *   does; the route itself asks what an entry's PUT asks.
 */
import { checkEntryLimit, holds } from "@cloudhal/agent-runtime";
import type { ContentEntry, Page } from "@cloudhal/core-contracts";
import {
  ConflictError,
  isNodeHash,
  isRevertRefusal,
  nodeHistory,
  type RevertTarget,
  revertTarget,
} from "@cloudhal/core-ts";
import { notifyBuild } from "@cloudhal/mcp-server";
import { type Context, Hono } from "hono";
import { auditSave } from "../content-audit.ts";
import type { Env } from "../context.ts";
import { apiError, badRequest, missingScope, notFound } from "../errors.ts";
import { requireSite, snapshotAfter, writerOf } from "../governance.ts";
import { savePage } from "../live/page-save.ts";
import { editsLiveCorrections, entryLimit, personOf } from "../own.ts";
import { param } from "../params.ts";

/** The page as written: through its live room when it takes the save, as `PUT` does. */
async function revertPage(c: Context<Env>, target: Extract<RevertTarget, { kind: "page" }>) {
  const principal = c.get("principal");
  if (principal && !holds(principal.scopes, "content:write")) throw missingScope("content:write");
  const page: Page = await savePage(c, target.body, writerOf(c));
  await notifyBuild(() =>
    c.get("build").pageChanged({
      siteId: page.siteId,
      page,
      tool: "revert_node",
      actor: c.get("actor") ?? { kind: "system", id: "sys_studio" },
    }),
  );
  return page;
}

/** The entry as written, under the caller's own limit, as `PUT` does. */
async function revertEntry(
  c: Context<Env>,
  target: Extract<RevertTarget, { kind: "contentEntry" }>,
): Promise<ContentEntry> {
  const limit = entryLimit(c.get("principal"));
  if (limit)
    await checkEntryLimit({
      limit,
      op: "update",
      person: personOf(c),
      owner: c.get("ownership"),
      stored: target.current,
      next: target.body,
    });
  return c.get("store").updateContentEntry(target.body, {
    writer: writerOf(c),
    ...(editsLiveCorrections(c) ? { correctionEdit: true } : {}),
  });
}

export const nodes: Hono<Env> = new Hono<Env>()
  .get("/:nodeId/history", async (c) => {
    const site = await requireSite(c);
    const raw = c.req.query("limit");
    const limit = raw === undefined ? undefined : Number(raw);
    if (limit !== undefined && !Number.isInteger(limit)) throw badRequest("limit must be a number");
    try {
      return c.json(
        await nodeHistory(c.get("store").sql, site.id, param(c, "nodeId"), {
          limit,
          cursor: c.req.query("cursor"),
        }),
      );
    } catch (e) {
      if (e instanceof Error && e.message === "invalid node history cursor")
        throw badRequest(e.message);
      throw e;
    }
  })
  .post("/:nodeId/revert", async (c) => {
    const input = ((await c.req.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
    const { hash, rev } = input;
    if (!isNodeHash(hash))
      throw badRequest("hash must be a body hash from the node's history (64 lower-case hex)");
    if (typeof rev !== "number" || !Number.isInteger(rev) || rev < 0)
      throw badRequest("rev (the node's current revision) is required");
    const site = await requireSite(c);
    const nodeId = param(c, "nodeId");
    const target = await revertTarget(c.get("store"), { siteId: site.id, nodeId, hash, rev });
    if (isRevertRefusal(target))
      throw target.refused === "not_found"
        ? notFound(target.message)
        : apiError(422, "invalid", target.message);
    if (target.current.rev !== rev)
      throw new ConflictError(target.kind, nodeId, rev, target.current.rev);
    const written =
      target.kind === "page"
        ? { page: await revertPage(c, target) }
        : { entry: await revertEntry(c, target) };
    const snapshot = await snapshotAfter(c, site.id, "revert_node");
    const node: { rev: number } = "page" in written ? written.page : written.entry;
    await auditSave(c, {
      siteId: site.id,
      tool: "revert_node",
      node: { kind: target.kind === "page" ? "page" : "entry", id: nodeId },
      input: { nodeId, rev: node.rev, hash },
      snapshotId: snapshot.id,
    });
    return c.json({ ...written, snapshot });
  });
