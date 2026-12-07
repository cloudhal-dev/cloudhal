/**
 * A fake Durable Object runtime for the live objects on Node: socket pairs, a state with
 * hibernatable sockets, tags, attachments, the ping's auto-response, sync KV and the alarm, and
 * namespaces that hand requests to objects. `hibernate` drops an object and builds it again on the
 * same state, as workerd does after hibernation. The same objects run on workerd in
 * `live-rooms-workerd.test.ts`.
 */
import type { LiveActor, LivePresence, LivePresenceKey } from "@cloudhal/core-contracts";
import { JOIN_TTL_MS, type LiveRole, PING_TEXT, PONG_TEXT } from "@cloudhal/core-ts/live";
import type { LiveAccess, SignedJoin } from "../src/live-protocol.ts";
import type { LiveRuntime } from "../src/live-sockets.ts";

export type FullJoin = SignedJoin & Required<Pick<SignedJoin, "conn" | "jti" | "until">>;

/**
 * A join as the `/live` routes hand it to the objects: a fresh token id and connection; with
 * `coord`, the person's role and the site at `coordination` (phase B).
 */
export const joinAs = (
  actor: LiveActor,
  access: LiveAccess = "edit",
  coord?: { role?: LiveRole },
): FullJoin => ({
  actor,
  access,
  conn: crypto.randomUUID(),
  jti: crypto.randomUUID(),
  until: Date.now() + JOIN_TTL_MS,
  ...(coord ? { coordination: true, ...(coord.role ? { role: coord.role } : {}) } : {}),
});

/** A frame as the tests read it: the fields they look at, whatever the kind. */
export interface TestFrame {
  kind: string;
  seq: number;
  upsert: LivePresence[];
  remove: LivePresenceKey[];
  presence: LivePresence[];
  [field: string]: unknown;
}

type Listener = (event: { data: string; code?: number }) => void;

interface LiveObject {
  fetch(request: Request): Promise<Response>;
  webSocketMessage?(ws: WebSocket, message: string): void;
  webSocketClose?(ws: WebSocket, code: number): void;
  alarm?(): void;
}

/** One end of a socket pair. */
export class FakeSocket {
  peer: FakeSocket | undefined;
  closed = false;
  closeCode: number | undefined;
  /** Set when the end was accepted by a fake state (hibernatable). */
  state: FakeState | undefined;
  #attachment: unknown = null;
  readonly #listeners = new Map<string, Listener[]>();
  readonly #queue: string[] = [];
  readonly received: string[] = [];

  accept(): void {}

  send(data: string): void {
    const peer = this.peer;
    if (this.closed || !peer || peer.closed) throw new Error("closed");
    if (peer.state) peer.state.deliver(peer, data);
    else peer.#receive(data);
  }

  close(code = 1000): void {
    if (this.closed) return;
    this.closed = true;
    this.closeCode = code;
    const peer = this.peer;
    if (!peer || peer.closed) return;
    if (peer.state) peer.state.closed(peer, code);
    else {
      peer.closed = true;
      peer.closeCode = code;
      for (const l of peer.#listeners.get("close") ?? []) l({ data: "", code });
    }
  }

  addEventListener(type: string, listener: Listener): void {
    this.#listeners.set(type, [...(this.#listeners.get(type) ?? []), listener]);
    if (type === "message") for (const data of this.#queue.splice(0)) listener({ data });
  }

  serializeAttachment(value: unknown): void {
    this.#attachment = structuredClone(value);
  }

  deserializeAttachment(): unknown {
    return structuredClone(this.#attachment);
  }

  /** Frames this end received, parsed (pongs left out). */
  frames(): TestFrame[] {
    return this.received
      .filter((text) => text !== PONG_TEXT)
      .map((text) => JSON.parse(text) as TestFrame);
  }

  #receive(data: string): void {
    this.received.push(data);
    const listeners = this.#listeners.get("message") ?? [];
    if (listeners.length === 0) this.#queue.push(data);
    for (const l of listeners) l({ data });
  }
}

export const fakeRuntime: LiveRuntime = {
  pair: () => {
    const a = new FakeSocket();
    const b = new FakeSocket();
    a.peer = b;
    b.peer = a;
    return [a as unknown as WebSocket, b as unknown as WebSocket];
  },
  upgrade: (client) =>
    ({ status: 101, ok: false, webSocket: client, body: null }) as unknown as Response,
  autoResponse: () => undefined,
};

/** A Durable Object's state: what the live objects use of it. */
export class FakeState {
  object: LiveObject | undefined;
  readonly kvMap = new Map<string, unknown>();
  alarmAt: number | null = null;
  readonly pending: Promise<unknown>[] = [];
  readonly #sockets: { ws: FakeSocket; tags: string[] }[] = [];
  readonly #pings = new Map<FakeSocket, Date>();

  acceptWebSocket(ws: FakeSocket, tags: string[] = []): void {
    ws.state = this;
    this.#sockets.push({ ws, tags });
  }

  getWebSockets(tag?: string): FakeSocket[] {
    return this.#sockets
      .filter((s) => !s.ws.closed && (tag === undefined || s.tags.includes(tag)))
      .map((s) => s.ws);
  }

  getTags(ws: FakeSocket): string[] {
    return this.#sockets.find((s) => s.ws === ws)?.tags ?? [];
  }

  setWebSocketAutoResponse(): void {}

  getWebSocketAutoResponseTimestamp(ws: FakeSocket): Date | null {
    return this.#pings.get(ws) ?? null;
  }

  waitUntil(p: Promise<unknown>): void {
    this.pending.push(p);
  }

  /** A client's text reaching a hibernatable server end: pings answered without the object. */
  deliver(server: FakeSocket, data: string): void {
    if (data === PING_TEXT) {
      this.#pings.set(server, new Date());
      server.send(PONG_TEXT);
      return;
    }
    this.object?.webSocketMessage?.(server as unknown as WebSocket, data);
  }

  closed(server: FakeSocket, code: number): void {
    this.object?.webSocketClose?.(server as unknown as WebSocket, code);
    server.closed = true;
  }

  readonly storage = {
    kv: {
      get: (key: string) => structuredClone(this.kvMap.get(key)),
      put: (key: string, value: unknown) => {
        this.kvMap.set(key, structuredClone(value));
      },
      delete: (key: string) => this.kvMap.delete(key),
      list: ({ prefix = "" }: { prefix?: string } = {}) =>
        [...this.kvMap.entries()]
          .filter(([k]) => k.startsWith(prefix))
          .map(([k, v]) => [k, structuredClone(v)] as [string, unknown]),
    },
    setAlarm: async (at: number) => {
      this.alarmAt = at;
    },
  };
}

type Make = (state: DurableObjectState, env: unknown) => LiveObject;

/** A namespace of objects of one class, by name; `hibernate` rebuilds one on its state. */
export class FakeNamespace {
  readonly states = new Map<string, FakeState>();
  env: unknown = {};
  readonly #make: Make;

  constructor(make: Make) {
    this.#make = make;
  }

  idFromName(name: string): string {
    return name;
  }

  get(name: string) {
    return {
      fetch: (url: string, init?: RequestInit) => this.object(name).fetch(new Request(url, init)),
    };
  }

  object(name: string): LiveObject {
    let state = this.states.get(name);
    if (!state) {
      state = new FakeState();
      this.states.set(name, state);
    }
    state.object ??= this.#make(state as unknown as DurableObjectState, this.env);
    return state.object;
  }

  /** Drops the object's memory; its sockets and storage stay. */
  hibernate(name: string): LiveObject {
    const state = this.states.get(name);
    if (!state) throw new Error(`no object ${name}`);
    state.object = undefined;
    return this.object(name);
  }

  asNamespace(): DurableObjectNamespace {
    return this as unknown as DurableObjectNamespace;
  }
}
