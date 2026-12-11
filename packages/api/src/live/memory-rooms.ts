/**
 * RFC-0058 §2's rooms and lobbies in the process (phase A5): what `cloudhal studio` runs instead
 * of the Durable Objects. Each wraps the same core as the objects (`PresenceRoom`,
 * `LobbyRollup`), speaks the same frames, and applies the same per-connection rules (a join token
 * taken once, the 15-minute rejoin, 30 frames a second, the caps). Timers are `setTimeout`s tied
 * to the core's `nextWake`, stopped when a room empties or `close()` is called.
 *
 * `MemoryLiveRooms` serves both sides of a Node server: the `/live` routes (`stream`, `frame`,
 * `lobby` of `LiveHub`; `@cloudhal/api/node`'s `nodeLive()` adds the WebSocket upgrade) and the
 * MCP server's `LiveRooms` (`mcp`: agents' touches and runs, `get_activity`, and phase B's room
 * API: claims, work items, Stop and Take over), so a local agent's calls show in a local Studio as
 * they do on Cloudflare.
 *
 * Phase B3: each room keeps a `Coordination` (claims and the work board) beside its presence. On
 * Node the room's storage is the process's memory: the process that runs the rooms is the one that
 * holds them, so a restart forgets claims and plans as a Durable Object's lost storage would (§9:
 * claims lost with a room's storage simply expire). A room with claims or work items stays until
 * they are gone.
 *
 * Phase B4a: with the store's options (`MemoryLiveRoomsOptions.store`), agents' node writes at
 * `coordination` are sequenced here (`mcp.write`, `memory-writes.ts`: one CAS per 250 ms batch).
 * A room with writes waiting, or a session segment open, stays until they are done.
 *
 * Phase B5: agents may listen to a room over MCP (`mcp.listen`, `memory-listeners.ts`): scoped
 * frames and a 1 s digest, at most 500 per room; a room with listeners stays.
 *
 * Phase C4a: with the store's options, people's `fieldSet` frames from edit connections at
 * `coordination` join the same log (`MemoryRoomWrites.fieldSet`); the sender alone hears
 * `field_moved`, `rejected` or `slow_down`, and everyone gets the `fieldDelta` and `saved` frames in
 * the batch once the change is in the store. A joining tab gets the unsaved values after `welcome`.
 * Without the store's options, field sets are ignored (Studio saves over REST).
 *
 * Phase C4b: in a page room, people's `patch` frames go to the page's sequencer the same way
 * (`MemoryRoomWrites.patch`); everyone gets `pagePatched` in the batch once the commit is in the
 * store, the sender alone `rejected`, `slow_down` or a resent batch's answer. The `welcome` carries
 * the draft's version (the room loads the page when an edit connection joins), and a joining tab
 * gets the unsaved draft after it. A person's REST save of the page while the room is live
 * (`mcp.savePage`) is sequenced as their patch; a room with nobody in it and nothing waiting
 * answers `store`.
 *
 * Phase D3: in an entry's room on a site at `bodies`, an editor's join loads the body, the
 * `welcome` carries it, and people's `steps` go to the room's body authority
 * (`MemoryRoomWrites.steps`); the sender gets `accepted`, everyone else `bodySteps`, in the next
 * batch. The last editor leaving checkpoints the body.
 */
import type {
  LiveFieldSetFrame,
  LiveFrame,
  LiveHelloFrame,
  LivePatchFrame,
  LiveStepsFrame,
  LiveWelcomeFrame,
} from "@cloudhal/core-contracts";
import type { SiteGraphStoreOptions } from "@cloudhal/core-ts";
import {
  applyInRoom,
  type CoordAnswer,
  Coordination,
  type CoordRequest,
  changedBlocksOf,
  FLUSH_MS,
  FrameRate,
  JOIN_TOKEN_TTL_MS,
  type LiveClaimClientFrame,
  LOBBY_CONNECTION_CAP,
  LobbyRollup,
  type NodeRollup,
  PING_TEXT,
  PresenceRoom,
  parseClientFrame,
  ReplayCache,
  ROOM_PEOPLE_CAP,
  type RoomWriteAnswer,
  type RoomWriteRequest,
  receiveInRoom,
  stopInRoom,
} from "@cloudhal/core-ts/live";
import {
  bodyFrameReaches,
  type ExternalAnswer,
  type ExternalChange,
  type LiveBodyRead,
  ownClaimRefusal,
  type PageSaveAnswer,
  type PageSaveRequest,
  takesFieldSets,
  takesSteps,
  type YieldAnswer,
  type YieldRequest,
} from "@cloudhal/mcp-server/live-room";
import type {
  LiveNode,
  LiveRooms,
  LiveTouch,
  LobbyView,
  RoomListen,
  RoomListenRequest,
  RoomView,
  TouchAnswer,
} from "@cloudhal/mcp-server/tools";
import type { LiveJoin, LiveRoomRef, LiveSender, LiveStream, LiveTarget } from "./hub.ts";
import {
  admitFrame,
  applyRejoins,
  earliest,
  type LivePeer,
  type MemoryConn,
  noticeText,
  replyTo,
  streamPeer,
  Wakeup,
} from "./memory-conns.ts";
import { MemoryListeners } from "./memory-listeners.ts";
import { MemoryRoomWrites, stepsSender } from "./memory-writes.ts";

/** What a fallback frame got: the HTTP answer the route gives. */
export type FrameAnswer =
  | { status: 204 }
  | { status: 404; error: "connection_unknown" }
  | { status: 429; error: "slow_down"; retryAfterMs?: number };

/** Whether a join may open: `used` for a token taken before, `full` past the cap. */
export type Admission = "ok" | "used" | "full";

const keyOf = (ref: LiveRoomRef) => `${ref.siteId}:${ref.kind}:${ref.nodeId}`;
const refOf = (siteId: string, node: LiveNode): LiveRoomRef => ({
  siteId,
  kind: node.kind,
  nodeId: node.id,
});

function newConn(join: LiveJoin, peer: LivePeer): MemoryConn {
  return {
    peer,
    actor: join.actor,
    actorId: join.actor.id,
    access: join.access,
    role: join.role,
    coordination: join.coordination === true,
    formsWrite: join.formsWrite === true,
    bodies: join.bodies === true,
    own: join.own,
    until: join.until,
    noticed: false,
    rate: new FrameRate(),
  };
}

/** Which conns a frame may come from: the connection must be the sender's (fallback frames). */
function connFor(
  conns: Map<string, MemoryConn>,
  connId: string,
  actorId?: string,
): MemoryConn | undefined {
  const conn = conns.get(connId);
  return conn && (actorId === undefined || conn.actorId === actorId) ? conn : undefined;
}

class MemoryRoom {
  readonly ref: LiveRoomRef;
  readonly core: PresenceRoom;
  readonly coord: Coordination;
  readonly conns = new Map<string, MemoryConn>();
  /** B5: agents listening over MCP (`subscriptions/listen`), scoped. */
  readonly listeners: MemoryListeners;
  readonly #host: MemoryLiveRooms;
  readonly #now: () => number;
  readonly #wakeup: Wakeup;
  #writes: MemoryRoomWrites | undefined;

  constructor(ref: LiveRoomRef, host: MemoryLiveRooms, now: () => number) {
    this.ref = ref;
    this.#host = host;
    this.#now = now;
    this.core = new PresenceRoom({
      siteId: ref.siteId,
      node: { kind: ref.kind, id: ref.nodeId },
      now,
      // C4b: a page room's `welcome` carries its draft's version.
      version: () => this.#writes?.writes.pages.version,
      // D6: a live body's blocks decide which carets each person gets in full.
      places: () => this.#writes?.writes.body.places(),
    });
    this.coord = new Coordination({
      siteId: ref.siteId,
      node: { kind: ref.kind, id: ref.nodeId },
      now,
      nextSeq: () => this.core.nextSeq(),
    });
    this.#wakeup = new Wakeup(() => this.#tick(), now);
    this.listeners = new MemoryListeners(() => this.changed());
  }

  /** An agent's listen stream (B5); `full` past `ROOM_LISTENER_CAP`. */
  listen(request: RoomListenRequest): RoomListen {
    const opened = this.listeners.open(this.core, this.coord, request);
    this.changed();
    return opened;
  }

  attach(join: LiveJoin, peer: LivePeer): void {
    this.conns.set(join.conn, newConn(join, peer));
    this.core.join(join.conn, join.actor);
    // C4b: an editor's page room loads its draft now, so the `welcome` carries its version.
    const store = this.#host.store;
    if (
      store &&
      this.ref.kind === "page" &&
      takesFieldSets(this.conns.get(join.conn) as MemoryConn)
    )
      void this.#openWrites(store).writes.ready();
    // D3: an editor's entry room loads its body now, so the `welcome` carries it.
    const conn = this.conns.get(join.conn) as MemoryConn;
    if (store && this.ref.kind === "entry" && takesSteps(conn))
      void this.#openWrites(store).readyBody(stepsSender(conn, join.conn));
    this.changed();
  }

  /** A person's whole-page save (C4b): `store` unless someone is here or writes wait. */
  async savePage(request: PageSaveRequest, store: SiteGraphStoreOptions): Promise<PageSaveAnswer> {
    if (this.ref.kind !== "page" || (this.conns.size === 0 && (this.#writes?.idle ?? true)))
      return { status: "store" };
    try {
      return await this.#openWrites(store).save(request);
    } finally {
      this.changed();
    }
  }

  /** C5: a write outside the room committed; folded in, or told to whoever is here. */
  async external(change: ExternalChange, store: SiteGraphStoreOptions): Promise<ExternalAnswer> {
    const present = this.conns.size > 0 || this.listeners.size > 0;
    try {
      return await this.#openWrites(store).external(change, present);
    } finally {
      this.changed();
    }
  }

  /** D4: the entry's body as an agent reads it while it is live here. */
  readBody(): Promise<LiveBodyRead | undefined> {
    return this.#writes?.writes.body.read() ?? Promise.resolve(undefined);
  }

  /** C5: a write outside the room is about to commit; `live` when the room holds or shows it. */
  async yieldTo(request: YieldRequest): Promise<YieldAnswer> {
    const present = this.conns.size > 0 || this.listeners.size > 0;
    const answer = (await this.#writes?.yieldTo(request)) ?? { live: false, checkpointed: false };
    if (answer.checkpointed) this.changed();
    return { ...answer, live: answer.live || present };
  }

  /** One client frame (socket text or a fallback POST); `actorId` when it must be theirs. */
  receive(connId: string, text: string, actorId?: string): FrameAnswer {
    const conn = connFor(this.conns, connId, actorId);
    if (!conn) return { status: 404, error: "connection_unknown" };
    if (text === PING_TEXT) {
      this.core.heard(connId);
      this.changed();
      return { status: 204 };
    }
    const verdict = admitFrame(conn, this.#now());
    if (verdict.kind === "close") this.leave(connId, false);
    if (verdict.kind === "slow_down")
      return { status: 429, error: "slow_down", retryAfterMs: verdict.retryAfterMs };
    if (verdict.kind === "close") return { status: 429, error: "slow_down" };
    // `hello` and `presence` are a viewer's too; claim frames need edit (the coordination says).
    const result = this.core.receive(connId, text);
    if (result.ok && result.reply) this.#hello(conn, connId, result.reply, result.hello);
    else if (result.ok && result.steps) this.#steps(conn, connId, result.steps);
    else if (result.ok && result.field) this.#fieldSet(conn, connId, result.field);
    else if (result.ok && result.patch) this.#patch(conn, connId, result.patch);
    else if (result.ok && result.claim) this.#claim(conn, connId, result.claim);
    else if (result.ok) this.coord.touch(conn.actor);
    else if (!result.ok && result.problem === "not_joined") {
      this.conns.delete(connId);
      conn.peer.close(1012, "rejoin");
    }
    this.changed();
    return { status: 204 };
  }

  heard(connId: string): void {
    this.core.heard(connId);
    this.changed();
  }

  leave(connId: string, gone: boolean): void {
    const conn = this.conns.get(connId);
    this.conns.delete(connId);
    this.core.leave(connId, { gone });
    // D3: the last editor of a live body left: it is checkpointed now, then closed.
    const body = this.#writes?.writes.body;
    if (conn && body?.live && takesSteps(conn) && ![...this.conns.values()].some(takesSteps))
      void body.leave().then(() => this.changed());
    this.changed();
  }

  view(): RoomView {
    return { seq: this.core.seq, presence: this.core.presence(), runs: this.core.runs() };
  }

  /** One room API request (phase B); an agent's call touches presence in the same request. */
  apply(request: CoordRequest): CoordAnswer {
    const node = { siteId: this.ref.siteId, node: { kind: this.ref.kind, id: this.ref.nodeId } };
    const answer = applyInRoom(this.core, this.coord, node, request);
    this.changed();
    return answer;
  }

  /** The room's writes (B4a), opened with the store's options. */
  #openWrites(store: SiteGraphStoreOptions): MemoryRoomWrites {
    this.#writes ??= new MemoryRoomWrites({
      ref: this.ref,
      store,
      now: this.#now,
      ticked: () => this.changed(),
      log: this.#host.log,
      notify: (actorId, notice) => {
        this.coord.tell(actorId, notice);
        this.changed();
      },
      fieldsReady: () => this.changed(),
    });
    return this.#writes;
  }

  /** The sender's reply; an own refusal (#619) makes the connection rejoin. */
  #reply(conn: MemoryConn, connId: string, reply: { kind: string } | undefined): void {
    replyTo(conn, reply, () => this.leave(connId, false));
  }

  /**
   * A claim frame (phase B). With an own grant (#619) it waits for the article's check first;
   * without the store's options there is nothing to check it against, so it is refused.
   */
  #claim(conn: MemoryConn, connId: string, frame: LiveClaimClientFrame): void {
    const sender = { actor: conn.actor, access: conn.access, coordination: conn.coordination };
    const take = () =>
      this.#reply(
        conn,
        connId,
        receiveInRoom(
          this.core,
          this.coord,
          conn.role ? { ...sender, role: conn.role } : sender,
          frame,
        ),
      );
    if (!conn.own || !takesFieldSets(conn)) {
      take();
      return;
    }
    const store = this.#host.store;
    void ownClaimRefusal(store && this.#openWrites(store).writes, conn, () => this.core.nextSeq())
      .then((refused) => (refused ? this.#reply(conn, connId, refused) : take()))
      .finally(() => this.changed());
  }

  /** A person's `fieldSet` (C4a): only from an edit connection at `coordination`, with a store. */
  #fieldSet(conn: MemoryConn, connId: string, frame: LiveFieldSetFrame): void {
    const store = this.#host.store;
    const sender = stepsSender(conn, connId);
    if (!store || !takesFieldSets(sender)) return;
    this.#openWrites(store)
      .fieldSet(this.core, this.coord, sender, frame)
      .then(
        (reply) => this.#reply(conn, connId, reply),
        (e) => this.#host.log?.(`live room ${this.ref.kind} ${this.ref.nodeId}: ${String(e)}`),
      )
      .finally(() => this.changed());
  }

  /** A person's body `steps` (D3): only from an edit connection at `bodies`, with a store. */
  #steps(conn: MemoryConn, connId: string, frame: LiveStepsFrame): void {
    const store = this.#host.store;
    const sender = stepsSender(conn, connId);
    if (!store || this.ref.kind !== "entry" || !takesSteps(sender)) return;
    this.#openWrites(store)
      .steps(this.core, this.coord, sender, frame)
      .then(
        (reply) => this.#reply(conn, connId, reply),
        (e) => this.#host.log?.(`live room ${this.ref.kind} ${this.ref.nodeId}: ${String(e)}`),
      )
      .finally(() => this.changed());
  }

  /** A person's page `patch` (C4b): only from an edit connection at `coordination`, with a store. */
  #patch(conn: MemoryConn, connId: string, frame: LivePatchFrame): void {
    const store = this.#host.store;
    const sender = stepsSender(conn, connId);
    if (!store || this.ref.kind !== "page" || !takesFieldSets(sender)) return;
    this.#openWrites(store)
      .patch(this.core, this.coord, sender, frame)
      .then(
        (reply) => this.#reply(conn, connId, reply),
        (e) => this.#host.log?.(`live room ${this.ref.kind} ${this.ref.nodeId}: ${String(e)}`),
      )
      .finally(() => this.changed());
  }

  /**
   * The `welcome`, then what it has no place for: a body room's catch-up `bodySteps` (D3), the
   * room's unsaved field values (C4a) and draft (C4b).
   */
  #hello(conn: MemoryConn, connId: string, reply: LiveWelcomeFrame, hello?: LiveHelloFrame): void {
    const send = (welcome: LiveWelcomeFrame, after: LiveFrame[] = []) => {
      conn.peer.send(JSON.stringify(this.#welcome(welcome)));
      for (const frame of [...after, ...(this.#writes?.unsaved(() => this.core.nextSeq()) ?? [])])
        conn.peer.send(JSON.stringify(frame));
    };
    // D3: an entry room at `bodies` carries the body (an editor's is loaded first).
    const bodies = this.#writes;
    if (bodies && hello && this.ref.kind === "entry" && conn.bodies) {
      void bodies
        .hello(hello, stepsSender(conn, connId), () => this.core.nextSeq())
        .then(({ body, frames }) => send(body ? { ...reply, body } : reply, frames));
      return;
    }
    // C4b: an editor's page draft still loading (`attach` started it): the `welcome` waits for it.
    const writes = this.#writes?.writes;
    if (reply.version !== undefined || !writes || !takesFieldSets(conn)) {
      send(reply);
      return;
    }
    void writes.ready().then(() => {
      const version = writes.pages.version;
      send(version === undefined ? reply : { ...reply, version });
    });
  }

  /** One agent write for the room to sequence (B4a); the store's options open its log. */
  async write(request: RoomWriteRequest, store: SiteGraphStoreOptions): Promise<RoomWriteAnswer> {
    const writes = this.#openWrites(store);
    try {
      const answer = await writes.write(this.core, this.coord, request);
      const at = { siteId: this.ref.siteId, node: { kind: this.ref.kind, id: this.ref.nodeId } };
      this.listeners.changed(changedBlocksOf(answer), at);
      return answer;
    } finally {
      this.changed();
    }
  }

  /** The `welcome` with the claims and the work board. */
  #welcome(reply: LiveWelcomeFrame): LiveWelcomeFrame {
    return { ...reply, ...this.coord.welcome() };
  }

  /** Something changed: the next batch goes out within `FLUSH_MS`. */
  changed(): void {
    this.#wakeup.at(this.#now() + FLUSH_MS);
  }

  stop(): void {
    this.#wakeup.stop();
    this.#writes?.stop();
    this.listeners.stop("closed");
    for (const conn of this.conns.values()) conn.peer.close(1001, "going away");
    this.conns.clear();
  }

  #tick(): void {
    const now = this.#now();
    const { frames, views, close } = this.core.flush();
    const coordination = this.coord.flush();
    const fields = this.#writes?.frames(() => this.core.nextSeq()) ?? [];
    const texts = [...coordination.frames, ...fields].map((f) => JSON.stringify(f));
    // D6: each person's own presence frames first (their `seq`s come before the rest).
    for (const [connId, conn] of this.conns) {
      for (const frame of views.get(connId) ?? []) conn.peer.send(JSON.stringify(frame));
      for (const text of texts) conn.peer.send(text);
    }
    // D3: the sender's `accepted`, everyone else's `bodySteps`, the body's notices.
    for (const routed of this.#writes?.bodyFrames(() => this.core.nextSeq()) ?? []) {
      const text = JSON.stringify(routed.frame);
      for (const [connId, conn] of this.conns)
        if (bodyFrameReaches(routed, connId)) conn.peer.send(text);
    }
    for (const { actorId, frame } of coordination.notices) {
      const text = JSON.stringify(frame);
      for (const conn of this.conns.values()) if (conn.actorId === actorId) conn.peer.send(text);
    }
    // C5: listeners hear where the document changed (`changed`, summaries of fields and patches).
    const all = [...frames, ...coordination.frames, ...fields];
    const node = this.#writes?.listened();
    this.listeners.flush({ core: this.core, coord: this.coord, frames: all, now, node });
    for (const connId of close) {
      const conn = this.conns.get(connId);
      this.conns.delete(connId);
      conn?.peer.close(1001, "stalled");
    }
    const rejoin = applyRejoins(this.conns, now);
    for (const connId of rejoin.closed) this.core.leave(connId);
    const rollup = this.core.takeRollup();
    if (rollup) this.#host.pushRollup(rollup);
    const wake = earliest(
      earliest(earliest(this.core.nextWake(), rejoin.wake), this.coord.nextWake()),
      this.listeners.nextWake(),
    );
    const quiet = this.#writes?.idle ?? true;
    if (
      wake === undefined &&
      quiet &&
      this.conns.size === 0 &&
      this.listeners.size === 0 &&
      this.core.size === 0 &&
      this.coord.empty
    )
      this.#host.dropRoom(this);
    else this.#wakeup.at(wake);
  }
}

class MemoryLobby {
  readonly siteId: string;
  readonly core: LobbyRollup;
  readonly conns = new Map<string, MemoryConn>();
  readonly #now: () => number;
  readonly #wakeup: Wakeup;

  constructor(siteId: string, now: () => number) {
    this.siteId = siteId;
    this.#now = now;
    this.core = new LobbyRollup({ siteId, now });
    this.#wakeup = new Wakeup(() => this.#tick(), now);
  }

  attach(join: LiveJoin, peer: LivePeer): void {
    this.conns.set(join.conn, newConn({ ...join, access: "view" }, peer));
    this.changed();
  }

  apply(rollup: NodeRollup): void {
    this.core.apply(rollup);
    this.changed();
  }

  /** Lists only listen: `hello` is answered with a `welcome`, anything else is ignored. */
  receive(connId: string, text: string): void {
    const conn = this.conns.get(connId);
    if (!conn || text === PING_TEXT) return;
    const verdict = admitFrame(conn, this.#now());
    if (verdict.kind === "close") this.conns.delete(connId);
    if (verdict.kind !== "ok") return;
    const parsed = parseClientFrame(text);
    if (parsed.ok && parsed.frame.kind === "hello")
      conn.peer.send(JSON.stringify(this.core.welcome()));
  }

  leave(connId: string): void {
    this.conns.delete(connId);
  }

  view(): LobbyView {
    return { seq: this.core.seq, nodes: this.core.nodes(), runs: this.core.runs() };
  }

  changed(): void {
    this.#wakeup.at(this.#now() + FLUSH_MS);
  }

  stop(): void {
    this.#wakeup.stop();
    for (const conn of this.conns.values()) conn.peer.close(1001, "going away");
    this.conns.clear();
  }

  #tick(): void {
    const texts = this.core.flush().map((f) => JSON.stringify(f));
    for (const conn of this.conns.values()) for (const text of texts) conn.peer.send(text);
    const rejoin = applyRejoins(this.conns, this.#now());
    this.#wakeup.at(earliest(this.core.nextWake(), rejoin.wake));
  }
}

export interface MemoryLiveRoomsOptions {
  /** The clock (tests); `Date.now` by default. */
  readonly now?: () => number;
  /**
   * B4a: how to open the store (the server's own options). With it, agents' node writes at
   * `coordination` go through the rooms (`mcp.write`); without it they go to the store.
   */
  readonly store?: SiteGraphStoreOptions | undefined;
  /** Where a room reports a checkpoint it could not make. */
  readonly log?: ((line: string) => void) | undefined;
}

/** The process's rooms and lobbies. */
export class MemoryLiveRooms {
  readonly #rooms = new Map<string, MemoryRoom>();
  readonly #lobbies = new Map<string, MemoryLobby>();
  readonly #replay = new ReplayCache();
  readonly #now: () => number;
  /** @internal Where rooms report. */
  readonly log: ((line: string) => void) | undefined;
  /** @internal The store's options (B4a, C4a): rooms take writes and field sets only with them. */
  readonly store: SiteGraphStoreOptions | undefined;
  /** The MCP server's side: agents' touches and runs, `get_activity`. */
  readonly mcp: LiveRooms;

  constructor(options: MemoryLiveRoomsOptions = {}) {
    this.#now = options.now ?? Date.now;
    this.log = options.log;
    const store = options.store;
    this.store = store;
    this.mcp = {
      touch: async (touch) => this.#touch(touch),
      closeRun: async (siteId, runId) => {
        for (const room of this.#rooms.values()) {
          if (room.ref.siteId !== siteId) continue;
          room.core.closeRun(runId);
          room.changed();
        }
      },
      room: async (siteId, node) =>
        this.#rooms.get(keyOf({ siteId, kind: node.kind, nodeId: node.id }))?.view() ?? {
          seq: 0,
          presence: [],
          runs: [],
        },
      lobby: async (siteId) => this.lobbyView(siteId),
      coord: async (siteId, node, request) => this.#room(refOf(siteId, node)).apply(request),
      stop: async (siteId, runIds, by) => {
        for (const room of this.#rooms.values()) {
          if (room.ref.siteId !== siteId) continue;
          stopInRoom(room.core, room.coord, by, runIds);
          room.changed();
        }
      },
      listen: async (siteId, node, request) => this.#room(refOf(siteId, node)).listen(request),
      ...(store
        ? {
            write: (siteId: string, node: LiveNode, request: RoomWriteRequest) =>
              this.#room(refOf(siteId, node)).write(request, store),
            // C4b: a room nobody opened answers `store` without being made.
            savePage: async (siteId: string, pageId: string, request: PageSaveRequest) =>
              (await this.#rooms
                .get(keyOf({ siteId, kind: "page", nodeId: pageId }))
                ?.savePage(request, store)) ?? { status: "store" as const },
            // C5: outside writes, for rooms that exist (no room is made for one).
            external: async (siteId: string, node: LiveNode, change: ExternalChange) =>
              (await this.#rooms.get(keyOf(refOf(siteId, node)))?.external(change, store)) ?? {
                live: false,
                notices: [],
              },
            yieldTo: async (siteId: string, node: LiveNode, request: YieldRequest) =>
              (await this.#rooms.get(keyOf(refOf(siteId, node)))?.yieldTo(request)) ?? {
                live: false,
                checkpointed: false,
              },
            // D4: agents read a live body from its room, when one is open.
            readBody: async (siteId: string, node: LiveNode) =>
              this.#rooms.get(keyOf(refOf(siteId, node)))?.readBody(),
          }
        : {}),
    };
  }

  /**
   * Whether `join` may open on `target`: its token is taken here (once per process) and the cap
   * is checked. Call before accepting the socket.
   */
  admit(target: LiveTarget, join: LiveJoin): Admission {
    const now = this.#now();
    if (!this.#replay.take(join.jti, now + JOIN_TOKEN_TTL_MS, now)) return "used";
    const conns =
      "room" in target
        ? this.#rooms.get(keyOf(target.room))?.conns.size
        : this.#lobbies.get(target.lobby)?.conns.size;
    const cap = "room" in target ? ROOM_PEOPLE_CAP : LOBBY_CONNECTION_CAP;
    return (conns ?? 0) >= cap ? "full" : "ok";
  }

  /** An admitted connection opened. */
  attach(target: LiveTarget, join: LiveJoin, peer: LivePeer): void {
    if ("room" in target) this.#room(target.room).attach(join, peer);
    else this.#lobby(target.lobby).attach(join, peer);
  }

  /** A socket's text (`ping` is answered by the transport and only counted here). */
  receive(target: LiveTarget, connId: string, text: string): void {
    if ("room" in target) this.#rooms.get(keyOf(target.room))?.receive(connId, text);
    else this.#lobbies.get(target.lobby)?.receive(connId, text);
  }

  /** A connection closed; `gone` when the client closed it normally (1000). */
  leave(target: LiveTarget, connId: string, gone: boolean): void {
    if ("room" in target) this.#rooms.get(keyOf(target.room))?.leave(connId, gone);
    else this.#lobbies.get(target.lobby)?.leave(connId);
  }

  /** The fallback: a room connection read as a stream. */
  stream(ref: LiveRoomRef, join: LiveJoin): LiveStream | Response {
    const admission = this.admit({ room: ref }, join);
    if (admission === "used") return Response.json({ error: "join_token_used" }, { status: 409 });
    const target = { room: ref };
    const { peer, stream } = streamPeer(join.conn, {
      ping: () => this.#rooms.get(keyOf(ref))?.heard(join.conn),
      gone: () => this.leave(target, join.conn, false),
    });
    if (admission === "full") {
      peer.send(noticeText("full"));
      peer.close(1013, "full");
      return stream;
    }
    this.attach(target, join, peer);
    return stream;
  }

  /** One frame of a fallback connection, from `sender`. */
  frame(ref: LiveRoomRef, sender: LiveSender, text: string): Response {
    const room = this.#rooms.get(keyOf(ref));
    const answer: FrameAnswer = room
      ? room.receive(sender.conn, text, sender.actor.id)
      : { status: 404, error: "connection_unknown" };
    if (answer.status === 204) return new Response(null, { status: 204 });
    const { status, ...body } = answer;
    return Response.json(body, { status });
  }

  lobbyView(siteId: string): LobbyView {
    return this.#lobbies.get(siteId)?.view() ?? { seq: 0, nodes: [], runs: [] };
  }

  /** Stops every timer and closes every connection (the server is stopping). */
  close(): void {
    for (const room of this.#rooms.values()) room.stop();
    for (const lobby of this.#lobbies.values()) lobby.stop();
    this.#rooms.clear();
    this.#lobbies.clear();
  }

  /** @internal A room's roll-up, straight to its site's lobby. */
  pushRollup(rollup: NodeRollup): void {
    this.#lobby(rollup.siteId).apply(rollup);
  }

  /** @internal A room that emptied and has nothing left to do. */
  dropRoom(room: MemoryRoom): void {
    if (this.#rooms.get(keyOf(room.ref)) === room) this.#rooms.delete(keyOf(room.ref));
  }

  #touch(touch: LiveTouch): TouchAnswer {
    const { at } = touch;
    const room = this.#room({ siteId: at.siteId, kind: at.node.kind, nodeId: at.node.id });
    // A stopped run's calls no longer show (§6: Stop refuses the run from now on).
    if (room.coord.isStopped(touch.actor.runId)) return false;
    room.coord.touch(touch.actor);
    const ok = room.core.touch(touch.actor, at, touch.call, touch.run);
    room.changed();
    // B4b (§6): a call whose reply carries notices takes the agent's waiting ones along.
    const notices = ok && touch.notices ? room.coord.noticesFor(touch.actor) : [];
    return notices.length > 0 ? { notices } : ok;
  }

  #room(ref: LiveRoomRef): MemoryRoom {
    const key = keyOf(ref);
    let room = this.#rooms.get(key);
    if (!room) {
      room = new MemoryRoom(ref, this, this.#now);
      this.#rooms.set(key, room);
    }
    return room;
  }

  #lobby(siteId: string): MemoryLobby {
    let lobby = this.#lobbies.get(siteId);
    if (!lobby) {
      lobby = new MemoryLobby(siteId, this.#now);
      this.#lobbies.set(siteId, lobby);
    }
    return lobby;
  }
}
