/**
 * RFC-0058 §6a.5's work board for people in Studio (phase B6), mounted by `live-control.ts` at
 * `/api/sites/:siteId/live` beside Stop and Take over. People steer an orchestrator's plan by editing it:
 * reordering, cancelling, or taking an item themselves. Signed-in people only (agent keys use
 * MCP's `update_work` and `claim_work`), at the site's `coordination` level (409
 * `coordination_off`), `content:write` in `ROUTE_SCOPES` (as the MCP tools).
 *
 * - `POST /:kind/:nodeId/work/:workItemId` `{state?, order?}`: the room's `update` (`update_work`):
 *   `state` `planned`, `done` or `abandoned` (Cancel), `order` a place on the board (0 first).
 *   → `{status: "updated", item}`; 404 `not_found`, 409 for the room's other refusals.
 * - `POST /:kind/:nodeId/work/:workItemId/take` `{ttlSec?}`: the room's `take` (`claim_work
 *   {workItemId}`) as a soft claim for the person, 5 minutes without activity by default.
 *   → `{status: "granted", claim}`; 409 `claim_conflict` with `details.holders` when someone
 *   holds part of its scope, 409 `not_planned` when it is taken, done or cancelled.
 */
import { type Context, Hono } from "hono";
import type { Env } from "../context.ts";
import { apiError, badRequest, notFound } from "../errors.ts";
import { requireSite } from "../governance.ts";
import { personActor, requireNode, roleOf } from "../live/admit.ts";
import {
  coordinationOn,
  FORBIDDEN,
  inTime,
  type LiveControlOptions,
  MAX_BODY,
  needRooms,
  ttlOf,
} from "../live/control.ts";
import { param } from "../params.ts";

const WORK_ITEM_ID = /^wki_[0-9A-Za-z]{8,24}$/;
const STATES = new Set(["planned", "done", "abandoned"]);
/** A person's claim on a taken item lives this long without activity. */
const TAKE_TTL_SEC = 300;

type WorkChange = { state?: "planned" | "done" | "abandoned"; order?: number };

/** `{state?, order?}`, at least one of them. */
async function changeOf(c: Context<Env>): Promise<WorkChange> {
  const text = await c.req.text();
  if (text.length > MAX_BODY) throw badRequest("the body is too large");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw badRequest("the body is not JSON");
  }
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw badRequest("a JSON object is required");
  const { state, order, ...rest } = body as Record<string, unknown>;
  if (Object.keys(rest).length > 0) throw badRequest("only state and order may change");
  if (state !== undefined && !(typeof state === "string" && STATES.has(state)))
    throw badRequest("state: planned, done or abandoned");
  if (order !== undefined && !(Number.isSafeInteger(order) && (order as number) >= 0))
    throw badRequest("order: an integer, 0 or more");
  if (state === undefined && order === undefined) throw badRequest("state or order is required");
  return {
    ...(state !== undefined ? { state: state as NonNullable<WorkChange["state"]> } : {}),
    ...(order !== undefined ? { order: order as number } : {}),
  };
}

/** The site, the signed-in person, the node (the site's own) and the item's id. */
async function roomOf(c: Context<Env>) {
  const site = await requireSite(c);
  const actor = personActor(c);
  const ref = await requireNode(c, site.id, param(c, "kind"), param(c, "nodeId"));
  const workItemId = param(c, "workItemId");
  if (!WORK_ITEM_ID.test(workItemId)) throw notFound("work item not found");
  return { site, actor, ref, workItemId };
}

export function liveWorkRoutes(options: LiveControlOptions): Hono<Env> {
  const app = new Hono<Env>();

  app.post("/:kind/:nodeId/work/:workItemId/take", async (c) => {
    const { site, actor, ref, workItemId } = await roomOf(c);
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
          op: "take",
          workItemId,
          mode: "soft",
          ttlSec: ttl.ttlSec ?? TAKE_TTL_SEC,
          requestId: crypto.randomUUID().replaceAll("-", ""),
        },
      ),
    );
    if (answer.status === "conflict")
      throw apiError(409, "claim_conflict", "someone holds part of this item's scope", {
        holders: answer.holders,
      });
    if (answer.status === "refused") {
      const { problem } = answer;
      if (problem === "not_found") throw notFound("work item not found");
      throw apiError(FORBIDDEN.has(problem) ? 403 : 409, problem, `the room refused: ${problem}`);
    }
    if (answer.status !== "granted")
      throw apiError(409, "claim_conflict", "the item's scope is taken");
    return c.json({ status: answer.status, claim: answer.claim });
  });

  app.post("/:kind/:nodeId/work/:workItemId", async (c) => {
    const { site, actor, ref, workItemId } = await roomOf(c);
    const change = await changeOf(c);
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
          op: "update",
          workItemId,
          ...change,
          requestId: crypto.randomUUID().replaceAll("-", ""),
        },
      ),
    );
    if (answer.status === "refused") {
      const { problem } = answer;
      if (problem === "not_found") throw notFound("work item not found");
      throw apiError(FORBIDDEN.has(problem) ? 403 : 409, problem, `the room refused: ${problem}`);
    }
    if (answer.status !== "updated") throw apiError(409, "conflict", "the item did not change");
    return c.json({ status: answer.status, item: answer.item });
  });

  return app;
}
