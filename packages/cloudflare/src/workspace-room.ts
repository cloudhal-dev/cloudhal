/**
 * `WorkspaceRoom` (RFC-0058 §2): one Durable Object per document, `idFromName("<siteId>:<kind>:
 * <nodeId>")`, bound as `ROOMS`. It wraps `@cloudhal/core-ts/live`'s `PresenceRoom` with sockets,
 * storage and the alarm; the presence rules are the core's.
 *
 * - **People** join over a hibernatable WebSocket (`GET /connect`) with the actor the Worker
 *   signed (`readSigned`; phase A5): the join's token id is taken once, the connection id is the
 *   Worker's, and the socket is tagged with the actor id, access and connection, the attachment
 *   `{actorId, connId, lastAck, access, until}`. A join ends after 15 minutes (`notice rejoin` a
 *   minute before, then 1012); a socket over 30 frames a second is told `slow_down`, then closed
 *   (1008), by `ConnGuard`. The server-sent events fallback's frames arrive as `POST /frames`. Pings are answered by the runtime
 *   (`setWebSocketAutoResponse`) without waking the room; on each tick the room reads
 *   `getWebSocketAutoResponseTimestamp` and counts it as a heartbeat, so a socket that stopped
 *   pinging stalls at 45 s and is closed at 120 s.
 * - **Agents** appear through `POST /touch` (their tool calls), and their runs through
 *   `POST /runs/open|close`.
 * - **Build events** (RFC-0020 §6) are `build` frames for the page's build listeners
 *   (`GET /build`, the Build view's server-sent events stream); `POST /build` sends one.
 * - Frames go out in 50 ms batches; the roll-up goes to the site's lobby at most once a second.
 * - **Losing memory.** Hibernation and eviction keep the sockets and drop the objects. The room
 *   saves its presence (`PresenceRoom.save`, at most once a second, overwritten in place, deleted
 *   when the room empties) in its own storage and, when it is constructed again, restores it with
 *   the sockets from `getWebSockets()` and their attachments. Clients see nothing; `seq` goes on
 *   from the highest `lastAck`.
 * - Every endpoint is idempotent: a touch or a run is an upsert, a build event carries an id,
 *   a roll-up replaces the last. Every request names the room (`Cloudhal-Room`).
 */
import {
  BUILD_LISTENER_CAP,
  type LiveRun,
  MAX_CLIENT_FRAME_BYTES,
  PING_TEXT,
  PresenceRoom,
  type RestoredConn,
  ROOM_PEOPLE_CAP,
  type SavedRoom,
} from "@cloudhal/core-ts/live";
import { pushRollup } from "./live-client.ts";
import { ConnGuard } from "./live-conns.ts";
import {
  type BuildBody,
  isBuildBody,
  isRun,
  isRunId,
  isTouchBody,
  parseRoomName,
  ROOM_HEADER,
  ROOM_PATHS,
  type RoomRef,
  readSigned,
  roomName,
} from "./live-protocol.ts";
import {
  type Attachment,
  attach,
  attachmentOf,
  autoRespond,
  closeQuietly,
  isUpgrade,
  type LiveRuntime,
  lastAckOf,
  noContent,
  Pacer,
  problem,
  readJson,
  refuseFull,
  sendFrames,
  sendText,
  workerdRuntime,
} from "./live-sockets.ts";

export interface WorkspaceRoomEnv {
  /** The site lobbies the room pushes its roll-up to. */
  LOBBIES?: DurableObjectNamespace;
  /** The session secret the signed actor's key derives from; without it no one joins. */
  BETTER_AUTH_SECRET?: string;
}

const NAME_KEY = "room";
const SAVED_KEY = "presence";
/** The room saves its presence at most this often. */
const SAVE_GAP_MS = 1_000;
/** A saved presence larger than this is not written (far above 600 entries; workerd#8275). */
const SAVE_MAX_CHARS = 1_000_000;
/** Build event ids remembered, so a retried post is sent once. */
const SEEN_IDS = 64;
const MAX_BODY = 512 * 1024;
const MAX_BUILD_BODY = 8 * 1024 * 1024;
const PEOPLE = ["r:edit", "r:view"] as const;
const BUILD = "r:build";

type Handler = (request: Request) => Promise<Response> | Response;

/**
 * The `WorkspaceRoom` Durable Object. A plain class (no `cloudflare:workers` import), so it runs
 * on Node against a fake state and runtime in tests; workerd passes only `state` and `env`.
 */
export class WorkspaceRoom {
  readonly state: DurableObjectState;
  readonly #runtime: LiveRuntime;
  readonly env: WorkspaceRoomEnv;
  #ref: RoomRef | undefined;
  #room: PresenceRoom | undefined;
  readonly #pacer: Pacer;
  readonly #outbox: string[] = [];
  readonly #seen: string[] = [];
  readonly #guard = new ConnGuard();
  #dirty = false;
  #savedAt = Number.NEGATIVE_INFINITY;
  readonly #routes: Record<string, Handler> = {
    [`GET ${ROOM_PATHS.connect}`]: (r) => this.#connect(r),
    [`POST ${ROOM_PATHS.frames}`]: (r) => this.#frames(r),
    [`GET ${ROOM_PATHS.build}`]: (r) => this.#listen(r),
    [`POST ${ROOM_PATHS.build}`]: (r) => this.#build(r),
    [`POST ${ROOM_PATHS.touch}`]: (r) => this.#touch(r),
    [`POST ${ROOM_PATHS.openRun}`]: (r) => this.#openRun(r),
    [`POST ${ROOM_PATHS.closeRun}`]: (r) => this.#closeRun(r),
    [`GET ${ROOM_PATHS.state}`]: () => this.#stateOf(),
  };

  constructor(state: DurableObjectState, env: WorkspaceRoomEnv, runtime = workerdRuntime) {
    this.state = state;
    this.env = env;
    this.#runtime = runtime;
    this.#pacer = new Pacer(state.storage, () => this.#tick());
    autoRespond(state, runtime);
    const ref = parseRoomName(state.storage.kv.get<string>(NAME_KEY));
    if (ref) this.#open(ref, true);
  }

  async fetch(request: Request): Promise<Response> {
    const ref = parseRoomName(request.headers.get(ROOM_HEADER));
    if (!ref) return problem(400, "room_header_missing");
    if (!this.#ref) {
      this.state.storage.kv.put(NAME_KEY, roomName(ref));
      this.#open(ref, false);
    } else if (roomName(this.#ref) !== roomName(ref)) return problem(409, "room_mismatch");
    const handler = this.#routes[`${request.method} ${new URL(request.url).pathname}`];
    return handler ? handler(request) : problem(404, "not_found");
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    const a = attachmentOf(ws);
    if (!this.#room || !a || typeof message !== "string") return;
    const verdict = this.#guard.admit(ws, a.connId);
    if (verdict.kind === "close") this.#left(ws, false);
    if (verdict.kind !== "ok") return;
    this.#receive(ws, a, message);
  }

  /**
   * One client frame on `ws`, after the rate check. Phase A's client frames are `hello` and
   * `presence`, which viewers may send too; later kinds will be edit access only.
   */
  #receive(ws: WebSocket, a: Attachment, message: string): void {
    const room = this.#room as PresenceRoom;
    const result = room.receive(a.connId, message);
    if (result.ok && result.reply) {
      sendText(ws, JSON.stringify(result.reply));
      attach(ws, { ...a, lastAck: Math.max(a.lastAck, result.reply.seq) });
    } else if (!result.ok && result.problem === "not_joined") {
      closeQuietly(ws, 1012, "rejoin");
    }
    this.#changed();
  }

  webSocketClose(ws: WebSocket, code: number): void {
    const a = attachmentOf(ws);
    if (a) this.#guard.forget(a.connId);
    this.#left(ws, code === 1000);
    closeQuietly(ws, code);
  }

  webSocketError(ws: WebSocket): void {
    this.#left(ws, false);
  }

  alarm(): void {
    this.#pacer.alarmed();
    this.#tick();
  }

  /** Builds the in-memory room; on a wake, from the saved presence and the open sockets. */
  #open(ref: RoomRef, waking: boolean): void {
    this.#ref = ref;
    const room = new PresenceRoom({
      siteId: ref.siteId,
      node: { kind: ref.kind, id: ref.nodeId },
      now: () => Date.now(),
    });
    this.#room = room;
    if (!waking) return;
    const saved = this.state.storage.kv.get<SavedRoom>(SAVED_KEY);
    const sockets = this.#people();
    if (!saved && sockets.length === 0) return;
    const conns: RestoredConn[] = [];
    for (const ws of sockets) {
      const a = attachmentOf(ws);
      if (!a) closeQuietly(ws, 1012, "rejoin");
      else conns.push({ connId: a.connId, actorId: a.actorId, ...this.#heardOf(ws) });
    }
    const empty: SavedRoom = { seq: 0, entries: [], runs: [] };
    const unknown = new Set(room.restore(saved ?? empty, conns, lastAckOf(sockets)));
    for (const ws of sockets) {
      const a = attachmentOf(ws);
      if (a && unknown.has(a.connId)) closeQuietly(ws, 1012, "rejoin");
    }
    this.#pacer.soon();
  }

  #signed(request: Request) {
    return readSigned(request, roomName(this.#ref as RoomRef), this.env.BETTER_AUTH_SECRET);
  }

  async #connect(request: Request): Promise<Response> {
    const room = this.#room as PresenceRoom;
    if (!isUpgrade(request)) return problem(426, "websocket_expected");
    const signed = await this.#signed(request);
    if (!signed?.conn) return problem(401, "actor_unsigned");
    if (!this.#guard.takeJoin(signed.jti)) return problem(409, "join_token_used");
    if (this.#people().length >= ROOM_PEOPLE_CAP) return refuseFull(this.#runtime);
    const { actor, access, conn: connId } = signed;
    if (this.state.getWebSockets(`c:${connId}`).length > 0) return problem(409, "connection_taken");
    const [client, server] = this.#runtime.pair();
    this.state.acceptWebSocket(server, [`a:${actor.id}`, `r:${access}`, `c:${connId}`]);
    attach(server, {
      actorId: actor.id,
      connId,
      lastAck: room.seq,
      access,
      ...(signed.until ? { until: signed.until } : {}),
    });
    room.join(connId, actor);
    this.#changed();
    return this.#runtime.upgrade(client);
  }

  /** A frame of a server-sent events connection: the socket the Worker relays for it. */
  async #frames(request: Request): Promise<Response> {
    const signed = await this.#signed(request);
    if (!signed?.conn) return problem(401, "actor_unsigned");
    const ws = this.state.getWebSockets(`c:${signed.conn}`)[0];
    const a = ws ? attachmentOf(ws) : undefined;
    if (!ws || !a || a.actorId !== signed.actor.id) return problem(404, "connection_unknown");
    const text = await request.text();
    if (text.length > MAX_CLIENT_FRAME_BYTES) return problem(413, "frame_too_large");
    if (text === PING_TEXT) {
      this.#room?.heard(a.connId);
      this.#changed();
      return noContent();
    }
    const verdict = this.#guard.admit(ws, a.connId);
    if (verdict.kind === "close") this.#left(ws, false);
    if (verdict.kind === "slow_down")
      return Response.json(
        { error: "slow_down", retryAfterMs: verdict.retryAfterMs },
        { status: 429 },
      );
    if (verdict.kind === "close") return problem(429, "slow_down");
    this.#receive(ws, a, text);
    return noContent();
  }

  #listen(request: Request): Response {
    if (!isUpgrade(request)) return problem(426, "websocket_expected");
    if (this.state.getWebSockets(BUILD).length >= BUILD_LISTENER_CAP)
      return problem(429, "too_many_viewers");
    const [client, server] = this.#runtime.pair();
    this.state.acceptWebSocket(server, [BUILD]);
    return this.#runtime.upgrade(client);
  }

  async #build(request: Request): Promise<Response> {
    const body = await readJson(request, MAX_BUILD_BODY);
    if (!isBuildBody(body)) return problem(400, "build_event_invalid");
    if (this.#seen.includes(body.id)) return noContent();
    this.#seen.push(body.id);
    if (this.#seen.length > SEEN_IDS) this.#seen.shift();
    if (this.state.getWebSockets(BUILD).length === 0) return noContent();
    this.#outbox.push(JSON.stringify(buildFrame(body)));
    this.#pacer.soon();
    return noContent();
  }

  async #touch(request: Request): Promise<Response> {
    const body = await readJson(request, MAX_BODY);
    if (!isTouchBody(body)) return problem(400, "touch_invalid");
    const room = this.#room as PresenceRoom;
    if (!room.touch(body.actor, body.at, body.call, body.run)) return problem(422, "wrong_node");
    this.#changed();
    return noContent();
  }

  async #openRun(request: Request): Promise<Response> {
    const body = (await readJson(request, MAX_BODY)) as { run?: LiveRun } | undefined;
    if (!isRun(body?.run)) return problem(400, "run_invalid");
    this.#room?.openRun(body.run);
    this.#changed();
    return noContent();
  }

  async #closeRun(request: Request): Promise<Response> {
    const body = (await readJson(request, MAX_BODY)) as { runId?: unknown } | undefined;
    if (!isRunId(body?.runId)) return problem(400, "run_invalid");
    this.#room?.closeRun(body.runId);
    this.#changed();
    return noContent();
  }

  #stateOf(): Response {
    const room = this.#room as PresenceRoom;
    return Response.json({ seq: room.seq, presence: room.presence(), runs: room.runs() });
  }

  #left(ws: WebSocket, gone: boolean): void {
    const a = attachmentOf(ws);
    if (!a || !this.#room) return;
    this.#room.leave(a.connId, { gone });
    this.#changed();
  }

  /** Something changed: save it within a second, send it in the next batch. */
  #changed(): void {
    this.#dirty = true;
    this.#pacer.soon();
  }

  /** The batch: heartbeats, frames, closes, the roll-up, the save, and the next wake. */
  #tick(): void {
    const room = this.#room;
    if (!room) return;
    const people = this.#people();
    const byConn = new Map<string, WebSocket>();
    for (const ws of people) {
      const a = attachmentOf(ws);
      if (!a) continue;
      byConn.set(a.connId, ws);
      const { heard } = this.#heardOf(ws);
      if (heard !== undefined) room.heard(a.connId, heard);
    }
    const { frames, close } = room.flush();
    const last = frames.at(-1)?.seq ?? 0;
    sendFrames(
      people,
      frames.map((f) => JSON.stringify(f)),
      last,
    );
    if (frames.length > 0 || close.length > 0) this.#dirty = true;
    for (const connId of close) {
      const ws = byConn.get(connId);
      if (ws) closeQuietly(ws, 1001, "stalled");
    }
    const rejoin = this.#guard.rejoins(people.filter((ws) => !close.includes(connOf(ws))));
    for (const connId of rejoin.closed) room.leave(connId);
    this.#sendBuild();
    this.#push(room);
    this.#save(room);
    const saveAt = this.#dirty ? this.#savedAt + SAVE_GAP_MS : undefined;
    const wake = earliest(room.nextWake(), rejoin.wake);
    this.#pacer.at(earliest(wake, saveAt));
  }

  #sendBuild(): void {
    if (this.#outbox.length === 0) return;
    const texts = this.#outbox.splice(0);
    for (const ws of this.state.getWebSockets(BUILD)) for (const t of texts) sendText(ws, t);
  }

  #push(room: PresenceRoom): void {
    const lobbies = this.env.LOBBIES;
    if (!lobbies) return;
    const rollup = room.takeRollup();
    if (!rollup) return;
    // Fire and forget: a lost push is repaired by the next change or the minute's refresh.
    this.state.waitUntil(pushRollup(lobbies, rollup).catch(() => false));
  }

  #save(room: PresenceRoom): void {
    const now = Date.now();
    if (!this.#dirty || now - this.#savedAt < SAVE_GAP_MS) return;
    this.#dirty = false;
    this.#savedAt = now;
    const saved = room.save();
    const kv = this.state.storage.kv;
    if (saved.entries.length === 0 && saved.runs.length === 0) {
      kv.delete(SAVED_KEY);
      return;
    }
    // Rooms past this size forget presence on a wake rather than risk a failed commit.
    if (JSON.stringify(saved).length <= SAVE_MAX_CHARS) kv.put(SAVED_KEY, saved);
  }

  #people(): WebSocket[] {
    return PEOPLE.flatMap((tag) => this.state.getWebSockets(tag));
  }

  #heardOf(ws: WebSocket): { heard?: number } {
    const at = this.state.getWebSocketAutoResponseTimestamp(ws);
    return at ? { heard: at.getTime() } : {};
  }
}

/** The `build` frame for an event (RFC-0058 §2: build events are frames of the page's room). */
function buildFrame(body: BuildBody) {
  return { schemaVersion: 1, kind: "build", event: body.event } as const;
}

const connOf = (ws: WebSocket): string => attachmentOf(ws)?.connId ?? "";

function earliest(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.min(a, b);
}
