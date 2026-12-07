/**
 * RFC-0058 §2: how the admin Worker talks to the live Durable Objects, and how they check what
 * they are told. Shared by `WorkspaceRoom`, `SiteLobby`, the build hub and the Worker-side calls
 * (`live-client.ts`).
 *
 * - Every request names its object: `Cloudhal-Room: <siteId>:<kind>:<nodeId>` for a room,
 *   `Cloudhal-Site: <siteId>` for a lobby. The objects never read `ctx.id.name`, which a forwarded
 *   request on a workerd cluster may lack (workerd#9017).
 * - The Worker authenticates; the objects trust the actor it sends (`Cloudhal-Actor`) and never
 *   read cookies. Only the Worker holds the bindings.
 * - Bodies are checked with the precompiled `live-frame` validator (hard rule 6), by placing the
 *   actor, locator or presence in a frame of the contract.
 */
import {
  isValid,
  type LiveActivity,
  type LiveActor,
  type LiveLocator,
} from "@cloudhal/core-contracts";
import type { LiveRun, NodeRollup, ToolCall } from "@cloudhal/core-ts/live";

export const ROOM_HEADER = "cloudhal-room";
export const SITE_HEADER = "cloudhal-site";
/** The actor as base64url JSON (names may be any language; headers are bytes). */
export const ACTOR_HEADER = "cloudhal-actor";
/** `edit` or `view` (§2's admission); view when absent. */
export const ACCESS_HEADER = "cloudhal-access";

export const ROOM_PATHS = {
  /** `GET`, WebSocket upgrade: a person joins (`Cloudhal-Actor`, `Cloudhal-Access`). */
  connect: "/connect",
  /** `GET` upgrade: a build listener (the Build view's stream). `POST` `BuildBody`: an event. */
  build: "/build",
  /** `POST` `TouchBody`: an agent's tool call on the node. */
  touch: "/touch",
  /** `POST` `{run}`; `POST` `{runId}`. */
  openRun: "/runs/open",
  closeRun: "/runs/close",
  /** `GET`: `{seq, presence, runs}` (the polling fallback, diagnostics). */
  state: "/state",
} as const;

export const LOBBY_PATHS = {
  /** `GET`, WebSocket upgrade: a list subscribes (`Cloudhal-Actor`). */
  connect: "/connect",
  /** `POST` `NodeRollup`: a room's roll-up. */
  rollup: "/rollup",
  /** `GET`: `{seq, nodes, runs}` (what lists past the cap poll). */
  state: "/state",
} as const;

/** The origins of requests to the objects (a Durable Object ignores the host). */
export const ROOM_ORIGIN = "https://workspace-room";
export const LOBBY_ORIGIN = "https://site-lobby";

export type LiveNodeKind = LiveLocator["node"]["kind"];
export type LiveAccess = "edit" | "view";

/** One room: a node of a site. */
export interface RoomRef {
  siteId: string;
  kind: LiveNodeKind;
  nodeId: string;
}

export interface TouchBody {
  actor: LiveActor;
  at: LiveLocator;
  call: ToolCall;
  run?: LiveRun;
}

export interface BuildBody {
  /** Unique per event: a retried post is sent once. */
  id: string;
  /** The RFC-0020 event, wrapped unchanged in a `build` frame. */
  event: Record<string, unknown>;
}

const ID = /^[a-z]+_[A-Za-z0-9]{6,32}$/;
const SITE_ID = /^site_[A-Za-z0-9]{6,32}$/;
const RUN_ID = /^run_[A-Za-z0-9]{6,32}$/;
const EVENT_ID = /^[A-Za-z0-9_-]{8,64}$/;
const KINDS: ReadonlySet<string> = new Set(["entry", "page", "menu", "term", "site"]);
const EPOCH = "1970-01-01T00:00:00.000Z";
/** Largest actor header we read (an actor is well under 3 KiB of JSON). */
const MAX_ACTOR_HEADER = 8 * 1024;

export const isSiteId = (value: unknown): value is string =>
  typeof value === "string" && SITE_ID.test(value);

/** `idFromName` of a room: the site id keeps rooms of different sites apart (RFC-0034). */
export const roomName = (ref: RoomRef): string => `${ref.siteId}:${ref.kind}:${ref.nodeId}`;

export function parseRoomName(name: string | null | undefined): RoomRef | undefined {
  if (!name || name.length > 120) return undefined;
  const [siteId, kind, nodeId, extra] = name.split(":");
  if (extra !== undefined || !isSiteId(siteId) || !kind || !KINDS.has(kind)) return undefined;
  if (!nodeId || !ID.test(nodeId)) return undefined;
  return { siteId, kind: kind as LiveNodeKind, nodeId };
}

/** True when `actor`, `at` and `activity` would make a presence entry of the contract. */
export function isPresenceShape(
  actor: unknown,
  at: unknown,
  activity: unknown = "viewing",
): boolean {
  return isValid("live-frame", {
    schemaVersion: 1,
    kind: "presenceDelta",
    seq: 0,
    upsert: [{ actor, at, activity, since: EPOCH }],
    remove: [],
  });
}

/** True for a site's presence list as a roll-up carries it (≤ 1,000 entries). */
export function isPresenceList(presence: unknown): boolean {
  return isValid("live-frame", {
    schemaVersion: 1,
    kind: "presenceDelta",
    seq: 0,
    upsert: presence,
    remove: [],
  });
}

export function isRun(run: unknown): run is LiveRun {
  if (typeof run !== "object" || run === null) return false;
  const r = run as Record<string, unknown>;
  for (const key of Object.keys(r))
    if (!["runId", "parentRunId", "label"].includes(key)) return false;
  if (typeof r.runId !== "string" || !RUN_ID.test(r.runId)) return false;
  if (
    r.parentRunId !== undefined &&
    (typeof r.parentRunId !== "string" || !RUN_ID.test(r.parentRunId))
  )
    return false;
  return r.label === undefined || (typeof r.label === "string" && r.label.length <= 200);
}

export const isRunId = (value: unknown): value is string =>
  typeof value === "string" && RUN_ID.test(value);

function isToolCall(call: unknown): call is ToolCall {
  if (typeof call !== "object" || call === null) return false;
  const c = call as Record<string, unknown>;
  if (typeof c.tool !== "string" || c.tool.length > 64) return false;
  if (c.ops !== undefined && !(Number.isSafeInteger(c.ops) && (c.ops as number) >= 0)) return false;
  return true;
}

export function isTouchBody(body: unknown): body is TouchBody {
  if (typeof body !== "object" || body === null) return false;
  const b = body as Record<string, unknown>;
  if (!isToolCall(b.call)) return false;
  if (b.run !== undefined && !isRun(b.run)) return false;
  // `stalled` is the room's to derive, never a caller's.
  const activity: LiveActivity = (b.call as ToolCall).activity ?? "viewing";
  return activity !== "stalled" && isPresenceShape(b.actor, b.at, activity);
}

export function isBuildBody(body: unknown): body is BuildBody {
  if (typeof body !== "object" || body === null) return false;
  const b = body as Record<string, unknown>;
  if (typeof b.id !== "string" || !EVENT_ID.test(b.id)) return false;
  return typeof b.event === "object" && b.event !== null && !Array.isArray(b.event);
}

export function isRollup(body: unknown): body is NodeRollup {
  if (typeof body !== "object" || body === null) return false;
  const b = body as Record<string, unknown>;
  const node = b.node as Record<string, unknown> | undefined;
  if (!isSiteId(b.siteId) || typeof node !== "object" || node === null) return false;
  if (typeof node.kind !== "string" || !KINDS.has(node.kind)) return false;
  if (typeof node.id !== "string" || !ID.test(node.id)) return false;
  if (!Array.isArray(b.runs) || b.runs.length > 1_000 || !b.runs.every(isRun)) return false;
  return isPresenceList(b.presence);
}

/** The actor header's value. */
export function encodeActor(actor: LiveActor): string {
  const bytes = new TextEncoder().encode(JSON.stringify(actor));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/** Reads the actor header; nothing when it is missing or not an actor of the contract. */
export function decodeActor(header: string | null): LiveActor | undefined {
  if (!header || header.length > MAX_ACTOR_HEADER) return undefined;
  try {
    const binary = atob(header.replaceAll("-", "+").replaceAll("_", "/"));
    const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    const actor: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes),
    );
    const at = { siteId: "site_000000", node: { kind: "site", id: "site_000000" } };
    return isPresenceShape(actor, at) ? (actor as LiveActor) : undefined;
  } catch {
    return undefined;
  }
}

export const readAccess = (header: string | null): LiveAccess =>
  header === "edit" ? "edit" : "view";
