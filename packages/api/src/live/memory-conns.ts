/**
 * What the in-process rooms (`memory-rooms.ts`) keep per connection, and their timer: the same
 * rules as the Durable Objects' `ConnGuard` (RFC-0058 §2, §10), on peers instead of hibernatable
 * sockets. Worker-safe (no Node imports), though only Node runs it.
 */
import type { LiveActor, LiveNoticeFrame } from "@cloudhal/core-contracts";
import type { LiveAccess, LiveOwnGrant, LiveRole } from "@cloudhal/core-ts/live";
import { type FrameRate, type FrameVerdict, joinDue, joinWake } from "@cloudhal/core-ts/live";
import { isOwnRefusal } from "@cloudhal/mcp-server/live-room";

/** A connection's far end: a WebSocket or a server-sent events stream. */
export interface LivePeer {
  /** False when the peer is gone (the frame is dropped). */
  send(text: string): boolean;
  close(code: number, reason: string): void;
}

export interface MemoryConn {
  readonly peer: LivePeer;
  readonly actor: LiveActor;
  readonly actorId: string;
  readonly access: LiveAccess;
  /** Phase B: the person's role and whether the site was at `coordination` at the join. */
  readonly role?: LiveRole | undefined;
  readonly coordination: boolean;
  /** Phase C4b: the person holds `forms:write`. */
  readonly formsWrite: boolean;
  /** Phase D3: the site was at `bodies` at the join (body steps go through the room). */
  readonly bodies: boolean;
  /** #619: edit access only because the article is theirs; every write is checked against it. */
  readonly own?: LiveOwnGrant | undefined;
  readonly until: number;
  noticed: boolean;
  readonly rate: FrameRate;
}

export const noticeText = (code: string, extra: Partial<LiveNoticeFrame> = {}): string =>
  JSON.stringify({ schemaVersion: 1, kind: "notice", code, ...extra } satisfies LiveNoticeFrame);

/**
 * The sender's reply to a write, if any. An own refusal (#619) is followed by `notice rejoin`
 * and a 1012 close (`leave` drops the connection first), so the next join is judged again.
 */
export function replyTo(
  conn: MemoryConn,
  reply: { kind: string; code?: string } | undefined,
  leave: () => void,
): void {
  if (!reply) return;
  conn.peer.send(JSON.stringify(reply));
  if (!isOwnRefusal(reply)) return;
  conn.peer.send(noticeText("rejoin"));
  leave();
  conn.peer.close(1012, "rejoin");
}

/** The rate check for one client frame: the notice once per window, the close (1008) at the end. */
export function admitFrame(conn: MemoryConn, now: number): FrameVerdict {
  const verdict = conn.rate.admit(now);
  if (verdict.kind === "slow_down" && verdict.notify)
    conn.peer.send(noticeText("slow_down", { retryAfterMs: verdict.retryAfterMs }));
  if (verdict.kind === "close") conn.peer.close(1008, "slow_down");
  return verdict;
}

/**
 * The join clocks at `now`: `notice rejoin` a minute before a join ends, a 1012 close when it
 * ends. Returns the closed connections (removed from `conns`) and the next time a clock asks.
 */
export function applyRejoins(
  conns: Map<string, MemoryConn>,
  now: number,
): { closed: string[]; wake: number | undefined } {
  const closed: string[] = [];
  let wake: number | undefined;
  for (const [connId, conn] of conns) {
    const due = joinDue(conn.until, conn.noticed, now);
    if (due === "close") {
      conns.delete(connId);
      conn.peer.close(1012, "rejoin");
      closed.push(connId);
      continue;
    }
    if (due === "notice") {
      conn.noticed = true;
      conn.peer.send(noticeText("rejoin"));
    }
    wake = earliest(wake, joinWake(conn.until, conn.noticed));
  }
  return { closed, wake };
}

export function earliest(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.min(a, b);
}

/** One timer that runs `run` at the earliest time asked for (never keeping the process alive). */
export class Wakeup {
  readonly #run: () => void;
  readonly #now: () => number;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #at = Number.POSITIVE_INFINITY;

  constructor(run: () => void, now: () => number) {
    this.#run = run;
    this.#now = now;
  }

  at(when: number | undefined): void {
    if (when === undefined) return;
    if (this.#timer !== undefined && this.#at <= when) return;
    this.stop();
    this.#at = when;
    this.#timer = setTimeout(
      () => {
        this.#timer = undefined;
        this.#at = Number.POSITIVE_INFINITY;
        this.#run();
      },
      Math.max(0, when - this.#now()),
    );
    (this.#timer as { unref?: () => void }).unref?.();
  }

  stop(): void {
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#at = Number.POSITIVE_INFINITY;
  }
}

/** A peer and the server-sent events stream reading it (`LiveStream`). */
export function streamPeer(
  conn: string,
  hooks: { ping: () => void; gone: () => void },
): {
  peer: LivePeer;
  stream: {
    conn: string;
    onText(l: (t: string) => void): void;
    onClose(l: () => void): void;
    ping(): void;
    close(): void;
  };
} {
  const queue: string[] = [];
  let onText: ((text: string) => void) | undefined;
  let onClose: (() => void) | undefined;
  let closed = false;
  const end = () => {
    if (closed) return;
    closed = true;
    onClose?.();
  };
  return {
    peer: {
      send(text) {
        if (closed) return false;
        if (onText) onText(text);
        else queue.push(text);
        return true;
      },
      close: end,
    },
    stream: {
      conn,
      onText(listener) {
        onText = listener;
        for (const text of queue.splice(0)) listener(text);
      },
      onClose(listener) {
        onClose = listener;
        if (closed) listener();
      },
      ping: () => {
        if (!closed) hooks.ping();
      },
      close() {
        if (closed) return;
        closed = true;
        hooks.gone();
      },
    },
  };
}
