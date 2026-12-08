/**
 * What Studio's live controls (`routes/live-control.ts`, `routes/live-work.ts`; RFC-0058 §6,
 * §6a.5) share: the site must be at `coordination`, the runtime must have rooms, a room has five
 * seconds to answer, and the small bodies they read.
 */
import { LiveSettingsStore, liveAtLeast } from "@cloudhal/core-ts";
import type { CoordProblem } from "@cloudhal/core-ts/live";
import type { LiveRooms } from "@cloudhal/mcp-server/tools";
import type { Context } from "hono";
import type { Env } from "../context.ts";
import { apiError, badRequest } from "../errors.ts";

/** How long a control waits for the room. */
const ROOM_BUDGET_MS = 5_000;

/** The most a control's body may hold. */
export const MAX_BODY = 1024;

/** The room's refusals that are a 403 (the rest are 409s). */
export const FORBIDDEN: ReadonlySet<CoordProblem> = new Set([
  "takeover_needs_role",
  "person_claim",
  "not_allowed",
  "view_only",
]);

export interface LiveControlOptions {
  /** The runtime's rooms (`ApiDeps.live`); without them these answer 503 `live_unavailable`. */
  live?: LiveRooms | undefined;
}

export async function coordinationOn(c: Context<Env>, siteId: string): Promise<void> {
  const level = await new LiveSettingsStore(c.get("store").sql).level(siteId);
  if (!liveAtLeast(level, "coordination"))
    throw apiError(
      409,
      "coordination_off",
      "live coordination is off on this site; turn on Presence and coordination in Site settings › Live",
    );
}

export function needRooms(live: LiveRooms | undefined): LiveRooms {
  if (!live) throw apiError(503, "live_unavailable", "this server has no live rooms");
  return live;
}

/** An optional `{ttlSec}` body (1–900). */
export async function ttlOf(c: Context<Env>): Promise<{ ttlSec?: number }> {
  const text = await c.req.text();
  if (text.length > MAX_BODY) throw badRequest("the body is too large");
  if (text.trim() === "") return {};
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw badRequest("the body is not JSON");
  }
  const ttl = (body as { ttlSec?: unknown } | null)?.ttlSec;
  if (ttl === undefined) return {};
  if (!Number.isInteger(ttl) || (ttl as number) < 1 || (ttl as number) > 900)
    throw badRequest("ttlSec: 1–900 seconds");
  return { ttlSec: ttl as number };
}

export async function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("late")), ROOM_BUDGET_MS);
  });
  try {
    return await Promise.race([work, late]);
  } catch {
    throw apiError(503, "room_unavailable", "the live room did not answer; try again");
  } finally {
    clearTimeout(timer);
  }
}
