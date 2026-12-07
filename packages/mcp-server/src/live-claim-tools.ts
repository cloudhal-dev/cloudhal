/**
 * RFC-0058 §6 and §6a.4's claim tools (phase B3): `claim_work`, `renew_claim`, `release_claim`
 * and `takeover_claim`. A claim is a lease on part of a node, kept by the node's room; it changes
 * no content, so every mode may make one.
 *
 * Scopes (§7, §11): `content:write`, its own variants on one's own article, or `content:propose`
 * for soft claims only. Exclusive claims also need the room's rules (agents in `auto`/`bypass`,
 * people editor and above). Take over needs a role of editor or above.
 */
import type { CoordOp } from "@cloudhal/core-ts/live";
import { obj, type ToolDefinition, ToolError } from "./common.ts";
import {
  askRoom,
  CLAIM_ID,
  COORD_ANSWER,
  COORDINATION,
  INTENT,
  locatorsOf,
  nodeShape,
  resultOf,
  SCOPE,
  TARGET,
  TTL,
  targetOf,
  WORK_ITEM_ID,
} from "./live-coord.ts";

const site = { type: "string", minLength: 1 };

function claimWork(): ToolDefinition {
  return {
    name: "claim_work",
    title: "Claim part of a node",
    description:
      "Claim the fields, blocks or sections you are about to change, before a large edit, so people and other agents see your intent and work elsewhere. mode soft (the default) only tells; exclusive (agents in auto or bypass mode, ≤ 20 blocks) refuses others' edits there. On overlap the reply is status conflict with who holds it and the nearest free parts; pass wait: true to queue (notice claim_granted comes with a later reply). With workItemId, take a planned item of plan_work instead of scope and intent. The claim lives ttlSec without activity: renew_claim, and release_claim when done. Pass the claimId on your node tools.",
    inputSchema: obj(
      {
        siteId: site,
        target: TARGET,
        scope: SCOPE,
        intent: INTENT,
        mode: { type: "string", enum: ["soft", "exclusive"] },
        ttlSec: TTL,
        wait: { type: "boolean", description: "Queue behind an overlapping claim (≤ 50 wait)" },
        workItemId: { ...WORK_ITEM_ID, description: "Take this planned work item instead" },
      },
      ["siteId", "target", "ttlSec"],
    ),
    outputSchema: COORD_ANSWER,
    annotations: COORDINATION,
    scopes: ["content:write"],
    own: "entry",
    // A soft claim only tells: `content:propose` may make one (RFC-0058 §11).
    classify: (a) => (a.mode === "exclusive" ? undefined : "propose"),
    proposeScopes: ["content:propose"],
    handler: async (a, ctx) => {
      const siteId = a.siteId as string;
      const node = targetOf(a.target);
      const mode: "soft" | "exclusive" = a.mode === "exclusive" ? "exclusive" : "soft";
      const ttlSec = a.ttlSec as number;
      const wait = a.wait === true ? { wait: true } : {};
      if (typeof a.workItemId === "string") {
        const shape = await nodeShape(ctx, siteId, node);
        const op: CoordOp = {
          op: "take",
          workItemId: a.workItemId,
          mode,
          ttlSec,
          ...wait,
          ...shape,
        };
        return resultOf(await askRoom(ctx, { siteId, node, tool: "claim_work", op }));
      }
      if (typeof a.intent !== "string")
        throw new ToolError("invalid", "claim_work needs scope and intent, or a workItemId");
      const scope = locatorsOf(siteId, node, a.scope ?? [{}]);
      const shape = await nodeShape(ctx, siteId, node, scope);
      const op: CoordOp = { op: "claim", scope, intent: a.intent, mode, ttlSec, ...wait, ...shape };
      return resultOf(await askRoom(ctx, { siteId, node, tool: "claim_work", op }));
    },
  };
}

const CLAIM_ARGS = { siteId: site, target: TARGET, claimId: CLAIM_ID };

function renewClaim(): ToolDefinition {
  return {
    name: "renew_claim",
    title: "Renew your claim",
    description:
      "Keep a claim of yours alive for another ttlSec (≤ 900; the claim's own when left out). Calls that work inside a claim (passing its claimId) renew it too. A queued request answers status waiting until it is granted.",
    inputSchema: obj({ ...CLAIM_ARGS, ttlSec: TTL }, ["siteId", "target", "claimId"]),
    outputSchema: COORD_ANSWER,
    annotations: { ...COORDINATION, idempotentHint: true },
    scopes: ["content:propose"],
    handler: async (a, ctx) => {
      const siteId = a.siteId as string;
      const node = targetOf(a.target);
      const ttl = typeof a.ttlSec === "number" ? { ttlSec: a.ttlSec } : {};
      const op = { op: "renew" as const, claimId: a.claimId as string, ...ttl };
      return resultOf(await askRoom(ctx, { siteId, node, tool: "renew_claim", op }));
    },
  };
}

function releaseClaim(): ToolDefinition {
  return {
    name: "release_claim",
    title: "Release your claim",
    description:
      "End a claim of yours (or leave the queue) when the work is done: the part is free for others at once, and a work item it took is marked done.",
    inputSchema: obj(CLAIM_ARGS, ["siteId", "target", "claimId"]),
    outputSchema: COORD_ANSWER,
    annotations: { ...COORDINATION, idempotentHint: true },
    scopes: ["content:propose"],
    handler: async (a, ctx) => {
      const siteId = a.siteId as string;
      const node = targetOf(a.target);
      const op = { op: "release" as const, claimId: a.claimId as string };
      return resultOf(await askRoom(ctx, { siteId, node, tool: "release_claim", op }));
    },
  };
}

function takeoverClaim(): ToolDefinition {
  return {
    name: "takeover_claim",
    title: "Take over a claim",
    description:
      "Take over someone's claim (editors and above): its holder's claims on the scope end, the claim becomes yours, and the holder and the person it acts for are told (notice taken_over). An agent never takes over a person's claim.",
    inputSchema: obj({ ...CLAIM_ARGS, ttlSec: TTL }, ["siteId", "target", "claimId"]),
    outputSchema: COORD_ANSWER,
    annotations: COORDINATION,
    scopes: ["content:write"],
    handler: async (a, ctx) => {
      const siteId = a.siteId as string;
      const node = targetOf(a.target);
      await nodeShape(ctx, siteId, node);
      const ttl = typeof a.ttlSec === "number" ? { ttlSec: a.ttlSec } : {};
      const op = { op: "takeover" as const, claimId: a.claimId as string, ...ttl };
      return resultOf(await askRoom(ctx, { siteId, node, tool: "takeover_claim", op }));
    },
  };
}

/** The claim tools, in `tools/list` order. */
export function claimTools(): ToolDefinition[] {
  return [claimWork(), renewClaim(), releaseClaim(), takeoverClaim()];
}
