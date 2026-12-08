/**
 * How the phase B swarm reaches the swarm Worker (`worker.ts`): over HTTP and WebSockets on
 * Miniflare and the workerd cluster (`httpTarget`), or in process in a unit test. Calls spread
 * over the instances that are up; a handoff takes one down and the callers move to the others.
 */

export interface SwarmSocket {
  send(text: string): void;
  close(): void;
  onMessage(fn: (text: string) => void): void;
  onClose(fn: () => void): void;
}

export interface SwarmTarget {
  /** The instances that answer now, by index. */
  up(): number[];
  fetch(via: number, path: string, init?: RequestInit): Promise<Response>;
  socket(via: number, path: string): Promise<SwarmSocket>;
}

/** What the swarm needs of a WebSocket (the runtime's own, or a test's fake). */
export interface SocketLike {
  send(text: string): void;
  close(code?: number): void;
  addEventListener(type: string, fn: (event: { data?: unknown }) => void): void;
}

/** A WebSocket as the swarm uses it. */
export function wrapSocket(ws: SocketLike): SwarmSocket {
  return {
    send: (text) => {
      try {
        ws.send(text);
      } catch {
        // closed meanwhile: the close handler rejoins
      }
    },
    close: () => {
      try {
        ws.close(1000);
      } catch {
        // already closed
      }
    },
    onMessage: (fn) => ws.addEventListener("message", (e) => fn(String(e.data))),
    onClose: (fn) => ws.addEventListener("close", () => fn()),
  };
}

/** Instances at `urls` (one on Miniflare, two on the cluster); `down`/`back` for a handoff. */
export class HttpTarget implements SwarmTarget {
  readonly #urls: string[];
  readonly #down = new Set<number>();

  constructor(urls: string[]) {
    this.#urls = urls;
  }

  up(): number[] {
    const up = this.#urls.map((_, i) => i).filter((i) => !this.#down.has(i));
    return up.length ? up : [0];
  }

  down(i: number): void {
    this.#down.add(i);
  }

  back(i: number): void {
    this.#down.delete(i);
  }

  fetch(via: number, path: string, init?: RequestInit): Promise<Response> {
    return fetch(`${this.#urls[via] ?? this.#urls[0]}${path}`, init);
  }

  socket(via: number, path: string): Promise<SwarmSocket> {
    const url = `${this.#urls[via] ?? this.#urls[0]}${path}`.replace(/^http/, "ws");
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      ws.addEventListener("open", () => resolve(wrapSocket(ws as unknown as SocketLike)), {
        once: true,
      });
      ws.addEventListener("error", () => reject(new Error(`socket ${path}`)), { once: true });
    });
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

/** A seeded generator (the same as the phase 0 driver's), so a run's choices replay. */
export function seeded(seed: number): () => number {
  let s = Math.max(1, Math.floor(seed)) % 2147483647;
  return () => {
    s = (s * 48271) % 2147483647;
    return s / 2147483647;
  };
}

export interface Answer<T> {
  status: number;
  body: T | undefined;
  ms: number;
  /** How many times it was sent (more than once after a failure in flight). */
  attempts: number;
}

/**
 * POSTs JSON through the instance `via`, retrying a failed request (a network error or a 503,
 * as when a handoff moves the room) on the instances that are up, for up to `budgetMs`. The
 * request carries its `requestId`, so a retry is answered as the first one was.
 */
export interface Post {
  via: number;
  path: string;
  payload: unknown;
  budgetMs?: number;
}

export async function postJson<T>(t: SwarmTarget, post: Post): Promise<Answer<T>> {
  const { path, budgetMs = 60_000 } = post;
  let via = post.via;
  const began = performance.now();
  const body = JSON.stringify(post.payload);
  for (let attempt = 0; ; attempt++) {
    const up = t.up();
    const at = up.includes(via) ? via : (up[attempt % up.length] ?? 0);
    try {
      const res = await t.fetch(at, path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      });
      if (res.status !== 503) {
        const parsed = (await res.json().catch(() => undefined)) as T | undefined;
        return {
          status: res.status,
          body: parsed,
          ms: performance.now() - began,
          attempts: attempt + 1,
        };
      }
      await res.body?.cancel();
    } catch {
      // the instance went away: try again, on another one if it is down
    }
    if (performance.now() - began > budgetMs)
      return { status: 0, body: undefined, ms: performance.now() - began, attempts: attempt + 1 };
    via = up[(attempt + 1) % up.length] ?? via;
    await sleep(Math.min(2_000, 100 * 2 ** Math.min(attempt, 5)));
  }
}

export async function getJson<T>(t: SwarmTarget, path: string): Promise<T> {
  const via = t.up()[0] ?? 0;
  const res = await t.fetch(via, path);
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return (await res.json()) as T;
}
