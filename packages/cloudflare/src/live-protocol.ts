/**
 * RFC-0058 §2: how the admin Worker talks to the live Durable Objects, and how they check what
 * they are told. Shared by `WorkspaceRoom`, `SiteLobby`, the build hub and the Worker-side calls
 * (`live-client.ts`).
 *
 * - Every request names its object: `Cloudhal-Room: <siteId>:<kind>:<nodeId>` for a room,
 *   `Cloudhal-Site: <siteId>` for a lobby. The objects never read `ctx.id.name`, which a forwarded
 *   request on a workerd cluster may lack (workerd#9017).
 * - The Worker authenticates; the objects trust only the actor it signs (`Cloudhal-Actor`, phase
 *   A5: `@cloudhal/core-ts/live`'s `signActor`, HMAC under a key derived from `BETTER_AUTH_SECRET`,
 *   naming the room and expiring after a minute) and never read cookies. An unsigned, forged,
 *   expired or other room's header is refused (401 `actor_unsigned`). Only the Worker holds the
 *   bindings.
 * - Bodies are checked with the precompiled `live-frame` validator (hard rule 6), by placing the
 *   actor, locator or presence in a frame of the contract.
 */
import {
  isValid,
  type LiveActivity,
  type LiveActor,
  type LiveLocator,
} from "@cloudhal/core-contracts";
import {
  type LiveAccess,
  type LiveOwnGrant,
  type LiveRole,
  type LiveRun,
  liveKey,
  type NodeRollup,
  type SignedActor,
  type ToolCall,
  verifyActor,
} from "@cloudhal/core-ts/live";

export type { LiveAccess } from "@cloudhal/core-ts/live";

export const ROOM_HEADER = "cloudhal-room";
export const SITE_HEADER = "cloudhal-site";
/** The signed actor (`SignedActor`: actor, access, room, expiry; a join's token id and connection). */
export const ACTOR_HEADER = "cloudhal-actor";

export const ROOM_PATHS = {
  /**
   * `GET`, WebSocket upgrade: a person joins (`Cloudhal-Actor` with `jti`, taken once, `conn` and
   * `until`, the 15-minute rejoin).
   */
  connect: "/connect",
  /**
   * `POST`, a client frame of a server-sent events connection (the fallback): the body as the
   * socket would carry it, `ping` included; `Cloudhal-Actor` names the `conn`, which must be the
   * actor's. 204, 404 `connection_unknown`, 429 `slow_down` (`retryAfterMs`).
   */
  frames: "/frames",
  /** `GET` upgrade: a build listener (the Build view's stream). `POST` `BuildBody`: an event. */
  build: "/build",
  /** `POST` `TouchBody`: an agent's tool call on the node. */
  touch: "/touch",
  /** `POST` `{run}`; `POST` `{runId}`. */
  openRun: "/runs/open",
  closeRun: "/runs/close",
  /** `GET`: `{seq, presence, runs}` (the polling fallback, diagnostics). */
  state: "/state",
  /**
   * `POST` a `CoordRequest` (phase B's room API: claims, work items, Take over, Stop, the view):
   * 200 with the `CoordAnswer`, refusals included; 400 `coord_invalid`. A repeated `requestId` is
   * answered as the first time.
   */
  coord: "/coord",
  /**
   * `POST` a `RoomWriteRequest` (phase B4a, §6a.3: an agent's write for the room to sequence):
   * 200 with the `RoomWriteAnswer` once the op is durable in the room's storage, refusals
   * included; 400 `write_invalid`, 413 `write_too_large`, 503 `room_store_missing`. A repeated
   * `requestId` is answered as the first time.
   */
  write: "/write",
  /**
   * `POST` a `PageSaveRequest` (phase C4b, §4: a person's whole-page REST save while the page's
   * room is live): 200 with the `PageSaveAnswer` once a checkpoint stored it (`store` when nobody
   * is in the room and nothing waits); 400 `save_invalid`, 413 `save_too_large`.
   */
  save: "/save",
  /**
   * `GET`, WebSocket upgrade (B5, §6a.1): an agent's `subscriptions/listen` stream, held by the
   * Worker. `Cloudhal-Actor` signed with `conn` (the listener id) and `until`; the scopes in
   * `Cloudhal-Listen-Scopes` (`room-listeners.ts`). 101; 400 `listen_scopes_invalid`, 401, 409
   * `connection_taken`, 413 `listen_scopes_too_large`, 429 `listen_full` past 500 listeners.
   */
  listen: "/listen",
  /**
   * `POST` an `ExternalChange` (phase C5, §5: a page or entry write outside the room committed
   * `rev`): 200 `{live, notices}` once the room folded it in (its `changed` goes out with the next
   * batch); 400 `external_invalid`.
   */
  external: "/external",
  /**
   * `POST` a `YieldRequest` (phase C5, §5: such a write about to commit, with the node it writes):
   * 200 `{live, checkpointed}`, after a checkpoint when the write touches the room's unsaved ops;
   * 400 `yield_invalid`, 413 `yield_too_large`.
   */
  yield: "/yield",
  /**
   * `GET` (phase D4, §4 "Agents"): an entry's body as an agent reads it while people edit it live,
   * 200 `{read}` with the `LiveBodyRead`, or `null` when it is not live in this room.
   */
  body: "/body",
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
  /** B4b: answer with the agent's waiting notices (200 `{notices}`; 204 when none wait). */
  notices?: boolean;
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
  if (b.notices !== undefined && typeof b.notices !== "boolean") return false;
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

/** An actor as unsigned base64url JSON (test fixtures pass one in a query). */
export function encodeActor(actor: LiveActor): string {
  const bytes = new TextEncoder().encode(JSON.stringify(actor));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/** Reads `encodeActor`'s value; nothing when it is missing or not an actor of the contract. */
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

/** The person a join or a fallback frame is for, as the Worker decided it. */
export interface SignedJoin {
  actor: LiveActor;
  access: LiveAccess;
  /** The connection (the Worker chooses it, so the fallback's frames can name it). */
  conn: string;
  /** A join's token id (the object takes it once) and when the connection must rejoin. */
  jti?: string;
  until?: number;
  /** Phase B: the person's role on the site, and whether the site is at `coordination`. */
  role?: LiveRole | undefined;
  coordination?: boolean | undefined;
  /** Phase C4b: the person holds `forms:write`, so their page patches may change a Form. */
  formsWrite?: boolean | undefined;
  /** Phase D3: the site is at `bodies` (body steps go through the room). */
  bodies?: boolean | undefined;
  /** #619: edit access only because the article is the person's own; checked on every write. */
  own?: LiveOwnGrant | undefined;
}

/**
 * The signed actor of a request to the object `room`, or nothing when the header is missing,
 * forged, expired or another room's, or the object has no secret to check it with.
 */
export async function readSigned(
  request: Request,
  room: string,
  secret: string | undefined,
): Promise<SignedActor | undefined> {
  if (!secret || secret.length < 32) return undefined;
  const key = await liveKey(secret, "actor");
  return verifyActor(key, request.headers.get(ACTOR_HEADER), room, Date.now());
}
