/**
 * RFC-0058 §3 and §7: what the MCP server needs from a runtime's live rooms, and the isolate
 * memory that keeps agents' presence cheap.
 *
 * - `LiveRooms` is the runtime's side, like `BuildObserver`: `@cloudhal/cloudflare` implements it
 *   over the `WorkspaceRoom` and `SiteLobby` Durable Objects (`live-mcp.ts`), and `cloudhal
 *   studio` over its in-process rooms (`@cloudhal/api/node`'s `nodeLive()`, phase A5), so a local
 *   agent shows in the local Studio. `cloudhal mcp` (stdio, a process apart from any Studio)
 *   passes none: its calls touch nothing and `get_activity` says rooms are unavailable.
 * - `LiveMemory` holds, per isolate, the site's `live` level for 10 s and when each agent last
 *   touched each node, so reads touch a room at most once per agent per node every 10 s (§3,
 *   §6a.8's request budget). Writes always touch.
 * - Every room call runs inside `withinBudget`: 250 ms, never thrown (a touch never fails or slows
 *   a tool call beyond that).
 */
import type { LiveActor, LiveFrame, LiveLocator, LivePresence } from "@cloudhal/core-contracts";
import { type LiveLevel, LiveSettingsStore } from "@cloudhal/core-ts";
import {
  type CoordAnswer,
  type CoordRequest,
  type LiveNotice,
  type LiveRun,
  MAX_AGENTS_PER_PRINCIPAL,
  type NodeRollup,
  type RoomWriteAnswer,
  type RoomWriteRequest,
  type ToolCall,
} from "@cloudhal/core-ts/live";
import type { ToolContext } from "./common.ts";
import type { LiveBodyRead } from "./live-room-body-read.ts";
import type {
  ExternalAnswer,
  ExternalChange,
  YieldAnswer,
  YieldRequest,
} from "./live-room-external.ts";
import type { PageSaveAnswer, PageSaveRequest } from "./live-room-save.ts";

/** A touch never holds a tool call up longer than this (§3). */
export const TOUCH_BUDGET_MS = 250;
/** A read touches a node again only after this long (per agent, per node, per isolate). */
export const READ_TOUCH_GAP_MS = 10_000;
/** How long an isolate trusts a site's `live` level it read. */
export const LEVEL_TTL_MS = 10_000;
/** Most (agent, node) pairs an isolate remembers; past it the stale ones are dropped. */
const MAX_REMEMBERED = 10_000;

export type LiveNode = LiveLocator["node"];

/** One agent's tool call on one node, after the policy decision. */
export interface LiveTouch {
  actor: LiveActor;
  at: LiveLocator;
  call: ToolCall;
  /** The agent's run, when one is open (the room keeps the agent while it lasts). */
  run?: LiveRun;
  /**
   * B4b (§6): the call's reply can carry `notices[]`, so the room hands over the agent's waiting
   * notices with its answer.
   */
  notices?: boolean;
}

/** A room's answer to a touch: taken or not, and the agent's notices when it asked for them. */
export type TouchAnswer = boolean | { notices: LiveNotice[] };

/** A room's presence now. */
export interface RoomView {
  seq: number;
  presence: LivePresence[];
  runs: LiveRun[];
}

/** A site lobby's picture now. */
export interface LobbyView {
  seq: number;
  nodes: NodeRollup[];
  runs: LiveRun[];
}

/** One listening agent on one node's room (§6a.1). */
export interface RoomListenRequest {
  /** Unique per stream and target: 8-64 of `[A-Za-z0-9-]` (the room signs it as a connection). */
  listenerId: string;
  /** The listening agent; its notices come on the stream. */
  actor: LiveActor;
  /** Locators on the node; none is the whole node. */
  scopes: LiveLocator[];
  /** Where the room's frames go, batched; `end` once when the room ends the stream. */
  sink: { frames(frames: LiveFrame[]): void; end(reason: string): void };
}

export type RoomListen = { status: "open"; close(): void } | { status: "full" };

/** The runtime's live rooms (RFC-0058 §2), as the MCP server uses them. */
export interface LiveRooms {
  /**
   * Sends one touch to the locator's room; true (or the agent's notices, when the touch asked for
   * them and some were waiting) when the room took it.
   */
  touch(touch: LiveTouch): Promise<TouchAnswer>;
  /** A session run closed: the rooms showing it let its agents go. */
  closeRun(siteId: string, runId: string): Promise<void>;
  room(siteId: string, node: LiveNode): Promise<RoomView>;
  lobby(siteId: string): Promise<LobbyView>;
  /**
   * Phase B (§6, §6a.4–5): one room API request to the node's room (claims, work items, Take
   * over, its view). Refusals are answers; a throw means the room did not answer. A runtime
   * without it answers the claim tools `room_unavailable`.
   */
  coord?(siteId: string, node: LiveNode, request: CoordRequest): Promise<CoordAnswer>;
  /**
   * Stop (§6): every room of the site showing one of `runIds` ends their claims and refuses them
   * from now on (`run_stopped`). `runIds` is the run and its child runs.
   */
  stop?(siteId: string, runIds: string[], by: LiveActor): Promise<void>;
  /**
   * Phase B4a (§6a.3): one write call for the node's room to sequence (`writeInRoom`). Refusals
   * are answers; a throw means the room did not answer (`room_unavailable`). A runtime without it
   * writes to the store as before.
   */
  write?(siteId: string, node: LiveNode, request: RoomWriteRequest): Promise<RoomWriteAnswer>;
  /**
   * Phase B5 (§6a.1, §6a.6): a listening agent's stream of the node's room. The room sends the
   * sink its scoped frames and the digest; `close()` ends it. A full room answers `full`; a throw
   * means the room did not answer. A runtime without it refuses `subscriptions/listen`.
   */
  listen?(siteId: string, node: LiveNode, request: RoomListenRequest): Promise<RoomListen>;
  /**
   * Phase C4b (§4): a person's whole-page save (REST `PUT`, Build chat) for the page's room while
   * it is live: applied as their patch and answered once a checkpoint stored it, or `store` when
   * the room is not live (the caller writes to the store as before). A throw means the room did
   * not answer; the caller writes to the store.
   */
  savePage?(siteId: string, pageId: string, request: PageSaveRequest): Promise<PageSaveAnswer>;
  /**
   * Phase C5 (§5): a page or entry write that did not go through the node's room committed. The
   * room folds it in, tells everyone `changed`, and answers the notices for the writer
   * (`merged_live`). A throw means the room did not answer; the write stands either way.
   */
  external?(siteId: string, node: LiveNode, change: ExternalChange): Promise<ExternalAnswer>;
  /**
   * Phase C5 (§5): such a write about to commit. A room whose unsaved ops it touches checkpoints
   * first, so the write's CAS fails (409) instead of overwriting them.
   */
  yieldTo?(siteId: string, node: LiveNode, request: YieldRequest): Promise<YieldAnswer>;
  /**
   * Phase D4 (§4 "Agents"): an entry's body as its room holds it while people edit it live, for
   * `get_body` and `get_entry`; nothing when it is not live there (or no room is open). A throw or
   * a late answer: the caller reads the store.
   */
  readBody?(siteId: string, node: LiveNode): Promise<LiveBodyRead | undefined>;
  /** The memory to use instead of the isolate's (tests). */
  readonly memory?: LiveMemory | undefined;
}

/** Resolves to `fallback` after `ms`, or when `work` fails; never throws. */
export async function withinBudget<T>(work: () => Promise<T>, fallback: T, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  try {
    return await Promise.race([work().catch(() => fallback), late]);
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}

/** Per-isolate memory: the sites' `live` levels and the agents' last read touches. */
export class LiveMemory {
  readonly #levels = new Map<string, { level: LiveLevel; at: number }>();
  readonly #maxAgents = new Map<string, { value: number; at: number }>();
  readonly #touched = new Map<string, number>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** The site's level, read at most once per `LEVEL_TTL_MS`; `off` when it cannot be read. */
  async level(siteId: string, read: () => Promise<LiveLevel>): Promise<LiveLevel> {
    const now = this.#now();
    const known = this.#levels.get(siteId);
    if (known && now - known.at < LEVEL_TTL_MS) return known.level;
    const level = await read().catch(() => "off" as const);
    if (this.#levels.size >= MAX_REMEMBERED) this.#levels.clear();
    this.#levels.set(siteId, { level, at: now });
    return level;
  }

  /** The site's `live.maxAgents`, read at most once per `LEVEL_TTL_MS`; the default when unread. */
  async maxAgents(siteId: string, read: () => Promise<number>): Promise<number> {
    const now = this.#now();
    const known = this.#maxAgents.get(siteId);
    if (known && now - known.at < LEVEL_TTL_MS) return known.value;
    const value = await read().catch(() => MAX_AGENTS_PER_PRINCIPAL);
    if (this.#maxAgents.size >= MAX_REMEMBERED) this.#maxAgents.clear();
    this.#maxAgents.set(siteId, { value, at: now });
    return value;
  }

  /**
   * Whether a call should touch its node now: writes always, reads when this key has not
   * touched within `READ_TOUCH_GAP_MS`. Records the touch it allows.
   */
  admit(key: string, write: boolean): boolean {
    const now = this.#now();
    const last = this.#touched.get(key);
    if (!write && last !== undefined && now - last < READ_TOUCH_GAP_MS) return false;
    if (this.#touched.size >= MAX_REMEMBERED) this.#prune(now);
    this.#touched.set(key, now);
    return true;
  }

  #prune(now: number): void {
    for (const [key, at] of this.#touched)
      if (now - at >= READ_TOUCH_GAP_MS) this.#touched.delete(key);
    if (this.#touched.size >= MAX_REMEMBERED) this.#touched.clear();
  }
}

/** The isolate's memory (module scope: Workers build a server per request). */
export const isolateMemory = new LiveMemory();

/** The site's `live` level, from the isolate's memory or the store. */
export function liveLevel(ctx: ToolContext, siteId: string): Promise<LiveLevel> {
  const memory = ctx.live?.memory ?? isolateMemory;
  return memory.level(siteId, () => new LiveSettingsStore(ctx.store.sql).level(siteId));
}

/** The site's `live.maxAgents` (B4b, §6a.7), from the isolate's memory or the store. */
export function liveMaxAgents(ctx: ToolContext, siteId: string): Promise<number> {
  const memory = ctx.live?.memory ?? isolateMemory;
  return memory.maxAgents(
    siteId,
    async () => (await new LiveSettingsStore(ctx.store.sql).settings(siteId)).maxAgents,
  );
}
