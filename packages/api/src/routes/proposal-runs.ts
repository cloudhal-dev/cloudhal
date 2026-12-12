/**
 * Runs to review (RFC-0058 E10, decision 5 on #538), mounted at `/api/sites/:siteId/proposals/runs`
 * (`content:read`, as the other proposal reads): the runs whose open proposals, body or page, wait
 * for a person, child runs grouped under the run whose review covers them (`runs-to-review.ts`).
 * Studio shows them in the Approvals page's "Runs to review" card and counts them on the sidebar.
 *
 * - `GET /?limit&cursor` → `{ level, items: RunToReview[], total, truncated, nextCursor? }`, newest
 *   first. `limit` 1–50 (default 20); `cursor` is the previous page's `nextCursor` (opaque).
 *   `total` counts every run to review within the bounds; `truncated` says a bound left some out.
 * - `level` is the site's live level. The review is on from `coordination` (decision 1); below it
 *   the answer lists nothing and reads no proposals, so Studio's poll costs one row read.
 */
import { LiveSettingsStore, liveAtLeast } from "@cloudhal/core-ts";
import { type Context, Hono } from "hono";
import type { Env } from "../context.ts";
import { apiError } from "../errors.ts";
import { param } from "../params.ts";
import { byNewest, type RunToReview, runsToReview } from "../runs-to-review.ts";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
/** A cursor is `<newestAt>|<runId>`: an ISO time and a run id, so short. */
const MAX_CURSOR = 100;

function limitOf(c: Context<Env>): number {
  const raw = c.req.query("limit");
  if (raw === undefined) return DEFAULT_LIMIT;
  if (!/^\d{1,3}$/.test(raw) || Number(raw) < 1 || Number(raw) > MAX_LIMIT)
    throw apiError(400, "invalid", `limit: a whole number from 1 to ${MAX_LIMIT}`);
  return Number(raw);
}

/** The cursor as the item it follows (`newestAt`, `runId`); `undefined` without one. */
function cursorOf(c: Context<Env>): Pick<RunToReview, "newestAt" | "runId"> | undefined {
  const raw = c.req.query("cursor");
  if (raw === undefined) return undefined;
  const at = raw.length <= MAX_CURSOR ? raw.lastIndexOf("|") : -1;
  if (at <= 0 || at === raw.length - 1) throw apiError(400, "invalid", "cursor: a nextCursor");
  return { newestAt: raw.slice(0, at), runId: raw.slice(at + 1) };
}

const cursorFor = (item: RunToReview): string => `${item.newestAt}|${item.runId}`;

/** `/api/sites/:siteId/proposals/runs`. */
export const proposalRuns: Hono<Env> = new Hono<Env>().get("/", async (c) => {
  const limit = limitOf(c);
  const after = cursorOf(c);
  const siteId = param(c, "siteId");
  const sql = c.get("store").sql;
  const level = await new LiveSettingsStore(sql).level(siteId);
  if (!liveAtLeast(level, "coordination"))
    return c.json({ level, items: [], total: 0, truncated: false });
  const { items, truncated } = await runsToReview(sql, siteId);
  const rest = after ? items.filter((item) => byNewest(item, { ...item, ...after }) > 0) : items;
  const page = rest.slice(0, limit);
  const last = page[page.length - 1];
  return c.json({
    level,
    items: page,
    total: items.length,
    truncated,
    ...(last && rest.length > limit ? { nextCursor: cursorFor(last) } : {}),
  });
});
