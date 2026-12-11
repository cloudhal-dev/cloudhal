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
 * - **Coordination** (phase B3, §6): the room's `Coordination` holds its claims, queue, work board,
 *   stopped runs and agents' notices. People's claim frames arrive on their sockets (their role
 *   and the site's level signed at the join, kept in the attachment); the MCP server and Studio's
 *   REST routes call `POST /coord`. Claim and work deltas go out with presence; notices go to the
 *   person's sockets (`a:<actorId>`). It is saved in the room's storage (`coordination`) after
 *   every change and restored when the room is built again, so eviction loses no claim; it is
 *   deleted when nothing is left. Expiry runs on the alarm.
 * - **Writes** (phase B4a, §6a.3): at `coordination` the MCP server sends agents' node writes as
 *   `POST /write`. The room applies them one at a time (`writeInRoom`, the same checks as on Node),
 *   writes its op log to its storage every 250 ms (`room-oplog.ts`) and answers once the batch is
 *   durable, then commits to D1 by checkpoint (`RoomWrites`, opened with the admin Worker's store,
 *   `room-store.ts`). A room evicted with ops waiting applies its log again when it wakes; an
 *   alarm 30 s out stands behind the checkpoint timer.
 * - **Live fields** (C4a, §4): a person's `fieldSet` on an edit socket at `coordination` goes
 *   into the same log (`fieldSetInRoom`, in people's lane), never waiting for storage beyond the
 *   node's first load; the sender alone hears `field_moved`, `rejected` or `slow_down`. A batch
 *   that carries field changes writes the log first (`flushFields`), so the output gate holds
 *   their `fieldDelta` until the ops are durable: an eviction loses no set anyone saw. `saved`
 *   notices follow a checkpoint; a joining tab gets the unsaved values after its `welcome`.
 * - **Page patches** (C4b, §4): in a page room, a person's `patch` goes to the page's sequencer
 *   the same way (`patchInRoom`, people's lane), and everyone gets its `pagePatched` in a batch
 *   behind the log's write. An editor's join loads the page first, so the `welcome` carries the
 *   draft's version; a joining tab gets the unsaved draft after it. A person's REST save of the
 *   page arrives as `POST /save` and is sequenced as their patch while the room is live.
 * - **Own-only edits** (#619, §4): a join whose edit access rests on the article being the person's
 *   carries its grant (signed, kept in the attachment); their field sets, steps and claim frames
 *   are checked against the article the room holds as they apply (`room-own.ts`), and a refusal
 *   makes the socket rejoin (`notice rejoin`, 1012).
 * - **Live bodies** (D3, §4): in an entry's room at `bodies`, a person's `steps` go to the room's
 *   body authority (`room-body.ts`, `stepsInRoom`); the sender gets `accepted`, everyone else
 *   `bodySteps`, behind the log's write like field changes. An editor's join loads the body, so
 *   the `welcome` carries it; the last editor leaving checkpoints it. After an hour of refused
 *   checkpoints the next is a recovery revision (D3b, the writes' `now`, kept in the op log).
 * - **Outside writes** (C5, §5): the admin Worker's store asks `POST /yield` before a page or entry
 *   write that did not come here and tells `POST /external` after it (`room-external.ts`); the
 *   room folds it in and everyone, listeners included, hears `changed` first in the next batch.
 * - **Listening agents** (B5, §6a.1): the Worker holds an agent's MCP `subscriptions/listen`
 *   stream and opens `GET /listen` here, a hibernatable socket per target; it gets its scopes'
 *   frames and a 1 s digest, never people's carets (`room-listeners.ts`, at most 500).
 * - Every endpoint is idempotent: a touch or a run is an upsert, a build event carries an id,
 *   a roll-up replaces the last, a `/coord` or `/write` request carries a `requestId`. Every request names
 *   the room (`Cloudhal-Room`).
 */
import type {
  LiveActor,
  LiveFieldSetFrame,
  LiveHelloFrame,
  LivePatchFrame,
  LiveStepsFrame,
  LiveWelcomeFrame,
} from "@cloudhal/core-contracts";
import {
  applyInRoom,
  BUILD_LISTENER_CAP,
  CHECKPOINT_MAX_MS,
  Coordination,
  changedBlocksOf,
  type LiveRun,
  MAX_CLIENT_FRAME_BYTES,
  PING_TEXT,
  PresenceRoom,
  parseCoordRequest,
  parseRoomWrite,
  type RestoredConn,
  ROOM_PEOPLE_CAP,
  type SavedCoordination,
  type SavedRoom,
} from "@cloudhal/core-ts/live";
import {
  bodyFrames,
  fieldSetInRoom,
  listenedNode,
  parsePageSave,
  patchInRoom,
  type RoomSide,
  RoomWrites,
  readyBody,
  roomFrames,
  takesFieldSets,
  takesSteps,
  writeInRoom,
} from "@cloudhal/mcp-server/live-room";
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
  sendBatch,
  sendText,
  workerdRuntime,
} from "./live-sockets.ts";
import { lastEditor, sendBodyFrames, senderOf, sendWelcome, stepsOnSocket } from "./room-body.ts";
import { bodyRead, externalRequest, type OutsideHandler, yieldRequest } from "./room-external.ts";
import { isListenSocket, RoomListenerSockets } from "./room-listeners.ts";
import { hasOpLog, kvOpLog } from "./room-oplog.ts";
import { claimOnSocket, replyOnSocket } from "./room-own.ts";
import { roomStoreOf } from "./room-store.ts";

export interface WorkspaceRoomEnv {
  /** The site lobbies the room pushes its roll-up to. */
  LOBBIES?: DurableObjectNamespace;
  /** The session secret the signed actor's key derives from; without it no one joins. */
  BETTER_AUTH_SECRET?: string;
}

const NAME_KEY = "room";
const SAVED_KEY = "presence";
const COORD_KEY = "coordination";
/** The room saves its presence at most this often. */
const SAVE_GAP_MS = 1_000;
/** A saved presence larger than this is not written (far above 600 entries; workerd#8275). */
const SAVE_MAX_CHARS = 1_000_000;
/** Build event ids remembered, so a retried post is sent once. */
const SEEN_IDS = 64;
const MAX_BODY = 512 * 1024;
const MAX_BUILD_BODY = 8 * 1024 * 1024;
/** A write's arguments: a 500-op `patch_draft` with its values fits. */
const MAX_WRITE_BODY = 1024 * 1024;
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
  #coord: Coordination | undefined;
  #writes: RoomWrites | undefined;
  readonly #pacer: Pacer;
  readonly #outbox: string[] = [];
  readonly #seen: string[] = [];
  readonly #guard = new ConnGuard();
  /** B5: agents' `subscriptions/listen` sockets (`room-listeners.ts`). */
  readonly #listeners: RoomListenerSockets;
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
    [`POST ${ROOM_PATHS.coord}`]: (r) => this.#coordinate(r),
    [`POST ${ROOM_PATHS.write}`]: (r) => this.#write(r),
    [`POST ${ROOM_PATHS.save}`]: (r) => this.#savePage(r),
    [`GET ${ROOM_PATHS.listen}`]: (r) => this.#agentListen(r),
    [`POST ${ROOM_PATHS.external}`]: (r) => this.#outside(r, externalRequest),
    [`POST ${ROOM_PATHS.yield}`]: (r) => this.#outside(r, yieldRequest),
    [`GET ${ROOM_PATHS.body}`]: (r) => this.#outside(r, bodyRead),
  };

  constructor(state: DurableObjectState, env: WorkspaceRoomEnv, runtime = workerdRuntime) {
    this.state = state;
    this.env = env;
    this.#runtime = runtime;
    this.#listeners = new RoomListenerSockets(state, runtime);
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
    if (!this.#room || !a || typeof message !== "string" || isListenSocket(ws)) return;
    const verdict = this.#guard.admit(ws, a.connId);
    if (verdict.kind === "close") this.#left(ws, false);
    if (verdict.kind !== "ok") return;
    this.#receive(ws, a, message);
  }

  /**
   * One client frame on `ws`, after the rate check. `hello` and `presence` are a viewer's too;
   * the claim frames go to the coordination, which refuses viewers and a site below
   * `coordination`.
   */
  #receive(ws: WebSocket, a: Attachment, message: string): void {
    const room = this.#room as PresenceRoom;
    const coord = this.#coord as Coordination;
    const result = room.receive(a.connId, message);
    const actor = room.actorOf(a.connId);
    if (result.ok && result.reply) {
      const reply = { ...result.reply, ...coord.welcome() };
      this.state.waitUntil(this.#welcome(ws, a, reply, result.hello));
    } else if (result.ok && result.steps && actor) {
      this.state.waitUntil(this.#steps(ws, a, actor, result.steps));
    } else if (result.ok && result.field && actor) {
      this.state.waitUntil(this.#fieldSet(ws, a, actor, result.field));
    } else if (result.ok && result.patch && actor) {
      this.state.waitUntil(this.#patch(ws, a, actor, result.patch));
    } else if (result.ok && result.claim && actor) {
      const writes = () => this.#writes ?? this.#openWrites();
      const left = () => this.#left(ws, false);
      const checked = claimOnSocket({
        ws,
        a,
        actor,
        frame: result.claim,
        room,
        coord,
        writes,
        left,
      });
      // #619: an own grant's claim waits for the article's check.
      const after = () => {
        this.#saveCoord();
        this.#changed();
      };
      if (checked) this.state.waitUntil(checked.then(after));
      this.#saveCoord();
    } else if (result.ok && actor) {
      coord.touch(actor);
    } else if (!result.ok && result.problem === "not_joined") {
      closeQuietly(ws, 1012, "rejoin");
    }
    this.#changed();
  }

  /** C4a: a person's field set; only from an edit socket at `coordination`, with a store. */
  async #fieldSet(ws: WebSocket, a: Attachment, actor: LiveActor, frame: LiveFieldSetFrame) {
    const sender = senderOf(a, actor);
    if (!takesFieldSets(sender)) return;
    const writes = this.#writes ?? this.#openWrites();
    if (!writes) return;
    const reply = await fieldSetInRoom(this.#side(writes), sender, frame);
    replyOnSocket(ws, reply, () => this.#left(ws, false));
    this.#saveCoord();
    this.#changed();
  }

  /**
   * The `welcome`, then what it has no place for (`room-body.ts`): a body room's catch-up
   * `bodySteps` (D3), the unsaved field values and draft (C4a, C4b).
   */
  async #welcome(ws: WebSocket, a: Attachment, reply: LiveWelcomeFrame, hello?: LiveHelloFrame) {
    const actor = this.#room?.actorOf(a.connId);
    const side = this.#writes ? this.#side(this.#writes) : undefined;
    if (!actor) return;
    await sendWelcome({ ws, a, sender: senderOf(a, actor), reply, hello, side });
    this.#changed();
  }

  /** D3: a person's body steps; only from an edit socket at `bodies` in an entry's room. */
  async #steps(ws: WebSocket, a: Attachment, actor: LiveActor, frame: LiveStepsFrame) {
    const sender = senderOf(a, actor);
    if (this.#ref?.kind !== "entry" || !takesSteps(sender)) return;
    const writes = this.#writes ?? this.#openWrites();
    if (!writes) return;
    const left = () => this.#left(ws, false);
    await stepsOnSocket({ ws, side: this.#side(writes), sender, frame, left });
    this.#saveCoord();
    this.#changed();
  }

  #side(writes: RoomWrites): RoomSide {
    const ref = this.#ref as RoomRef;
    const at = { siteId: ref.siteId, node: { kind: ref.kind, id: ref.nodeId } };
    return { room: this.#room as PresenceRoom, coord: this.#coord as Coordination, writes, at };
  }

  /** C4b: a person's page patch; only from an edit socket at `coordination`, with a store. */
  async #patch(ws: WebSocket, a: Attachment, actor: LiveActor, frame: LivePatchFrame) {
    const sender = senderOf(a, actor);
    if (this.#ref?.kind !== "page" || !takesFieldSets(sender)) return;
    const writes = this.#writes ?? this.#openWrites();
    if (!writes) return;
    const reply = await patchInRoom(this.#side(writes), sender, frame);
    replyOnSocket(ws, reply, () => this.#left(ws, false));
    this.#saveCoord();
    this.#changed();
  }

  /** C4b: a person's whole-page save; `store` unless someone is here or writes wait. */
  async #savePage(request: Request): Promise<Response> {
    const body = await readJson(request, MAX_WRITE_BODY);
    if (body === undefined) return problem(413, "save_too_large");
    const parsed = parsePageSave(body);
    if (!parsed) return problem(400, "save_invalid");
    const ref = this.#ref as RoomRef;
    const quiet = this.#people().length === 0 && (this.#writes?.idle ?? true);
    const writes = ref.kind === "page" && !quiet ? (this.#writes ?? this.#openWrites()) : undefined;
    if (!writes) return Response.json({ status: "store" });
    const answer = await writes.pages.save(parsed);
    this.#changed();
    return Response.json(answer);
  }

  /** C5: a write outside the room, before (`/yield`) or after (`/external`) it. */
  async #outside(request: Request, handle: OutsideHandler): Promise<Response> {
    const ref = this.#ref as RoomRef;
    const response = await handle(request, {
      at: { siteId: ref.siteId, node: { kind: ref.kind, id: ref.nodeId } },
      present: this.#people().length > 0 || this.#listeners.size > 0,
      writes: this.#writes,
      open: () => this.#writes ?? this.#openWrites(),
    });
    this.#changed();
    return response;
  }

  webSocketClose(ws: WebSocket, code: number): void {
    if (isListenSocket(ws)) {
      this.#listeners.left(ws);
      closeQuietly(ws, code);
      return;
    }
    const a = attachmentOf(ws);
    if (a) this.#guard.forget(a.connId);
    this.#left(ws, code === 1000);
    closeQuietly(ws, code);
  }

  webSocketError(ws: WebSocket): void {
    if (isListenSocket(ws)) this.#listeners.left(ws);
    else this.#left(ws, false);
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
      // C4b: a page room's `welcome` carries its draft's version; D6: carets by the body's blocks.
      version: () => this.#writes?.pages.version,
      places: () => this.#writes?.body.places(),
    });
    this.#room = room;
    const coord = new Coordination({
      siteId: ref.siteId,
      node: { kind: ref.kind, id: ref.nodeId },
      now: () => Date.now(),
      nextSeq: () => room.nextSeq(),
    });
    this.#coord = coord;
    if (!waking) return;
    // Ops acknowledged before an eviction: the log is applied again and checkpointed.
    if (hasOpLog(this.state.storage)) this.#openWrites();
    const kept = this.state.storage.kv.get<SavedCoordination>(COORD_KEY);
    if (kept) {
      coord.restore(kept);
      coord.takeChanged();
      this.#pacer.soon();
    }
    const saved = this.state.storage.kv.get<SavedRoom>(SAVED_KEY);
    const sockets = this.#people();
    if (!saved && sockets.length === 0) {
      this.#listeners.restore(room, coord);
      return;
    }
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
    this.#listeners.restore(room, coord);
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
    // C4b: an editor's page room loads its draft first, so the `welcome` carries its version.
    const joined = { access, coordination: !!signed.coordination, bodies: !!signed.bodies };
    if (this.#ref?.kind === "page" && takesFieldSets(joined))
      await (this.#writes ?? this.#openWrites())?.ready();
    // D3: an editor's entry room loads its body first, so the `welcome` carries it.
    const writes = this.#ref?.kind === "entry" && takesSteps(joined);
    if (writes) await readyBody(this.#writes ?? (this.#openWrites() as RoomWrites), joined);
    const [client, server] = this.#runtime.pair();
    this.state.acceptWebSocket(server, [`a:${actor.id}`, `r:${access}`, `c:${connId}`]);
    attach(server, {
      actorId: actor.id,
      connId,
      lastAck: room.seq,
      access,
      ...(signed.until ? { until: signed.until } : {}),
      ...(signed.role ? { role: signed.role } : {}),
      ...(signed.coordination ? { coordination: true } : {}),
      ...(signed.formsWrite ? { formsWrite: true } : {}),
      ...(signed.bodies ? { bodies: true } : {}),
      ...(signed.own ? { own: signed.own } : {}),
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

  /** B5: an agent's listen stream (the Worker holds it; `room-listeners.ts`). */
  async #agentListen(request: Request): Promise<Response> {
    if (!isUpgrade(request)) return problem(426, "websocket_expected");
    const response = this.#listeners.accept({
      request,
      signed: await this.#signed(request),
      ref: this.#ref as RoomRef,
      room: this.#room as PresenceRoom,
      coord: this.#coord as Coordination,
    });
    this.#pacer.soon();
    return response;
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
    const coord = this.#coord as Coordination;
    // A stopped run's calls no longer show (§6: Stop refuses the run from now on).
    if (coord.isStopped(body.actor.runId)) return problem(409, "run_stopped");
    if (!room.touch(body.actor, body.at, body.call, body.run)) return problem(422, "wrong_node");
    coord.touch(body.actor);
    this.#changed();
    // B4b (§6): a call whose reply carries notices takes the agent's waiting ones along.
    const notices = body.notices === true ? coord.noticesFor(body.actor) : [];
    if (notices.length === 0) return noContent();
    this.#saveCoord();
    return Response.json({ notices });
  }

  /** Phase B's room API: one request, answered with the room's answer (refusals included). */
  async #coordinate(request: Request): Promise<Response> {
    const parsed = parseCoordRequest(await readJson(request, MAX_BODY));
    if (!parsed) return problem(400, "coord_invalid");
    const ref = this.#ref as RoomRef;
    const node = { siteId: ref.siteId, node: { kind: ref.kind, id: ref.nodeId } };
    const answer = applyInRoom(
      this.#room as PresenceRoom,
      this.#coord as Coordination,
      node,
      parsed,
    );
    this.#saveCoord();
    this.#changed();
    return Response.json(answer);
  }

  /** Phase B4a: one agent write to sequence, answered once its op is durable here. */
  async #write(request: Request): Promise<Response> {
    const body = await readJson(request, MAX_WRITE_BODY);
    if (body === undefined) return problem(413, "write_too_large");
    const parsed = parseRoomWrite(body);
    if (!parsed) return problem(400, "write_invalid");
    const writes = this.#writes ?? this.#openWrites();
    if (!writes) return problem(503, "room_store_missing");
    const side = this.#side(writes);
    const answer = await writeInRoom(side, parsed);
    this.#listeners.changed(changedBlocksOf(answer), side.at);
    this.#saveCoord();
    this.#changed();
    return Response.json(answer);
  }

  /** The room's writes, with the store the admin Worker registered; nothing without one. */
  #openWrites(): RoomWrites | undefined {
    const store = roomStoreOf(this.env);
    const ref = this.#ref;
    if (!store || !ref) return undefined;
    this.#writes = new RoomWrites({
      siteId: ref.siteId,
      node: { kind: ref.kind, id: ref.nodeId },
      store,
      storage: kvOpLog(this.state.storage),
      durability: "log",
      now: () => this.clock(),
      wake: (at) => this.#pacer.at(at - this.clock() + Date.now()),
      log: (line) => console.log(line),
      // `save_refused` (B4b) to the op's actor: a person's sockets, an agent's mailbox.
      notify: (actorId, notice) => {
        this.#coord?.tell(actorId, notice);
        this.#saveCoord();
        this.#changed();
      },
      fieldsReady: () => this.#changed(),
    });
    return this.#writes;
  }

  /** The clock of the room's writes (D3b: a test Worker's subclass moves it on by an hour). */
  protected clock(): number {
    return Date.now();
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
    // D3: the last editor left: the body is checkpointed now, then closed.
    const body = this.#writes?.body;
    if (body?.live && lastEditor(this.#people(), ws)) this.state.waitUntil(body.leave());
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
    const { frames, views, close } = room.flush();
    const coord = this.#coord as Coordination;
    const coordination = coord.flush();
    const out = [...frames, ...coordination.frames];
    // C4a: ops behind field changes are written first; the output gate holds the batch until then.
    this.#writes?.flushFields();
    const writes = this.#writes;
    const next = () => room.nextSeq();
    // C5's `changed`, C4's fields and patches, #627's filed page proposals (people only).
    const fields = writes ? roomFrames(writes, next) : [];
    // D6: each person's own presence frames, then what everyone gets.
    sendBatch(people, views, [...coordination.frames, ...fields]);
    // D3: the sender's `accepted`, everyone else's `bodySteps`, the body's notices.
    if (writes) sendBodyFrames(people, bodyFrames(writes, next));
    for (const { actorId, frame } of coordination.notices)
      for (const ws of this.state.getWebSockets(`a:${actorId}`))
        sendText(ws, JSON.stringify(frame));
    // C5: listeners also hear where the document changed (`changed`, field and patch summaries).
    const ref = this.#ref as RoomRef;
    const at = { siteId: ref.siteId, node: { kind: ref.kind, id: ref.nodeId } };
    const node = listenedNode(writes, at);
    this.#listeners.flush({ room, coord, frames: [...out, ...fields], node });
    this.#saveCoord();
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
    this.#tickWrites();
    const saveAt = this.#dirty ? this.#savedAt + SAVE_GAP_MS : undefined;
    const wake = earliest(
      earliest(earliest(room.nextWake(), rejoin.wake), coord.nextWake()),
      this.#listeners.nextWake(),
    );
    this.#pacer.at(earliest(wake, saveAt));
  }

  /** The op log's flush and checkpoint; a durable alarm stands behind them while ops wait. */
  #tickWrites(): void {
    const writes = this.#writes;
    if (!writes) return;
    this.state.waitUntil(writes.tick());
    if (writes.pending > 0) this.#pacer.at(Date.now() + CHECKPOINT_MAX_MS);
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

  /**
   * Saves the coordination when it changed: at once, since a granted claim must survive an
   * eviction (claims are rare next to presence frames). Deleted when nothing is left.
   */
  #saveCoord(): void {
    const coord = this.#coord;
    if (!coord?.takeChanged()) return;
    const kv = this.state.storage.kv;
    if (coord.empty) {
      kv.delete(COORD_KEY);
      return;
    }
    const saved = coord.save();
    // Past this a wake forgets the claims (they would expire within 15 minutes anyway).
    if (JSON.stringify(saved).length <= SAVE_MAX_CHARS) kv.put(COORD_KEY, saved);
    else kv.delete(COORD_KEY);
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
