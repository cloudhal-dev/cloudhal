/**
 * RFC-0058 §6's preemption for people's REST saves (phase B4b). Until live bodies (phase D) a
 * person's edits reach the store through Studio's REST saves, not the room; when one changes body
 * blocks inside an agent's claim, that part of the claim ends and the agent is told (`preempted`,
 * on its next call on the node).
 *
 * After a successful save by a signed-in person on a site at `coordination`, the blocks the save
 * changed go to the node's room as one `preempt` request: from a body operation's reply
 * (`changed`, `removed`), or from the saved node's index (the blocks whose provenance is this
 * person at this save's time). Within 250 ms and never failing the save: a room that does not
 * answer misses the preemption, and the agent's stale `ifHash` still refuses its next write there.
 */

import type { BodyBlock, ContentEntry, Page } from "@cloudhal/core-contracts";
import { LiveSettingsStore, liveAtLeast } from "@cloudhal/core-ts";
import type { LiveRooms } from "@cloudhal/mcp-server/tools";
import type { Context, MiddlewareHandler } from "hono";
import type { Env } from "../context.ts";
import { personActor } from "./admit.ts";

/** A save never waits longer than this for the room. */
export const PREEMPT_BUDGET_MS = 250;
const MAX_BLOCKS = 1_000;

/** Which node a save path writes: `/entries/:id[/body]`, `/pages/:id[/sections/:s/body]`. */
function nodeOf(path: string): { kind: "entry" | "page"; id: string } | undefined {
  const parts = path.split("/");
  const at = parts.findIndex((p) => p === "entries" || p === "pages");
  const id = parts[at + 1];
  if (at < 0 || !id) return undefined;
  return { kind: parts[at] === "entries" ? "entry" : "page", id };
}

/** Blocks whose last change is `actorId`'s, at `at` (the save that just happened). */
function savedBlocks(blocks: readonly BodyBlock[] | undefined, actorId: string, at: string) {
  return (blocks ?? []).filter((b) => b.by?.id === actorId && b.at === at).map((b) => b.id);
}

/** The blocks a successful save's reply says it changed. */
function blocksOf(reply: unknown, actorId: string): string[] {
  if (typeof reply !== "object" || reply === null) return [];
  const r = reply as Record<string, unknown>;
  if (Array.isArray(r.changed) || Array.isArray(r.removed))
    return [...((r.changed as string[]) ?? []), ...((r.removed as string[]) ?? [])];
  const at = typeof r.updatedAt === "string" ? r.updatedAt : undefined;
  if (!at) return [];
  if (typeof r.body === "object" && r.body !== null)
    return savedBlocks((r as unknown as ContentEntry).body.blocks, actorId, at);
  if (Array.isArray(r.sections))
    return (r as unknown as Page).sections.flatMap((s) =>
      s.kind === "richText" ? savedBlocks(s.blocks, actorId, at) : [],
    );
  return [];
}

async function preempt(c: Context<Env>, live: LiveRooms): Promise<void> {
  const coord = live.coord;
  const actor = c.get("actor");
  const node = nodeOf(c.req.path);
  const siteId = c.req.param("siteId");
  if (!coord || actor?.kind !== "human" || !node || !siteId) return;
  const blocks = blocksOf(await c.res.clone().json(), actor.id).slice(0, MAX_BLOCKS);
  if (blocks.length === 0) return;
  const level = await new LiveSettingsStore(c.get("store").sql).level(siteId);
  if (!liveAtLeast(level, "coordination")) return;
  await coord(siteId, node, {
    actor: personActor(c),
    op: "preempt",
    blocks,
    requestId: crypto.randomUUID().replaceAll("-", ""),
  });
}

/** The middleware for the entry and page routes (see the module comment). */
export function preemptOnSave(live: LiveRooms | undefined): MiddlewareHandler<Env> {
  return async (c, next) => {
    await next();
    if (!live?.coord || (c.req.method !== "PUT" && c.req.method !== "PATCH")) return;
    if (c.res.status !== 200) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, PREEMPT_BUDGET_MS);
    });
    try {
      await Promise.race([preempt(c, live).catch(() => undefined), late]);
    } finally {
      clearTimeout(timer);
    }
  };
}
