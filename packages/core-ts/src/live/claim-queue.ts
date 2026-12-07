/**
 * The claim queue of one node (RFC-0058 §6a.4): requests that overlapped someone's claim and
 * chose to wait. One FIFO list for the node; "per scope" falls out of overlap, since a request
 * only ever waits behind earlier requests whose scope overlaps its own (of other actors). So
 * requests on different scopes never wait for each other, and on one scope they are granted
 * in the order they came.
 */
import type { LiveActor, LiveClaim, LiveLocator } from "@cloudhal/core-contracts";
import { scopesOverlap } from "./scopes.ts";

export interface Waiter {
  /** The `clm_` id the claim gets when it is granted. */
  id: string;
  actor: LiveActor;
  scope: LiveLocator[];
  intent: string;
  mode: LiveClaim["mode"];
  fence: LiveClaim["fence"];
  workItem?: string;
  ttlMs: number;
  /** A queued request expires too, unless its actor stays active or renews it. */
  expires: number;
}

/** A queued request as `get_activity` shows it. */
export interface WaitingClaim {
  claimId: string;
  actor: LiveActor;
  scope: LiveLocator[];
  intent: string;
  /** 1 for the next in line on its scope. */
  position: number;
}

export class ClaimQueue {
  /** Oldest first. */
  #waiters: Waiter[] = [];

  get size(): number {
    return this.#waiters.length;
  }

  find(id: string): Waiter | undefined {
    return this.#waiters.find((w) => w.id === id);
  }

  /** Every request, oldest first (copies: what the room saves). */
  all(): Waiter[] {
    return this.#waiters.map((w) => ({ ...w }));
  }

  /** Puts saved requests back, in their order (a fresh queue only). */
  restore(waiters: readonly Waiter[]): void {
    if (this.#waiters.length > 0) throw new Error("restore needs an empty queue");
    this.#waiters = waiters.map((w) => ({ ...w }));
  }

  push(waiter: Waiter): void {
    this.#waiters.push(waiter);
  }

  /** Removes and returns the requests `match` picks. */
  removeWhere(match: (w: Waiter) => boolean): Waiter[] {
    const gone = this.#waiters.filter(match);
    if (gone.length) this.#waiters = this.#waiters.filter((w) => !match(w));
    return gone;
  }

  /** Other actors' requests overlapping `scope`, among `among` (the whole queue by default). */
  blocking(
    actorId: string | undefined,
    scope: readonly LiveLocator[],
    among: readonly Waiter[] = this.#waiters,
  ): Waiter[] {
    return among.filter((w) => w.actor.id !== actorId && scopesOverlap(w.scope, scope));
  }

  /** Every request overlapping `scope`, whoever made it (the cap of §10 counts these). */
  lengthOn(scope: readonly LiveLocator[]): number {
    return this.#waiters.filter((w) => scopesOverlap(w.scope, scope)).length;
  }

  countOf(actorId: string): number {
    return this.#waiters.filter((w) => w.actor.id === actorId).length;
  }

  /** The actor was active: its requests live another TTL. */
  touch(actorId: string, now: number): void {
    for (const w of this.#waiters) if (w.actor.id === actorId) w.expires = now + w.ttlMs;
  }

  nextExpiry(): number | undefined {
    let next: number | undefined;
    for (const w of this.#waiters) if (next === undefined || w.expires < next) next = w.expires;
    return next;
  }

  /**
   * Walks the queue oldest first and hands `grant` every request that neither a claim
   * (`claimed`) nor an earlier overlapping request of another actor stands before. Granted
   * requests leave the queue; `grant` runs before the next request is looked at, so a claim it
   * makes blocks the requests behind it.
   */
  drain(claimed: (w: Waiter) => boolean, grant: (w: Waiter) => void): void {
    const left: Waiter[] = [];
    for (const w of this.#waiters) {
      if (claimed(w) || this.blocking(w.actor.id, w.scope, left).length > 0) left.push(w);
      else grant(w);
    }
    this.#waiters = left;
  }

  /** The queue as `get_activity` shows it. */
  list(): WaitingClaim[] {
    return this.#waiters.map((w, i) => ({
      claimId: w.id,
      actor: w.actor,
      scope: w.scope,
      intent: w.intent,
      position: this.blocking(w.actor.id, w.scope, this.#waiters.slice(0, i)).length + 1,
    }));
  }
}
