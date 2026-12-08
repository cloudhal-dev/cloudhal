/**
 * RFC-0058 §6's controls for people in Studio (phase B3), mounted at `/api/sites/:siteId/live`
 * beside the connections (`live.ts`). Signed-in people only (agent keys use MCP's `stop_run` and
 * `takeover_claim`), and only at the site's `coordination` level (409 `coordination_off`).
 *
 * - `POST /runs/:runId/stop`: Stop a run and its child runs (`@cloudhal/mcp-server`'s
 *   `stopRun`, the same as `stop_run`): their session runs end with `run_stopped`, their claims
 *   end, and their agents are told. `content:read` in `ROUTE_SCOPES`; the run's own person or an
 *   editor and above (403 `not_allowed` otherwise, 404 for a run of another site).
 *   → `{runId, runIds, stopped}`.
 * - `POST /:kind/:nodeId/claims/:claimId/takeover` `{ttlSec?}`: Take over a claim on the node
 *   (editors and above; the holder and the person it acts for get `notice taken_over`).
 *   `content:write`. → `{status: "taken", claim, ended}`; 403 `takeover_needs_role`, 404
 *   `not_found`, 409 for the room's other refusals.
 *
 * The work board's routes (reorder, cancel, take an item) are `live-work.ts`'s, mounted here.
 */
import { stopRun } from "@cloudhal/mcp-server/tools";
import { Hono } from "hono";
import type { Env } from "../context.ts";
import { apiError, notFound } from "../errors.ts";
import { requireSite } from "../governance.ts";
import { personActor, requireNode, roleOf } from "../live/admit.ts";
import {
  coordinationOn,
  FORBIDDEN,
  inTime,
  type LiveControlOptions,
  needRooms,
  ttlOf,
} from "../live/control.ts";
import { param } from "../params.ts";
import { liveWorkRoutes } from "./live-work.ts";

export type { LiveControlOptions };

const RUN_ID = /^run_[A-Za-z0-9]{6,32}$/;
const CLAIM_ID = /^clm_[0-9A-Za-z]{8,24}$/;
export function liveControlRoutes(options: LiveControlOptions): Hono<Env> {
  const app = new Hono<Env>();

  app.post("/runs/:runId/stop", async (c) => {
    const site = await requireSite(c);
    const actor = personActor(c);
    const runId = param(c, "runId");
    if (!RUN_ID.test(runId)) throw notFound("run not found");
    await coordinationOn(c, site.id);
    const live = needRooms(options.live);
    const principal = c.get("principal");
    const result = await stopRun({
      sql: c.get("store").sql,
      siteId: site.id,
      runId,
      by: actor,
      role: roleOf(c),
      person: principal?.person?.id ?? actor.id,
      credential: actor.id,
      ownership: c.get("ownership"),
      live,
    });
    if (!result.ok)
      throw result.code === "not_found"
        ? notFound("run not found")
        : apiError(
            403,
            "not_allowed",
            "only the person the run acts for, or an editor or above, may stop it",
          );
    return c.json({ runId, runIds: result.runIds, stopped: result.stopped });
  });

  app.post("/:kind/:nodeId/claims/:claimId/takeover", async (c) => {
    const site = await requireSite(c);
    const actor = personActor(c);
    const ref = await requireNode(c, site.id, param(c, "kind"), param(c, "nodeId"));
    const claimId = param(c, "claimId");
    if (!CLAIM_ID.test(claimId)) throw notFound("claim not found");
    const ttl = await ttlOf(c);
    await coordinationOn(c, site.id);
    const coord = needRooms(options.live).coord;
    if (!coord) throw apiError(503, "live_unavailable", "this server's rooms keep no claims");
    const role = roleOf(c);
    const answer = await inTime(
      coord(
        site.id,
        { kind: ref.kind, id: ref.nodeId },
        {
          actor,
          ...(role ? { role } : {}),
          op: "takeover",
          claimId,
          ...ttl,
          requestId: crypto.randomUUID().replaceAll("-", ""),
        },
      ),
    );
    if (answer.status === "refused") {
      const { problem } = answer;
      if (problem === "not_found") throw notFound("claim not found (released or expired)");
      throw apiError(FORBIDDEN.has(problem) ? 403 : 409, problem, `the room refused: ${problem}`);
    }
    const { notices: _n, room: _r, ...rest } = answer;
    return c.json(rest);
  });

  app.route("/", liveWorkRoutes(options));
  return app;
}
