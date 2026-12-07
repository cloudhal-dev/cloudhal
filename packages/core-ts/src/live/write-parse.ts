/**
 * Reading a room write (`RoomWriteRequest`, RFC-0058 §6a.3) from a request body, for the runtimes
 * whose rooms sit behind a `fetch()` (the Durable Object). The caller's identity parts are checked
 * as `parseCoordRequest` checks them; the tool's arguments are the tool's to check (the room runs
 * the tool itself), so here they only have to be an object. Anything else reads as nothing (400).
 */
import { isValid } from "@cloudhal/core-contracts";
import { isLiveRole } from "./claim-rules.ts";
import { isTouch, REQUEST_ID } from "./coordination-parse.ts";
import { isLiveActor } from "./signing.ts";
import { isRoomWriteTool, type RoomWriteRequest, type RoomWriter } from "./write-types.ts";

type Body = Record<string, unknown>;
const isObject = (v: unknown): v is Body =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const SCOPE = /^[a-z*][a-z0-9:_*.-]{0,63}$/;
const ACTOR_KINDS = new Set(["human", "agent", "system"]);
const isString = (v: unknown, max: number): v is string =>
  typeof v === "string" && v.length > 0 && v.length <= max;

function isWriter(v: unknown): v is RoomWriter {
  if (!isObject(v) || !isObject(v.actor)) return false;
  const { actor } = v;
  if (!ACTOR_KINDS.has(actor.kind as string) || !isString(actor.id, 200)) return false;
  if (actor.name !== undefined && !(typeof actor.name === "string" && actor.name.length <= 200))
    return false;
  if (!Array.isArray(v.scopes) || v.scopes.length > 200) return false;
  if (!v.scopes.every((s) => typeof s === "string" && SCOPE.test(s))) return false;
  return v.mode === undefined || isString(v.mode, 32);
}

/** One locator as a claim's scope would carry it. */
const isAt = (at: unknown): boolean =>
  isValid("live-frame", {
    schemaVersion: 1,
    kind: "claim",
    scope: [at],
    intent: "x",
    mode: "soft",
    ttlSec: 1,
  });

const isClaimId = (claimId: unknown): boolean =>
  isValid("live-frame", { schemaVersion: 1, kind: "release", claimId });

/** The write a body holds, or nothing when it is not one. */
export function parseRoomWrite(body: unknown): RoomWriteRequest | undefined {
  if (!isObject(body) || !isRoomWriteTool(body.tool) || !isObject(body.args)) return undefined;
  if (!(typeof body.requestId === "string" && REQUEST_ID.test(body.requestId))) return undefined;
  if (!isLiveActor(body.actor) || !isWriter(body.writer)) return undefined;
  // A role is a person's only (§6).
  if (body.role !== undefined && !(isLiveRole(body.role) && body.actor.kind === "human"))
    return undefined;
  if (!isString(body.client, 200) || typeof body.formsWrite !== "boolean") return undefined;
  if (body.claimId !== undefined && !isClaimId(body.claimId)) return undefined;
  if (body.touch !== undefined && !isTouch(body.touch)) return undefined;
  if (!isAt(body.at)) return undefined;
  if (
    body.maxAgents !== undefined &&
    !(Number.isInteger(body.maxAgents) && (body.maxAgents as number) >= 1)
  )
    return undefined;
  return body as unknown as RoomWriteRequest;
}
