/**
 * What the sockets of a swarm's failed calls were doing (#870). A call that throws `other side
 * closed` or `ECONNRESET` says that the server closed the socket, not why. workerd closes a
 * connection 5 s after its last answer; Node's `fetch` reuses one for about 4 s, so a call sent on
 * an idle socket while the runtime stalls can meet that close and never run. Such a call failed on
 * a `reused` socket, 5,000 ms or more after the socket's last answer. A `fresh` socket, or a
 * shorter time, is another cause: the server refused or dropped the call.
 *
 * It reads the diagnostics channels Node's own `fetch` (undici) publishes, and changes no call.
 */
import { subscribe, unsubscribe } from "node:diagnostics_channel";

export interface FailedSockets {
  /** Calls that failed before they were sent (no connection). */
  unsent: number;
  /** Calls that failed on a socket that had answered nothing yet. */
  fresh: number;
  /** Calls that failed on a socket that had answered before. */
  reused: number;
  /** For the `reused` ones, from the socket's last answer to the failure. */
  sinceLastAnswerMs?: { min: number; max: number };
  /** The longest time in which no call of the swarm was answered: a stall of the runtime or runner. */
  longestSilenceMs: number;
}

interface Message {
  request: object & { path?: string };
  socket?: object;
}

// Kept for the whole process: a swarm reuses the sockets of the runs before it.
const sockets = new WeakMap<object, object>();
const answered = new WeakMap<object, number>();
subscribe("undici:client:sendHeaders", (message) => {
  const { request, socket } = message as Message;
  if (socket) sockets.set(request, socket);
});
subscribe("undici:request:trailers", (message) => {
  const socket = sockets.get((message as Message).request);
  if (socket) answered.set(socket, performance.now());
});

export class SocketWatch {
  readonly #matches: (path: string) => boolean;
  readonly #since: number[] = [];
  #unsent = 0;
  #fresh = 0;
  #lastAnswer = performance.now();
  #silence = 0;

  /** Watches the calls whose path `matches`, until `stop()`. */
  constructor(matches: (path: string) => boolean) {
    this.#matches = matches;
    subscribe("undici:request:trailers", this.#done);
    subscribe("undici:request:error", this.#failed);
  }

  readonly #done = (message: unknown) => {
    if (this.#matches((message as Message).request.path ?? "")) this.#answer(performance.now());
  };

  readonly #failed = (message: unknown) => {
    const { request } = message as Message;
    if (!this.#matches(request.path ?? "")) return;
    const socket = sockets.get(request);
    const last = socket && answered.get(socket);
    if (!socket) this.#unsent++;
    else if (last === undefined) this.#fresh++;
    else this.#since.push(performance.now() - last);
  };

  #answer(now: number): void {
    this.#silence = Math.max(this.#silence, now - this.#lastAnswer);
    this.#lastAnswer = now;
  }

  /** Stops watching; what the failed calls' sockets were, or undefined when none failed. */
  stop(): FailedSockets | undefined {
    unsubscribe("undici:request:trailers", this.#done);
    unsubscribe("undici:request:error", this.#failed);
    const reused = this.#since.length;
    if (this.#unsent + this.#fresh + reused === 0) return undefined;
    return {
      unsent: this.#unsent,
      fresh: this.#fresh,
      reused,
      ...(reused
        ? {
            sinceLastAnswerMs: {
              min: Math.round(Math.min(...this.#since)),
              max: Math.round(Math.max(...this.#since)),
            },
          }
        : {}),
      longestSilenceMs: Math.round(this.#silence),
    };
  }
}
