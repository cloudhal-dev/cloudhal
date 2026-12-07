/**
 * The site's `live` setting (RFC-0058 §11), mounted at `/api/sites/:siteId/live`. Both routes are
 * `site:settings` in `ROUTE_SCOPES`. The setting is operational (`live_settings`, never part of a
 * snapshot), so a rollback of the site leaves it alone; turning it down is the live workspace's
 * own rollback.
 *
 * - `GET  /settings` → `{ settings: { siteId, live, rev, updatedAt?, updatedBy? }, levels }`: `off`
 *   and `rev: 0` until first saved; `levels` are the values this server knows, in rollout order.
 * - `PUT  /settings` `{ live, rev }` → `{ settings }`. CAS on `rev` (409 `conflict`), 400 `invalid`
 *   for an unknown level or key. Audited as `live.settings` with the level before and after.
 */
import { LIVE_LEVELS, LiveSettingsError, LiveSettingsStore } from "@cloudhal/core-ts";
import { type Context, Hono } from "hono";
import type { Env } from "../context.ts";
import { apiError, badRequest } from "../errors.ts";
import { actorOf, requireSite } from "../governance.ts";

const KEYS = new Set(["live", "rev"]);

const storeOf = (c: Context<Env>) =>
  new LiveSettingsStore(c.get("store").sql, { now: c.get("now") });

export const liveSettings = new Hono<Env>()
  .get("/settings", async (c) => {
    const site = await requireSite(c);
    return c.json({ settings: await storeOf(c).settings(site.id), levels: LIVE_LEVELS });
  })
  .put("/settings", async (c) => {
    const site = await requireSite(c);
    const b = (await c.req.json().catch(() => undefined)) as unknown;
    if (!b || typeof b !== "object" || Array.isArray(b))
      throw badRequest("a JSON object is required");
    const body = b as Record<string, unknown>;
    const unknown = Object.keys(body).filter((k) => !KEYS.has(k));
    if (unknown.length > 0) throw badRequest(`unknown settings: ${unknown.join(", ")}`);
    if (typeof body.rev !== "number") throw badRequest("rev is required (0 before the first save)");
    const actor = actorOf(c);
    try {
      const { before, after } = await storeOf(c).save(site.id, body.live, body.rev, actor.id);
      await c.get("audit")?.record({
        at: c.get("now")().toISOString(),
        actor,
        siteId: site.id,
        tool: "live.settings",
        decision: "allow",
        outcome: "ok",
        input: { live: after.live, from: before.live, rev: after.rev },
      });
      return c.json({ settings: after });
    } catch (e) {
      if (!(e instanceof LiveSettingsError)) throw e;
      throw apiError(e.code === "conflict" ? 409 : 400, e.code, e.message);
    }
  });
