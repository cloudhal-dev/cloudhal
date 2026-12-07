/**
 * Reading a room API request (`CoordRequest`) from a request body, for the runtimes whose rooms
 * sit behind a `fetch()` (the Durable Object). Shapes are checked with the precompiled
 * `live-frame` validator (hard rule 6) by placing each part in a frame of the contract: a scope
 * and intent in a `claim` frame, ids in `release` and `stop` frames. Anything else reads as
 * nothing (400).
 */
import { isValid, type LiveLocator } from "@cloudhal/core-contracts";
import { isLiveRole } from "./claim-rules.ts";
import type { ClaimFence, CoordOp, CoordRequest } from "./coordination-types.ts";
import { CLAIM_SCOPE_MAX, WORK_ITEMS_PER_NODE } from "./limits.ts";
import { isLiveActor } from "./signing.ts";
import type { PlanItemInput } from "./work-plan.ts";

/** Candidates one claim request carries for `claim_conflict`'s `free` (the node's first ones). */
export const CANDIDATES_MAX = 1_000;
const WORK_ITEM_ID = /^wki_[0-9A-Za-z]{8,24}$/;
export const REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;
const HASH = /^[0-9a-f]{64}$/;

type Body = Record<string, unknown>;

const isObject = (v: unknown): v is Body =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

/** A scope and intent as a `claim` frame would carry them (1–50 locators, plain intent). */
function isScope(scope: unknown, intent: unknown = "x"): scope is LiveLocator[] {
  return isValid("live-frame", {
    schemaVersion: 1,
    kind: "claim",
    scope,
    intent,
    mode: "soft",
    ttlSec: 1,
  });
}

const isClaimId = (claimId: unknown): claimId is string =>
  isValid("live-frame", { schemaVersion: 1, kind: "release", claimId });
const isRunId = (runId: unknown): runId is string =>
  isValid("live-frame", { schemaVersion: 1, kind: "stop", runId });
const isItemId = (v: unknown): v is string => typeof v === "string" && WORK_ITEM_ID.test(v);
const isMode = (v: unknown): v is "soft" | "exclusive" => v === "soft" || v === "exclusive";
const isTtl = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1;

function isFence(v: unknown): v is ClaimFence {
  if (!isObject(v) || !isCount(v.rev)) return false;
  if (Object.keys(v).some((k) => k !== "rev" && k !== "hashes")) return false;
  if (v.hashes === undefined) return true;
  if (!isObject(v.hashes)) return false;
  const entries = Object.entries(v.hashes);
  return (
    entries.length <= CLAIM_SCOPE_MAX &&
    entries.every(([, h]) => typeof h === "string" && HASH.test(h))
  );
}

function isCandidates(v: unknown): v is LiveLocator[] {
  if (!Array.isArray(v) || v.length > CANDIDATES_MAX) return false;
  for (let i = 0; i < v.length; i += CLAIM_SCOPE_MAX)
    if (!isScope(v.slice(i, i + CLAIM_SCOPE_MAX))) return false;
  return true;
}

function isPlanItem(v: unknown): v is PlanItemInput {
  if (!isObject(v) || !isScope(v.scope, v.intent)) return false;
  if (v.order !== undefined && !isCount(v.order)) return false;
  if (v.parentId !== undefined && !isItemId(v.parentId)) return false;
  return v.parent === undefined || isCount(v.parent);
}

/** The claim options `claim` and `take` share. */
function claimOptions(b: Body): boolean {
  return (
    isMode(b.mode) &&
    isTtl(b.ttlSec) &&
    (b.wait === undefined || typeof b.wait === "boolean") &&
    (b.fence === undefined || isFence(b.fence)) &&
    (b.candidates === undefined || isCandidates(b.candidates))
  );
}

const OPS: Record<CoordOp["op"], (b: Body) => boolean> = {
  claim: (b) => isScope(b.scope, b.intent) && claimOptions(b),
  take: (b) => isItemId(b.workItemId) && claimOptions(b),
  renew: (b) => isClaimId(b.claimId) && (b.ttlSec === undefined || isTtl(b.ttlSec)),
  release: (b) => isClaimId(b.claimId),
  takeover: (b) => isClaimId(b.claimId) && (b.ttlSec === undefined || isTtl(b.ttlSec)),
  plan: (b) =>
    Array.isArray(b.items) &&
    b.items.length >= 1 &&
    b.items.length <= WORK_ITEMS_PER_NODE &&
    b.items.every(isPlanItem),
  update: (b) =>
    isItemId(b.workItemId) &&
    (b.state === undefined || ["planned", "done", "abandoned"].includes(b.state as string)) &&
    (b.order === undefined || isCount(b.order)),
  stop: (b) =>
    Array.isArray(b.runIds) &&
    b.runIds.length >= 1 &&
    b.runIds.length <= 500 &&
    b.runIds.every(isRunId),
  preempt: (b) =>
    Array.isArray(b.blocks) &&
    isValid("live-frame", {
      schemaVersion: 1,
      kind: "notice",
      code: "preempted",
      blocks: b.blocks,
    }),
  view: () => true,
};

const RUN_ID = /^run_[A-Za-z0-9]{6,32}$/;
const TOOL = /^[a-z][a-z0-9_]{0,63}$/;

export function isTouch(v: unknown): boolean {
  if (!isObject(v) || !isObject(v.call)) return false;
  const { call, run } = v;
  if (typeof call.tool !== "string" || !TOOL.test(call.tool)) return false;
  if (call.ops !== undefined && !isCount(call.ops)) return false;
  // The activity follows from the tool's name here; a caller never sets it.
  if (call.activity !== undefined) return false;
  if (run === undefined) return true;
  if (!isObject(run) || typeof run.runId !== "string" || !RUN_ID.test(run.runId)) return false;
  if (
    run.parentRunId !== undefined &&
    !(typeof run.parentRunId === "string" && RUN_ID.test(run.parentRunId))
  )
    return false;
  return run.label === undefined || (typeof run.label === "string" && run.label.length <= 200);
}

/** The request a body holds, or nothing when it is not one. */
export function parseCoordRequest(body: unknown): CoordRequest | undefined {
  if (!isObject(body) || typeof body.op !== "string" || !Object.hasOwn(OPS, body.op))
    return undefined;
  if (!isLiveActor(body.actor)) return undefined;
  // A role is a person's only (§6): a request giving an agent one is not a request.
  if (body.role !== undefined && !(isLiveRole(body.role) && body.actor.kind === "human"))
    return undefined;
  if (
    body.requestId !== undefined &&
    !(typeof body.requestId === "string" && REQUEST_ID.test(body.requestId))
  )
    return undefined;
  if (body.touch !== undefined && !isTouch(body.touch)) return undefined;
  if (!OPS[body.op as CoordOp["op"]](body)) return undefined;
  return body as unknown as CoordRequest;
}
