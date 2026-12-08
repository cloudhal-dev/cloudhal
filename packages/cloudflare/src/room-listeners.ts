/**
 * `WorkspaceRoom`'s listening agents (RFC-0058 §6a.1, B5 #588). The admin Worker holds an agent's
 * MCP `subscriptions/listen` stream and opens one hibernatable socket to the room per target
 * (`GET /listen`, the actor signed like a join, its connection the listener id, `until` the
 * stream's end). The room keeps at most `ROOM_LISTENER_CAP` (500) such sockets; past it the
 * upgrade is refused (429 `listen_full`).
 *
 * People's sockets still get every batch. A listener socket gets only its scopes' frames
 * (`listenerBatch`: presence without carets or avatars, claims and work items in scope, its own
 * notices) and a `digest` at most once a second for the rest; it never sends the room anything
 * but pings, which the runtime answers. Its scopes live in the socket's attachment (≤ 2 KiB; more
 * is refused, 413 `listen_scopes_too_large`), so a woken room rebuilds its listeners from the
 * sockets and sends each a fresh scoped `welcome`. Past `until` the room closes the socket (1012),
 * a backstop behind the MCP server's own 15-minute end.
 */
import { isValid, type LiveFrame, type LiveLocator } from "@cloudhal/core-contracts";
import {
  type Coordination,
  LISTEN_SCOPES_MAX,
  LISTEN_TTL_MS,
  type ListenedNode,
  listenerBatch,
  listenerWelcome,
  type PresenceRoom,
  ROOM_LISTENER_CAP,
  RoomListeners,
  type SignedActor,
} from "@cloudhal/core-ts/live";
import type { RoomRef } from "./live-protocol.ts";
import { closeQuietly, type LiveRuntime, problem, sendText } from "./live-sockets.ts";

export const LISTEN_TAG = "r:listen";
/** The listener's scopes: `encodeURIComponent(JSON.stringify(LiveLocator[]))`. */
export const SCOPES_HEADER = "cloudhal-listen-scopes";
const MAX_SCOPES_HEADER = 24 * 1024;
const MAX_ATTACHMENT = 2 * 1024;
/** A socket kept past its stream's end by this much is closed by the room. */
const UNTIL_SLACK_MS = 60_000;
const EPOCH = "1970-01-01T00:00:00.000Z";

interface ListenAttachment {
  listen: true;
  actorId: string;
  connId: string;
  until: number;
  scopes: LiveLocator[];
}

function listenOf(ws: WebSocket): ListenAttachment | undefined {
  const a = ws.deserializeAttachment() as Partial<ListenAttachment> | null;
  if (a?.listen !== true || typeof a.actorId !== "string" || typeof a.connId !== "string")
    return undefined;
  if (!Number.isSafeInteger(a.until) || !Array.isArray(a.scopes)) return undefined;
  return a as ListenAttachment;
}

/** True for a listener socket (its messages and closes are not a person's). */
export const isListenSocket = (ws: WebSocket): boolean => listenOf(ws) !== undefined;

/** The scopes of a `/listen` request, each a locator of this room's node; nothing when not. */
export function readScopes(request: Request, ref: RoomRef): LiveLocator[] | undefined {
  const header = request.headers.get(SCOPES_HEADER) ?? "%5B%5D";
  if (header.length > MAX_SCOPES_HEADER) return undefined;
  let scopes: unknown;
  try {
    scopes = JSON.parse(decodeURIComponent(header));
  } catch {
    return undefined;
  }
  if (!Array.isArray(scopes) || scopes.length > LISTEN_SCOPES_MAX) return undefined;
  for (const at of scopes as LiveLocator[]) {
    if (typeof at !== "object" || at === null) return undefined;
    if (at.siteId !== ref.siteId || at.node?.kind !== ref.kind || at.node?.id !== ref.nodeId)
      return undefined;
    const frame = {
      schemaVersion: 1,
      kind: "presenceDelta",
      seq: 0,
      upsert: [
        {
          actor: { kind: "agent", id: "agent_scopecheck", name: "s", color: "#000000" },
          at,
          activity: "viewing",
          since: EPOCH,
        },
      ],
      remove: [],
    };
    if (!isValid("live-frame", frame)) return undefined;
  }
  return scopes as LiveLocator[];
}

export class RoomListenerSockets {
  readonly #state: DurableObjectState;
  readonly #runtime: LiveRuntime;
  readonly #listeners = new RoomListeners();

  constructor(state: DurableObjectState, runtime: LiveRuntime) {
    this.#state = state;
    this.#runtime = runtime;
  }

  /** How many agents listen. */
  get size(): number {
    return this.#listeners.size;
  }

  #sockets(): WebSocket[] {
    return this.#state.getWebSockets(LISTEN_TAG);
  }

  /** A woken room: the listeners again, from their sockets, each sent a fresh scoped `welcome`. */
  restore(room: PresenceRoom, coord: Coordination): void {
    for (const ws of this.#sockets()) {
      const a = listenOf(ws);
      if (!a) {
        closeQuietly(ws, 1012, "rejoin");
        continue;
      }
      const view = this.#listeners.add({ id: a.connId, actorId: a.actorId, scopes: a.scopes });
      if (view) sendText(ws, JSON.stringify(listenerWelcome(view, room, coord)));
      else closeQuietly(ws, 1013, "listen_full");
    }
  }

  /** `GET /listen`: an agent's listener, for the actor the Worker signed. */
  accept(input: {
    request: Request;
    signed: SignedActor | undefined;
    ref: RoomRef;
    room: PresenceRoom;
    coord: Coordination;
  }): Response {
    const { signed } = input;
    if (!signed?.conn || signed.actor.kind === "human") return problem(401, "actor_unsigned");
    const scopes = readScopes(input.request, input.ref);
    if (!scopes) return problem(400, "listen_scopes_invalid");
    const sockets = this.#sockets();
    if (sockets.length >= ROOM_LISTENER_CAP) return problem(429, "listen_full");
    if (this.#state.getWebSockets(`l:${signed.conn}`).length > 0)
      return problem(409, "connection_taken");
    const attachment: ListenAttachment = {
      listen: true,
      actorId: signed.actor.id,
      connId: signed.conn,
      until:
        Math.min(signed.until ?? Number.POSITIVE_INFINITY, Date.now() + LISTEN_TTL_MS) +
        UNTIL_SLACK_MS,
      scopes,
    };
    if (JSON.stringify(attachment).length > MAX_ATTACHMENT)
      return problem(413, "listen_scopes_too_large");
    const view = this.#listeners.add({ id: signed.conn, actorId: signed.actor.id, scopes });
    if (!view) return problem(429, "listen_full");
    const [client, server] = this.#runtime.pair();
    this.#state.acceptWebSocket(server, [LISTEN_TAG, `l:${signed.conn}`]);
    server.serializeAttachment(attachment);
    sendText(server, JSON.stringify(listenerWelcome(view, input.room, input.coord)));
    return this.#runtime.upgrade(client);
  }

  /** A listener socket closed (the Worker's stream ended). */
  left(ws: WebSocket): void {
    const a = listenOf(ws);
    if (a) this.#listeners.remove(a.connId);
  }

  /** Blocks a write changed, for the digests. */
  changed(blocks: readonly string[], at: Pick<LiveLocator, "siteId" | "node">): void {
    if (this.#listeners.size > 0 && blocks.length > 0) this.#listeners.changed(blocks, at);
  }

  /** One tick: each listener's scoped frames and digest; sockets past `until` closed. */
  flush(input: {
    room: PresenceRoom;
    coord: Coordination;
    frames: readonly LiveFrame[];
    /** The room's node and stored `rev` (C5's summaries of the document's changes). */
    node?: ListenedNode | undefined;
  }): void {
    if (this.#listeners.size === 0) return;
    const now = Date.now();
    const byId = new Map<string, WebSocket>();
    for (const ws of this.#sockets()) {
      const a = listenOf(ws);
      if (!a) continue;
      if (a.until <= now) {
        this.#listeners.remove(a.connId);
        closeQuietly(ws, 1012, "rejoin");
      } else byId.set(a.connId, ws);
    }
    for (const view of this.#listeners.views())
      if (!byId.has(view.spec.id)) this.#listeners.remove(view.spec.id);
    const batch = listenerBatch({ listeners: this.#listeners, ...input, now });
    for (const [id, frames] of batch) {
      const ws = byId.get(id);
      if (ws) for (const frame of frames) sendText(ws, JSON.stringify(frame));
    }
  }

  /** When a digest or a socket's end next asks for a tick. */
  nextWake(): number | undefined {
    if (this.#listeners.size === 0) return undefined;
    let wake = this.#listeners.nextWake();
    for (const ws of this.#sockets()) {
      const until = listenOf(ws)?.until;
      if (until !== undefined && (wake === undefined || until < wake)) wake = until;
    }
    return wake;
  }
}
