/**
 * `SiteLobby` (RFC-0058 §2): one Durable Object per site, `idFromName(siteId)`, bound as
 * `LOBBIES`. It wraps `@cloudhal/core-ts/live`'s `LobbyRollup`: the rooms push their roll-ups
 * (`POST /rollup`, at most once a second each), Studio's lists subscribe over a hibernatable
 * WebSocket (`GET /connect`, at most 500; the next is told `full` and closed, and polls
 * `GET /state` instead).
 *
 * The lobby keeps each node's last roll-up in its own storage (one row per node, replaced by the
 * next push, deleted when the node empties or expires), so a lobby woken from hibernation still
 * knows what its lists were sent and can remove it later. Like the room, it answers pings without
 * waking, batches frames every 50 ms and wakes on the alarm to expire nodes whose room went quiet.
 * Lists join like people join rooms (phase A5): a signed actor, a token taken once, the 15-minute
 * rejoin and the frame rate (`ConnGuard`).
 */
import {
  LOBBY_CONNECTION_CAP,
  LobbyRollup,
  lobbyKey,
  type NodeRollup,
  parseClientFrame,
} from "@cloudhal/core-ts/live";
import { ConnGuard } from "./live-conns.ts";
import { isRollup, isSiteId, LOBBY_PATHS, readSigned, SITE_HEADER } from "./live-protocol.ts";
import {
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

const SITE_KEY = "site";
const NODE_PREFIX = "node:";
const MAX_ROLLUP = 2 * 1024 * 1024;

interface StoredNode {
  rollup: NodeRollup;
  refreshed: number;
}

const nodeKey = (rollup: NodeRollup): string =>
  `${NODE_PREFIX}${rollup.node.kind}:${rollup.node.id}`;

/** The `SiteLobby` Durable Object (a plain class, like `WorkspaceRoom`). */
export class SiteLobby {
  readonly state: DurableObjectState;
  readonly #runtime: LiveRuntime;
  #siteId: string | undefined;
  #lobby: LobbyRollup | undefined;
  readonly #stored = new Set<string>();
  readonly #pacer: Pacer;
  readonly #guard = new ConnGuard();
  readonly #secret: string | undefined;

  constructor(
    state: DurableObjectState,
    env: { BETTER_AUTH_SECRET?: string } | undefined,
    runtime = workerdRuntime,
  ) {
    this.state = state;
    this.#secret = env?.BETTER_AUTH_SECRET;
    this.#runtime = runtime;
    this.#pacer = new Pacer(state.storage, () => this.#tick());
    autoRespond(state, runtime);
    const siteId = state.storage.kv.get<string>(SITE_KEY);
    if (isSiteId(siteId)) this.#open(siteId, true);
  }

  async fetch(request: Request): Promise<Response> {
    const siteId = request.headers.get(SITE_HEADER);
    if (!isSiteId(siteId)) return problem(400, "site_header_missing");
    if (!this.#siteId) {
      this.state.storage.kv.put(SITE_KEY, siteId);
      this.#open(siteId, false);
    } else if (this.#siteId !== siteId) return problem(409, "lobby_mismatch");
    const route = `${request.method} ${new URL(request.url).pathname}`;
    if (route === `GET ${LOBBY_PATHS.connect}`) return this.#connect(request);
    if (route === `POST ${LOBBY_PATHS.rollup}`) return this.#rollup(request);
    if (route === `GET ${LOBBY_PATHS.state}`) return this.#stateOf();
    return problem(404, "not_found");
  }

  /** Lists only listen: `hello` is answered with a `welcome`, anything else is ignored. */
  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    const lobby = this.#lobby;
    const a = attachmentOf(ws);
    if (!lobby || !a || typeof message !== "string") return;
    if (this.#guard.admit(ws, a.connId).kind !== "ok") return;
    const parsed = parseClientFrame(message);
    if (!parsed.ok || parsed.frame.kind !== "hello") return;
    const welcome = lobby.welcome();
    sendText(ws, JSON.stringify(welcome));
    attach(ws, { ...a, lastAck: Math.max(a.lastAck, welcome.seq) });
  }

  webSocketClose(ws: WebSocket, code: number): void {
    const a = attachmentOf(ws);
    if (a) this.#guard.forget(a.connId);
    closeQuietly(ws, code);
  }

  alarm(): void {
    this.#pacer.alarmed();
    this.#tick();
  }

  #open(siteId: string, waking: boolean): void {
    this.#siteId = siteId;
    const lobby = new LobbyRollup({ siteId, now: () => Date.now() });
    this.#lobby = lobby;
    if (!waking) return;
    for (const [key, row] of this.state.storage.kv.list<StoredNode>({ prefix: NODE_PREFIX })) {
      if (lobby.restore(row.rollup, row.refreshed)) this.#stored.add(key);
    }
    lobby.resume(lastAckOf(this.state.getWebSockets()));
    this.#pacer.at(lobby.nextWake());
  }

  async #connect(request: Request): Promise<Response> {
    if (!isUpgrade(request)) return problem(426, "websocket_expected");
    const room = lobbyKey(this.#siteId as string);
    const signed = await readSigned(request, room, this.#secret);
    if (!signed?.conn) return problem(401, "actor_unsigned");
    if (!this.#guard.takeJoin(signed.jti)) return problem(409, "join_token_used");
    if (this.state.getWebSockets().length >= LOBBY_CONNECTION_CAP) return refuseFull(this.#runtime);
    const [client, server] = this.#runtime.pair();
    const { actor, conn } = signed;
    this.state.acceptWebSocket(server, [`a:${actor.id}`, "r:list", `c:${conn}`]);
    const seq = this.#lobby?.seq ?? 0;
    attach(server, {
      actorId: actor.id,
      connId: conn,
      lastAck: seq,
      access: "view",
      ...(signed.until ? { until: signed.until } : {}),
    });
    this.#pacer.soon();
    return this.#runtime.upgrade(client);
  }

  async #rollup(request: Request): Promise<Response> {
    const body = await readJson(request, MAX_ROLLUP);
    if (!isRollup(body)) return problem(400, "rollup_invalid");
    const lobby = this.#lobby as LobbyRollup;
    if (!lobby.apply(body)) return problem(409, "lobby_mismatch");
    const key = nodeKey(body);
    const kv = this.state.storage.kv;
    if (body.presence.length === 0) {
      kv.delete(key);
      this.#stored.delete(key);
    } else {
      kv.put(key, { rollup: body, refreshed: Date.now() } satisfies StoredNode);
      this.#stored.add(key);
    }
    this.#pacer.soon();
    return noContent();
  }

  #stateOf(): Response {
    const lobby = this.#lobby as LobbyRollup;
    return Response.json({ seq: lobby.seq, nodes: lobby.nodes(), runs: lobby.runs() });
  }

  #tick(): void {
    const lobby = this.#lobby;
    if (!lobby) return;
    const frames = lobby.flush();
    const last = frames.at(-1)?.seq ?? 0;
    const lists = this.state.getWebSockets();
    sendFrames(
      lists,
      frames.map((f) => JSON.stringify(f)),
      last,
    );
    const rejoin = this.#guard.rejoins(lists);
    // Nodes the flush expired leave storage too.
    const live = new Set(lobby.nodes().map(nodeKey));
    for (const key of [...this.#stored]) {
      if (live.has(key)) continue;
      this.state.storage.kv.delete(key);
      this.#stored.delete(key);
    }
    const wake = lobby.nextWake();
    this.#pacer.at(
      wake === undefined || rejoin.wake === undefined
        ? (wake ?? rejoin.wake)
        : Math.min(wake, rejoin.wake),
    );
  }
}
