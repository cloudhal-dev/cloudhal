/**
 * RFC-0058 §2 and §10 per connection (phase A5), shared by the Durable Objects and the Node rooms:
 * single-use join tokens, the 15-minute rejoin, and the client frame rate. Pure; `now` is passed.
 */
import { CLIENT_FRAMES_PER_SECOND } from "./limits.ts";

/** A join token is good for this long after it is minted. */
export const JOIN_TOKEN_TTL_MS = 60_000;
/** A connection rejoins this long after it joined, so revoked access ends within the window. */
export const JOIN_TTL_MS = 15 * 60_000;
/** The room says `notice {code: "rejoin"}` this long before a connection's join ends. */
export const REJOIN_NOTICE_MS = 60_000;
/**
 * The editor schema the server speaks. A join token carries the client's; a different one is told
 * `notice {code: "reload"}`. Bumped with the frames a client may send and, from phase D, with the
 * body editor's schema (`@cloudhal/core-ts/body-doc`).
 */
export const EDITOR_SCHEMA_FINGERPRINT = "live-a.1";
/** Windows in a row over the frame rate after which a connection is closed (1008). */
export const FRAME_STRIKES = 3;

/** Join tokens already used, until they expire (one object's or process's memory). */
export class ReplayCache {
  readonly #used = new Map<string, number>();
  readonly #max: number;

  constructor(max = 10_000) {
    this.#max = max;
  }

  /** Takes `jti` (valid until `exp`); false when it was taken already. */
  take(jti: string, exp: number, now: number): boolean {
    const known = this.#used.get(jti);
    if (known !== undefined && known > now) return false;
    if (this.#used.size >= this.#max) this.#prune(now);
    this.#used.set(jti, exp);
    return true;
  }

  #prune(now: number): void {
    for (const [jti, exp] of this.#used) if (exp <= now) this.#used.delete(jti);
    // Still full of live tokens: forget the oldest half (each was bound and expires within 60 s).
    if (this.#used.size >= this.#max) {
      let drop = Math.ceil(this.#used.size / 2);
      for (const jti of this.#used.keys()) {
        if (drop-- <= 0) break;
        this.#used.delete(jti);
      }
    }
  }
}

/** What a connection's next frame may do. */
export type FrameVerdict =
  | { kind: "ok" }
  /** Over the rate: drop the frame; `notify` once per window with `notice slow_down`. */
  | { kind: "slow_down"; retryAfterMs: number; notify: boolean }
  /** Over the rate for `FRAME_STRIKES` windows in a row: close with 1008. */
  | { kind: "close" };

/** §10's client frame limit for one connection: `CLIENT_FRAMES_PER_SECOND` per one-second window. */
export class FrameRate {
  #windowStart = Number.NEGATIVE_INFINITY;
  #count = 0;
  #strikes = 0;
  #overThisWindow = false;

  admit(now: number): FrameVerdict {
    if (now - this.#windowStart >= 1_000) {
      // A window over the limit followed directly by this one keeps the strikes; a calm one clears.
      const calm = !this.#overThisWindow || now - this.#windowStart >= 2_000;
      if (calm) this.#strikes = 0;
      this.#windowStart = now;
      this.#count = 0;
      this.#overThisWindow = false;
    }
    this.#count++;
    if (this.#count <= CLIENT_FRAMES_PER_SECOND) return { kind: "ok" };
    const notify = !this.#overThisWindow;
    if (notify) {
      this.#overThisWindow = true;
      this.#strikes++;
    }
    if (this.#strikes >= FRAME_STRIKES) return { kind: "close" };
    return { kind: "slow_down", retryAfterMs: this.#windowStart + 1_000 - now, notify };
  }
}

/** What a connection's join clock asks for at `now`. */
export function joinDue(
  until: number | undefined,
  noticed: boolean,
  now: number,
): "none" | "notice" | "close" {
  if (until === undefined) return "none";
  if (now >= until) return "close";
  if (!noticed && now >= until - REJOIN_NOTICE_MS) return "notice";
  return "none";
}

/** When a connection's join clock next asks for something. */
export function joinWake(until: number | undefined, noticed: boolean): number | undefined {
  if (until === undefined) return undefined;
  return noticed ? until : until - REJOIN_NOTICE_MS;
}
