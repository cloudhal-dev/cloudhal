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
 */
import {
  LOBBY_CONNECTION_CAP,
  LobbyRollup,
  type NodeRollup,
  parseClientFrame,
} from "@cloudhal/core-ts/live";
import {
  ACTOR_HEADER,
  decodeActor,
  isRollup,
  isSiteId,
  LOBBY_PATHS,
  SITE_HEADER,
} from "./live-protocol.ts";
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

  constructor(state: DurableObjectState, _env: unknown, runtime = workerdRuntime) {
    this.state = state;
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
    const parsed = parseClientFrame(message);
    if (!parsed.ok || parsed.frame.kind !== "hello") return;
    const welcome = lobby.welcome();
    sendText(ws, JSON.stringify(welcome));
    attach(ws, { ...a, lastAck: Math.max(a.lastAck, welcome.seq) });
  }

  webSocketClose(ws: WebSocket, code: number): void {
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

  #connect(request: Request): Response {
    if (!isUpgrade(request)) return problem(426, "websocket_expected");
    const actor = decodeActor(request.headers.get(ACTOR_HEADER));
    if (!actor) return problem(400, "actor_invalid");
    if (this.state.getWebSockets().length >= LOBBY_CONNECTION_CAP) return refuseFull(this.#runtime);
    const [client, server] = this.#runtime.pair();
    this.state.acceptWebSocket(server, [`a:${actor.id}`, "r:list"]);
    const seq = this.#lobby?.seq ?? 0;
    attach(server, { actorId: actor.id, connId: crypto.randomUUID(), lastAck: seq });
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
    sendFrames(
      this.state.getWebSockets(),
      frames.map((f) => JSON.stringify(f)),
      last,
    );
    // Nodes the flush expired leave storage too.
    const live = new Set(lobby.nodes().map(nodeKey));
    for (const key of [...this.#stored]) {
      if (live.has(key)) continue;
      this.state.storage.kv.delete(key);
      this.#stored.delete(key);
    }
    this.#pacer.at(lobby.nextWake());
  }
}
