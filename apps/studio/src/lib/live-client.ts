/**
 * Studio's one live connection (RFC-0058 §2, §3, §9; phase A7): a document's room or the site's
 * lobby, over the API's `/live` routes (packages/api `routes/live.ts`).
 *
 * 1. `POST …/join` `{fingerprint}` → a single-use token. 409 `live_off` or 503 `live_unavailable`
 *    (and any other refusal) end here: nothing live shows and Studio keeps REST, as before.
 * 2. A WebSocket on `GET …?token=`; for a room whose socket never opens (a proxy that breaks
 *    WebSockets) server-sent events plus `POST …/frames?conn=`. A lobby that cannot hold a
 *    socket, or is `full`, polls `GET …/live` instead.
 * 3. `hello {lastSeq}` → `welcome`, then `presenceDelta`s by `seq`. A room hears `presence` when
 *    focus moves (at most 10 a second) and `idle` after a minute in a background tab.
 * 4. Notices: `live_off` ends it, `reload` asks for a reload, `rejoin` joins again at once,
 *    `slow_down` holds presence for `retryAfterMs`, `full` polls (lobby) or backs off (room).
 * 5. Anything else that ends a connection reconnects with backoff and jitter (1–5 s, doubling,
 *    at most a minute); "Offline" after three failures in a row.
 * 6. Phase B (`live-coord.ts`): a room's claims and work board from `welcome`, `claimDelta` and
 *    `workDelta` (by the same `seq`), the person's notices and refusals as events, and `send` for
 *    the claim frames (Release). The join says the site's level and the person's access.
 * 7. Phase C (`live-fields.ts`, `live-page.ts`): the document's frames — `welcome` (its
 *    `version`), `fieldDelta`, `pagePatched`, `changed`, `rejected` and notices — go to `onDoc`
 *    listeners first; a refusal one of them answers for is not an event as well. `send` carries
 *    `fieldSet` and `patch` up.
 * 8. Phase D (`live-body.ts`): a live body's `accepted` and `bodySteps` go to `onDoc` listeners
 *    too, `send` carries `steps`, and `onHello` adds the body's version to every `hello`
 *    (`bodyVersion`), so a rejoin catches up from it.
 *
 * No React here (`use-live.ts` has the hooks). The browser's `fetch`, `WebSocket`, `EventSource`
 * and `document` come in through `LiveDeps`, so tests drive it with fakes and fake timers.
 */
import type {
  LiveActivity,
  LiveClaim,
  LiveFrame,
  LiveLocator,
  LiveNodeKind,
  LivePresence,
  LiveViewport,
  LiveWorkItem,
} from "@cloudhal/core-contracts";
import type { LiveRun } from "@cloudhal/core-ts/live";
import { applyCoord, type CoordState, emptyCoord, eventOf, type LiveEvent } from "./live-coord.ts";
import {
  applyFrame,
  CLIENT_PING_MS,
  EDITOR_SCHEMA_FINGERPRINT,
  type JoinAnswer,
  joinAnswer,
  LOBBY_POLL_MS,
  lobbyPresence,
  nextDelay,
  OFFLINE_AFTER,
  PING_TEXT,
  PONG_TEXT,
  PRESENCE_GAP_MS,
  parseFrame,
  presenceKey,
} from "./live-frames.ts";

export { presenceKey };

/** Hears a document frame (phase C); true when it shows a refusal itself. */
export type DocListener = (frame: LiveFrame) => boolean | undefined;

/** The frames a document's listeners hear (`welcome` once the connection is live again). */
const DOC_KINDS: ReadonlySet<string> = new Set([
  "welcome",
  "fieldDelta",
  "pagePatched",
  "accepted",
  "bodySteps",
  "changed",
  "rejected",
  "notice",
]);

/**
 * What Studio shows: nothing while `connecting`, `off` or `idle`; "Live" while `live` (a socket or
 * the lobby's polling); "Reconnecting…" and "Offline" after a drop; `reload` once the editor schema
 * moved on.
 */
export type LiveStatus =
  | "idle"
  | "connecting"
  | "live"
  | "reconnecting"
  | "offline"
  | "off"
  | "reload";

/** A room (a node of a site) or, without `node`, the site's lobby. */
export interface LiveTarget {
  siteId: string;
  node?: { kind: LiveNodeKind; id: string };
}

/** Where in the node the person is, below node level (§1's `LiveLocator`; D6 adds `range`). */
export type LiveFiner = Pick<LiveLocator, "field" | "block" | "pointer" | "range">;

export interface LiveSnapshot {
  status: LiveStatus;
  /** Everyone present: a room's entries, or the lobby's at node level. */
  presence: readonly LivePresence[];
  /** The open runs (labels and parents), for grouping agents by run. */
  runs: readonly LiveRun[];
  /** A room's claims and work board (phase B; empty below `coordination`). */
  claims: readonly LiveClaim[];
  workItems: readonly LiveWorkItem[];
  /** The site's level as the join said (`coordination` shows phase B's controls). */
  level?: string;
  /** Whether the person may claim (`edit`) or only watch (`view`). */
  access?: "edit" | "view";
}

interface SocketLike {
  readyState: number;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

interface EventsLike {
  onmessage: ((event: { data: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  addEventListener(type: string, listener: (event: { data: string }) => void): void;
  close(): void;
}

interface VisibilityLike {
  readonly visibilityState: string;
  addEventListener(type: "visibilitychange", listener: () => void): void;
  removeEventListener(type: "visibilitychange", listener: () => void): void;
}

/** The browser, as the connection uses it. */
export interface LiveDeps {
  fetch: (input: string, init?: RequestInit) => Promise<Response>;
  WebSocket?: new (url: string) => SocketLike;
  EventSource?: new (url: string, init?: { withCredentials?: boolean }) => EventsLike;
  /** `https://studio.example` — the socket's `wss:` URL is made from it. */
  origin: string;
  document?: VisibilityLike;
  random: () => number;
}

const OPEN = 1;
/** A tab in the background says `idle` after this long (§3). */
export const IDLE_AFTER_MS = 60_000;
/** A lobby fetches its runs' labels at most this often. */
const RUNS_GAP_MS = 10_000;

const EMPTY: LiveSnapshot = { status: "idle", presence: [], runs: [], claims: [], workItems: [] };

export function targetKey(target: LiveTarget): string {
  return target.node
    ? `${target.siteId}:${target.node.kind}:${target.node.id}`
    : `${target.siteId}:lobby`;
}

export class LiveConnection {
  readonly #target: LiveTarget;
  readonly #deps: LiveDeps;
  readonly #base: string;
  readonly #listeners = new Set<() => void>();
  #status: LiveStatus = "idle";
  #presence = new Map<string, LivePresence>();
  #runs = new Map<string, LiveRun>();
  #coord: CoordState = emptyCoord();
  #level: string | undefined;
  #access: "edit" | "view" | undefined;
  readonly #eventListeners = new Set<(event: LiveEvent) => void>();
  readonly #docListeners = new Set<DocListener>();
  readonly #helloParts = new Set<() => Record<string, unknown>>();
  #snapshot: LiveSnapshot = EMPTY;
  #seq: number | undefined;
  /** This connection's `welcome` came (`onDoc`'s fresh listeners need another). */
  #welcomed = false;
  #gen = 0;
  #stopped = false;
  #everLive = false;
  #failures = 0;
  #socketFailures = 0;
  #useEvents = false;
  #polling = false;
  #socket: SocketLike | undefined;
  #events: EventsLike | undefined;
  #conn: string | undefined;
  #notice: string | undefined;
  #timers = new Map<string, ReturnType<typeof setTimeout>>();
  #ping: ReturnType<typeof setInterval> | undefined;
  #runsAt = Number.NEGATIVE_INFINITY;
  // Presence (rooms): what the person is doing, what was sent last and when.
  #wanted: { at: LiveFiner; activity: LiveActivity } | undefined;
  /** The body blocks the person can see (D6): the room sends full carets only near them. */
  #viewport: LiveViewport | undefined;
  #sent: string | undefined;
  #sentAt = Number.NEGATIVE_INFINITY;
  #pausedUntil = 0;
  #idle = false;

  constructor(target: LiveTarget, deps: LiveDeps) {
    this.#target = target;
    this.#deps = deps;
    const node = target.node ? `/${target.node.kind}/${target.node.id}` : "";
    this.#base = `/api/sites/${encodeURIComponent(target.siteId)}/live${node}`;
  }

  get isRoom(): boolean {
    return this.#target.node !== undefined;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  snapshot = (): LiveSnapshot => this.#snapshot;

  /** What the room tells this person (notices, refusals); returns the unsubscribe. */
  onEvent = (listener: (event: LiveEvent) => void): (() => void) => {
    this.#eventListeners.add(listener);
    return () => this.#eventListeners.delete(listener);
  };

  /**
   * The document's frames (phase C): `welcome`, `fieldDelta`, `pagePatched`, `changed`, `rejected`
   * and notices, in order. A listener returns true for a refusal it shows itself (a field's, a
   * patch's), which is then not an event too. A listener that keeps a copy of the document needs
   * the `welcome` and the room's unsaved draft behind it: on a connection past its `welcome`
   * already (another screen of the same room) it joins again (`fresh`, the default). Returns the
   * unsubscribe.
   */
  onDoc = (listener: DocListener, fresh = true): (() => void) => {
    this.#docListeners.add(listener);
    if (fresh && this.#welcomed) {
      this.#welcomed = false;
      queueMicrotask(() => this.restart());
    }
    return () => this.#docListeners.delete(listener);
  };

  /** Adds what `part` returns to every `hello` (phase D's `bodyVersion`); returns the removal. */
  onHello = (part: () => Record<string, unknown>): (() => void) => {
    this.#helloParts.add(part);
    return () => this.#helloParts.delete(part);
  };

  /** A frame up (`release`, `claim`, `fieldSet`, `patch`, …), rooms only; false while not connected. */
  send(frame: { kind: string } & Record<string, unknown>): boolean {
    if (!this.isRoom || this.#status !== "live") return false;
    return this.#send({ schemaVersion: 1, ...frame });
  }

  start(): void {
    if (this.#stopped || this.#gen > 0) return;
    this.#deps.document?.addEventListener("visibilitychange", this.#onVisibility);
    this.#setStatus("connecting");
    void this.#connect();
  }

  /** Starts over (the site's setting changed): a fresh join, whatever ended the last one. */
  restart(): void {
    if (this.#stopped) return;
    this.#closeTransport();
    for (const timer of this.#timers.values()) clearTimeout(timer);
    this.#timers.clear();
    this.#polling = false;
    this.#useEvents = false;
    this.#failures = 0;
    this.#socketFailures = 0;
    this.#seq = undefined;
    this.#presence.clear();
    this.#coord = emptyCoord();
    this.#setStatus("connecting");
    this.#emit();
    void this.#connect();
  }

  stop(): void {
    this.#stopped = true;
    this.#gen++;
    this.#deps.document?.removeEventListener("visibilitychange", this.#onVisibility);
    this.#closeTransport();
    for (const timer of this.#timers.values()) clearTimeout(timer);
    this.#timers.clear();
  }

  /** Where the person is and what they are doing (rooms only); sent at most 10 times a second. */
  report(at: LiveFiner, activity: LiveActivity): void {
    if (!this.isRoom) return;
    this.#wanted = { at, activity };
    this.#sendPresence();
  }

  /**
   * The body blocks the person can see (phase D6), sent with their presence; `undefined` when no
   * body is on screen (the room then sends every caret).
   */
  view(viewport: LiveViewport | undefined): void {
    if (!this.isRoom) return;
    if (this.#viewport?.from === viewport?.from && this.#viewport?.to === viewport?.to) return;
    this.#viewport = viewport;
    this.#sendPresence();
  }

  // ── Joining and transports ────────────────────────────────────────────────────────────────

  async #connect(): Promise<void> {
    const gen = ++this.#gen;
    this.#welcomed = false;
    this.#closeTransport();
    this.#notice = undefined;
    // A lobby past its cap (or without sockets) polls its roll-up, which needs no join.
    if (!this.isRoom && (this.#polling || !this.#deps.WebSocket)) return this.#poll(gen);
    let answer: JoinAnswer;
    try {
      const res = await this.#deps.fetch(`${this.#base}/join`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ fingerprint: EDITOR_SCHEMA_FINGERPRINT }),
      });
      answer = await joinAnswer(res);
    } catch {
      answer = { kind: "retry" };
    }
    if (gen !== this.#gen) return;
    if (answer.kind === "off") return this.#end("off");
    if (answer.kind === "reload") return this.#end("reload");
    if (answer.kind === "retry") return this.#retry();
    this.#level = answer.level;
    this.#access = answer.access;
    if (this.isRoom && (this.#useEvents || !this.#deps.WebSocket)) {
      if (this.#deps.EventSource) return this.#openEvents(gen, answer.token);
      return this.#end("off");
    }
    this.#openSocket(gen, answer.token);
  }

  #url(token: string, scheme: "ws" | "http"): string {
    const origin = scheme === "ws" ? this.#deps.origin.replace(/^http/, "ws") : "";
    return `${origin}${this.#base}?token=${encodeURIComponent(token)}`;
  }

  #openSocket(gen: number, token: string): void {
    const Socket = this.#deps.WebSocket as NonNullable<LiveDeps["WebSocket"]>;
    const socket = new Socket(this.#url(token, "ws"));
    this.#socket = socket;
    let opened = false;
    socket.onopen = () => {
      if (gen !== this.#gen) return;
      opened = true;
      this.#send(this.#hello());
      this.#ping = setInterval(() => {
        if (socket.readyState === OPEN) socket.send(PING_TEXT);
      }, CLIENT_PING_MS);
    };
    socket.onmessage = (event) => {
      if (gen === this.#gen) this.#receive(String(event.data));
    };
    socket.onclose = () => {
      if (gen === this.#gen) this.#closed(opened);
    };
    socket.onerror = () => {};
  }

  #openEvents(gen: number, token: string): void {
    const Events = this.#deps.EventSource as NonNullable<LiveDeps["EventSource"]>;
    const events = new Events(this.#url(token, "http"), { withCredentials: true });
    this.#events = events;
    let opened = false;
    events.addEventListener("connection", (event) => {
      if (gen !== this.#gen) return;
      const conn = (parseFrame(event.data) as { conn?: unknown } | undefined)?.conn;
      if (typeof conn !== "string") return;
      opened = true;
      this.#conn = conn;
      this.#send(this.#hello());
    });
    events.onmessage = (event) => {
      if (gen === this.#gen) this.#receive(event.data);
    };
    // The browser would reconnect with the used token: the connection joins again itself.
    events.onerror = () => {
      events.close();
      if (gen === this.#gen) this.#closed(opened);
    };
  }

  #hello(): object {
    const parts = [...this.#helloParts].map((part) => part());
    return {
      ...Object.assign({}, ...parts),
      schemaVersion: 1,
      kind: "hello",
      ...(this.#seq !== undefined ? { lastSeq: this.#seq } : {}),
    };
  }

  /** One frame up: on the socket, or as the fallback's `POST …/frames`. */
  #send(frame: object): boolean {
    const text = JSON.stringify(frame);
    if (this.#socket) {
      if (this.#socket.readyState !== OPEN) return false;
      this.#socket.send(text);
      return true;
    }
    if (!this.#events || !this.#conn) return false;
    const gen = this.#gen;
    void this.#deps
      .fetch(`${this.#base}/frames?conn=${encodeURIComponent(this.#conn)}`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: text,
      })
      .then(async (res) => {
        if (gen !== this.#gen || res.ok) return;
        if (res.status === 429) {
          const body = (await res.json().catch(() => ({}))) as { retryAfterMs?: unknown };
          this.#slowDown(typeof body.retryAfterMs === "number" ? body.retryAfterMs : undefined);
        } else if (res.status === 404) void this.#connect();
        else if (res.status === 409) this.#end("off");
      })
      .catch(() => {});
    return true;
  }

  #closeTransport(): void {
    if (this.#ping !== undefined) clearInterval(this.#ping);
    this.#ping = undefined;
    const socket = this.#socket;
    this.#socket = undefined;
    if (socket) {
      socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
      if (socket.readyState <= OPEN) socket.close(1000, "done");
    }
    this.#events?.close();
    this.#events = undefined;
    this.#conn = undefined;
    this.#sent = undefined;
  }

  /** The connection ended: what a notice said decides, else it reconnects with backoff. */
  #closed(opened: boolean): void {
    this.#closeTransport();
    const notice = this.#notice;
    if (notice === "live_off" || notice === "reload") {
      this.#end(notice === "live_off" ? "off" : "reload");
    } else if (notice === "full" && !this.isRoom) {
      this.#startPolling();
    } else if (notice === "full") {
      // A full room: say "Offline" at once and try again after the longer waits.
      this.#failures = Math.max(this.#failures, OFFLINE_AFTER - 1);
      this.#retry();
    } else if (!opened && !this.#everLive && ++this.#socketFailures >= 2 && !this.isRoom) {
      // A lobby whose socket never opened twice in a row (a proxy that breaks WebSockets) polls.
      this.#startPolling();
    } else {
      // A room's falls back to server-sent events.
      if (!opened && !this.#everLive && this.#socketFailures >= 2) this.#useEvents = true;
      this.#retry();
    }
  }

  #retry(): void {
    if (this.#stopped) return;
    this.#failures++;
    if (this.#everLive)
      this.#setStatus(this.#failures >= OFFLINE_AFTER ? "offline" : "reconnecting");
    const delay = nextDelay(this.#failures, this.#deps.random());
    this.#timer("reconnect", delay, () => void this.#connect());
  }

  #end(status: "off" | "reload"): void {
    this.#gen++;
    this.#closeTransport();
    for (const timer of this.#timers.values()) clearTimeout(timer);
    this.#timers.clear();
    this.#presence.clear();
    this.#runs.clear();
    this.#coord = emptyCoord();
    this.#setStatus(status);
  }

  // ── The lobby's polling fallback ──────────────────────────────────────────────────────────

  #startPolling(): void {
    this.#polling = true;
    void this.#connect();
  }

  async #poll(gen: number): Promise<void> {
    this.#closeTransport();
    let pollMs = LOBBY_POLL_MS;
    try {
      const res = await this.#deps.fetch(this.#base, {
        credentials: "include",
        headers: { accept: "application/json" },
      });
      if (gen !== this.#gen) return;
      if (res.status === 409 || res.status === 503) return this.#end("off");
      if (res.ok) {
        const view = lobbyPresence(await res.json());
        if (gen !== this.#gen) return;
        pollMs = view.pollMs ?? LOBBY_POLL_MS;
        if (view.level !== undefined) this.#level = view.level;
        this.#presence = new Map(view.presence.map((p) => [presenceKey(p), p]));
        this.#runs = new Map(view.runs.map((r) => [r.runId, r]));
        this.#live();
      } else if (this.#everLive) this.#setStatus("reconnecting");
    } catch {
      if (gen !== this.#gen) return;
      if (this.#everLive) this.#setStatus("reconnecting");
    }
    this.#timer("poll", pollMs, () => void this.#poll(gen));
  }

  /** Run labels (frames carry none) from the lobby's roll-up, when an unknown run shows up. */
  async #refreshRuns(): Promise<void> {
    const unknown = [...this.#presence.values()].some(
      (p) => p.actor.runId !== undefined && !this.#runs.has(p.actor.runId),
    );
    const now = Date.now();
    if (!unknown || now - this.#runsAt < RUNS_GAP_MS) return;
    this.#runsAt = now;
    const gen = this.#gen;
    try {
      const res = await this.#deps.fetch(this.#lobbyBase(), {
        credentials: "include",
        headers: { accept: "application/json" },
      });
      if (!res.ok || gen !== this.#gen) return;
      const view = lobbyPresence(await res.json());
      if (gen !== this.#gen) return;
      this.#runs = new Map(view.runs.map((r) => [r.runId, r]));
      this.#emit();
    } catch {
      // Labels are a nicety: agents still show, grouped by their run id.
    }
  }

  // ── Frames down ───────────────────────────────────────────────────────────────────────────

  #receive(text: string): void {
    if (text === PONG_TEXT) return;
    const frame = parseFrame(text) as LiveFrame | undefined;
    if (!frame || typeof frame !== "object") return;
    const handled = frame.kind !== "welcome" && DOC_KINDS.has(frame.kind) && this.#doc(frame);
    const event = handled ? undefined : eventOf(frame);
    if (event) for (const listener of this.#eventListeners) listener(event);
    if (frame.kind === "notice") {
      this.#onNotice(frame.code, frame.retryAfterMs);
      return;
    }
    if (frame.kind === "claimDelta" || frame.kind === "workDelta") {
      if (this.#seq !== undefined && frame.seq <= this.#seq) return;
      this.#coord = applyCoord(this.#coord, frame) ?? this.#coord;
      this.#seq = frame.seq;
      this.#emit();
      return;
    }
    if (frame.kind === "welcome") this.#coord = applyCoord(this.#coord, frame) ?? this.#coord;
    const result = applyFrame(this.#presence, this.#seq, frame);
    if (!result) return;
    this.#presence = result.presence;
    this.#seq = result.seq;
    if (frame.kind === "welcome") {
      this.#failures = 0;
      this.#socketFailures = 0;
      this.#sent = undefined;
      this.#welcomed = true;
      this.#live();
      this.#sendPresence();
      this.#doc(frame);
    } else this.#emit();
    void this.#refreshRuns();
  }

  /** A document frame to its listeners; true when one of them answered for it. */
  #doc(frame: LiveFrame): boolean {
    let handled = false;
    for (const listener of this.#docListeners) if (listener(frame) === true) handled = true;
    return handled;
  }

  #onNotice(code: string, retryAfterMs: number | undefined): void {
    this.#notice = code;
    if (code === "live_off") this.#end("off");
    else if (code === "reload") this.#end("reload");
    else if (code === "rejoin") void this.#connect();
    else if (code === "slow_down") this.#slowDown(retryAfterMs);
  }

  #live(): void {
    this.#everLive = true;
    this.#setStatus("live");
  }

  // ── Presence up (rooms) ───────────────────────────────────────────────────────────────────

  #onVisibility = (): void => {
    const hidden = this.#deps.document?.visibilityState === "hidden";
    if (hidden) {
      this.#timer("idle", IDLE_AFTER_MS, () => {
        this.#idle = true;
        this.#sendPresence();
      });
      return;
    }
    this.#clearTimer("idle");
    if (this.#idle) {
      this.#idle = false;
      this.#sendPresence();
    }
  };

  #slowDown(retryAfterMs: number | undefined): void {
    this.#pausedUntil = Date.now() + (retryAfterMs ?? 1000);
    this.#sendPresence();
  }

  #sendPresence(): void {
    if (!this.isRoom || this.#status !== "live") return;
    if (!this.#wanted && !this.#idle && !this.#viewport) return;
    const now = Date.now();
    const wait = Math.max(this.#sentAt + PRESENCE_GAP_MS - now, this.#pausedUntil - now);
    if (wait > 0) {
      if (!this.#timers.has("presence")) this.#timer("presence", wait, () => this.#sendPresence());
      return;
    }
    const node = this.#target.node as NonNullable<LiveTarget["node"]>;
    const frame = {
      schemaVersion: 1,
      kind: "presence",
      at: { siteId: this.#target.siteId, node, ...(this.#wanted?.at ?? {}) },
      activity: this.#idle ? "idle" : (this.#wanted?.activity ?? "viewing"),
      ...(this.#viewport ? { viewport: this.#viewport } : {}),
    };
    const text = JSON.stringify(frame);
    if (text === this.#sent) return;
    if (!this.#send(frame)) return;
    this.#sent = text;
    this.#sentAt = now;
  }

  // ── Plumbing ──────────────────────────────────────────────────────────────────────────────

  #timer(name: string, ms: number, run: () => void): void {
    this.#clearTimer(name);
    this.#timers.set(
      name,
      setTimeout(() => {
        this.#timers.delete(name);
        if (!this.#stopped) run();
      }, ms),
    );
  }

  #clearTimer(name: string): void {
    const timer = this.#timers.get(name);
    if (timer !== undefined) clearTimeout(timer);
    this.#timers.delete(name);
  }

  #setStatus(status: LiveStatus): void {
    if (this.#status === status) return;
    this.#status = status;
    this.#emit();
  }

  #lobbyBase(): string {
    return `/api/sites/${encodeURIComponent(this.#target.siteId)}/live`;
  }

  #emit(): void {
    this.#snapshot = {
      status: this.#status,
      presence: [...this.#presence.values()],
      runs: [...this.#runs.values()],
      claims: [...this.#coord.claims.values()],
      workItems: [...this.#coord.work.values()],
      ...(this.#level !== undefined ? { level: this.#level } : {}),
      ...(this.#access !== undefined ? { access: this.#access } : {}),
    };
    for (const listener of this.#listeners) listener();
  }
}
