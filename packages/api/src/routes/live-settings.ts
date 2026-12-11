/**
 * The site's `live` setting (RFC-0058 §11), mounted at `/api/sites/:siteId/live`. Both routes are
 * `site:settings` in `ROUTE_SCOPES`. The setting is operational (`live_settings`, never part of a
 * snapshot), so a rollback of the site leaves it alone; turning it down is the live workspace's
 * own rollback.
 *
 * - `GET  /settings` → `{ settings: { siteId, live, maxAgents, rev, updatedAt?, updatedBy? },
 *   levels }`: `off`, `maxAgents: 50` and `rev: 0` until first saved; `levels` are the values a
 *   `PUT` may ask for, in rollout order (`LIVE_SELECTABLE`: `off`, `presence`, `coordination` and,
 *   since RFC-0058 phase D7, `bodies`). `settings.live` may be a level that is not among them,
 *   stored by a later release.
 * - `PUT  /settings` `{ live, rev, maxAgents? }` → `{ settings }`. CAS on `rev` (409 `conflict`),
 *   400 `invalid` for an unknown level or key, or a `maxAgents` outside 1–1,000, and 409
 *   `level_unavailable` for a level this server knows but does not turn on yet (none today; a
 *   later phase's level until it is on, and a site already at it may keep it). `maxAgents`
 *   (`live.maxAgents`, RFC-0058 §6a.7: agent identities per principal per node) is the Owner's to
 *   change: anyone else sending a different value gets 403 `owner_only`. Audited as
 *   `live.settings` with the level (and `maxAgents`) before and after.
 */
import { LIVE_SELECTABLE, LiveSettingsError, LiveSettingsStore } from "@cloudhal/core-ts";
import { type Context, Hono } from "hono";
import type { Env } from "../context.ts";
import { apiError, badRequest } from "../errors.ts";
import { actorOf, requireSite } from "../governance.ts";

const KEYS = new Set(["live", "rev", "maxAgents"]);

/** A `LiveSettingsError` as the API answers it; the codes are stable. */
const ERRORS: Record<LiveSettingsError["code"], [400 | 409, string]> = {
  invalid: [400, "invalid"],
  conflict: [409, "conflict"],
  unavailable: [409, "level_unavailable"],
};

const storeOf = (c: Context<Env>) =>
  new LiveSettingsStore(c.get("store").sql, { now: c.get("now") });

export const liveSettings = new Hono<Env>()
  .get("/settings", async (c) => {
    const site = await requireSite(c);
    return c.json({ settings: await storeOf(c).settings(site.id), levels: LIVE_SELECTABLE });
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
    const store = storeOf(c);
    if (body.maxAgents !== undefined) {
      const person = c.get("principal")?.person;
      const current = await store.settings(site.id);
      if (person && person.role !== "owner" && body.maxAgents !== current.maxAgents)
        throw apiError(403, "owner_only", "only the Owner changes how many agents a key may run");
    }
    try {
      const { before, after } = await store.update(site.id, {
        live: body.live,
        rev: body.rev,
        by: actor.id,
        maxAgents: body.maxAgents,
      });
      await c.get("audit")?.record({
        at: c.get("now")().toISOString(),
        actor,
        siteId: site.id,
        tool: "live.settings",
        decision: "allow",
        outcome: "ok",
        input: {
          live: after.live,
          from: before.live,
          rev: after.rev,
          ...(after.maxAgents !== before.maxAgents
            ? { maxAgents: after.maxAgents, fromMaxAgents: before.maxAgents }
            : {}),
        },
      });
      return c.json({ settings: after });
    } catch (e) {
      if (!(e instanceof LiveSettingsError)) throw e;
      throw apiError(...ERRORS[e.code], e.message);
    }
  });
