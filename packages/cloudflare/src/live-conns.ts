/**
 * RFC-0058 §2 and §10 per connection, for `WorkspaceRoom` and `SiteLobby` (phase A5): join tokens
 * taken once, the client frame rate (`notice slow_down`, then 1008), and the 15-minute rejoin
 * (`notice rejoin`, then 1012). The rules are `@cloudhal/core-ts/live`'s; this applies them to
 * hibernatable sockets and their attachments.
 *
 * Memory only: the token ids and rates live in the object's memory, so an object that hibernated
 * or was evicted forgets them. A token then could be used once more within its 60 s, by the same
 * signed-in person it is bound to (the Worker checks the session again), which is the limit the
 * RFC accepts; a rate starts again from zero.
 */
import type { LiveNoticeFrame } from "@cloudhal/core-contracts";
import {
  FrameRate,
  type FrameVerdict,
  JOIN_TOKEN_TTL_MS,
  joinDue,
  joinWake,
  ReplayCache,
} from "@cloudhal/core-ts/live";
import { attach, attachmentOf, closeQuietly, sendText } from "./live-sockets.ts";

const notice = (code: string, extra: Partial<LiveNoticeFrame> = {}): string =>
  JSON.stringify({ schemaVersion: 1, kind: "notice", code, ...extra } satisfies LiveNoticeFrame);

export class ConnGuard {
  readonly #rates = new Map<string, FrameRate>();
  readonly #replay = new ReplayCache();

  /** A join's token id: true the first time. A join without one is refused. */
  takeJoin(jti: string | undefined): boolean {
    if (!jti) return false;
    const now = Date.now();
    return this.#replay.take(jti, now + JOIN_TOKEN_TTL_MS, now);
  }

  /**
   * The rate check for one client frame of `connId` on `ws`. Over the rate the frame is dropped
   * and the socket told `slow_down` once per window; past the strikes it is closed (1008).
   */
  admit(ws: WebSocket, connId: string): FrameVerdict {
    let rate = this.#rates.get(connId);
    if (!rate) {
      rate = new FrameRate();
      this.#rates.set(connId, rate);
    }
    const verdict = rate.admit(Date.now());
    if (verdict.kind === "slow_down" && verdict.notify)
      sendText(ws, notice("slow_down", { retryAfterMs: verdict.retryAfterMs }));
    if (verdict.kind === "close") {
      this.#rates.delete(connId);
      closeQuietly(ws, 1008, "slow_down");
    }
    return verdict;
  }

  forget(connId: string): void {
    this.#rates.delete(connId);
  }

  /**
   * Applies the join clocks of `sockets` now: `notice rejoin` a minute before a join ends, a
   * 1012 close when it ends. Returns the closed connections and when a clock next asks.
   */
  rejoins(sockets: readonly WebSocket[]): { closed: string[]; wake: number | undefined } {
    const now = Date.now();
    const closed: string[] = [];
    let wake: number | undefined;
    for (const ws of sockets) {
      const a = attachmentOf(ws);
      if (!a) continue;
      const due = joinDue(a.until, a.noticed === true, now);
      if (due === "close") {
        closeQuietly(ws, 1012, "rejoin");
        this.forget(a.connId);
        closed.push(a.connId);
        continue;
      }
      if (due === "notice") {
        sendText(ws, notice("rejoin"));
        a.noticed = true;
        attach(ws, a);
      }
      const at = joinWake(a.until, a.noticed === true);
      if (at !== undefined && (wake === undefined || at < wake)) wake = at;
    }
    return { closed, wake };
  }
}
