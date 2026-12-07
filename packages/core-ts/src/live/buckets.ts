/**
 * Fairness and backpressure for live writes (RFC-0058 §6a.7, §10): token buckets per actor
 * (agents 5 ops/s with bursts of 20, configurable per site; people 30 ops/s with bursts of 100),
 * a per-document budget all agents on the node share, and `live.maxAgents`, the agent identities
 * one principal may run on the node at once.
 *
 * Over budget is never an error: `spend` answers a `slow_down {retryAfterMs}` notice. A run told
 * to slow down again and again inside a minute is flagged, and its writes land as a run branch
 * (`landWrite`'s `flagged`). Pure and Worker-safe; `now` is injected.
 */
import type { LiveActor } from "@cloudhal/core-contracts";
import {
  AGENT_OPS_BURST,
  AGENT_OPS_PER_SECOND,
  DOCUMENT_AGENT_OPS_BURST,
  DOCUMENT_AGENT_OPS_PER_SECOND,
  MAX_AGENTS_PER_PRINCIPAL,
  PERSON_OPS_BURST,
  PERSON_OPS_PER_SECOND,
  RETRY_AFTER_MAX_MS,
  SLOW_DOWN_STRIKES,
  SLOW_DOWN_WINDOW_MS,
} from "./limits.ts";
import type { LiveSlowDownNotice } from "./notices.ts";

export interface Rate {
  perSecond: number;
  burst: number;
}

export interface BucketsOptions {
  now: () => number;
  /** Per agent (the site's setting; default 5/s, burst 20). */
  agent?: Rate;
  /** Per person (default 30/s, burst 100). */
  person?: Rate;
  /** All agents on the node together (default 1,000/s, burst 2,000). */
  document?: Rate;
  /** `live.maxAgents` (default 50). */
  maxAgents?: number;
  /** Slow-downs inside `windowMs` that flag a run for a run branch (default 10 in 60 s). */
  strikes?: { count: number; windowMs: number };
}

export type SpendResult =
  | { ok: true }
  | {
      ok: false;
      notice: LiveSlowDownNotice /** The run keeps going over: land it as a run branch. */;
      runBranch: boolean;
    };

export type AdmitResult = { ok: true } | { ok: false; problem: "too_many_agents" };

/** A token bucket: `tokens` at time `at`, refilled at `perSecond` up to `burst`. */
class Bucket {
  readonly rate: Rate;
  tokens: number;
  at: number;

  constructor(rate: Rate, now: number) {
    this.rate = rate;
    this.tokens = rate.burst;
    this.at = now;
  }

  refill(now: number): void {
    if (now > this.at)
      this.tokens = Math.min(
        this.rate.burst,
        this.tokens + ((now - this.at) * this.rate.perSecond) / 1000,
      );
    this.at = Math.max(this.at, now);
  }

  /**
   * How long until `ops` may be spent (0: now). A call bigger than the burst passes once the
   * bucket is full and leaves it in debt, so one large write is never refused forever.
   */
  wait(ops: number): number {
    const need = Math.min(ops, this.rate.burst);
    if (this.tokens >= need) return 0;
    return Math.ceil(((need - this.tokens) * 1000) / this.rate.perSecond);
  }

  get full(): boolean {
    return this.tokens >= this.rate.burst;
  }
}

/** The key a run is flagged by: its run, or else the actor. */
export const runKey = (actor: LiveActor): string => actor.runId ?? actor.id;

/** Agents' buckets are per agent; people's per connection (§10), or per person without one. */
const bucketKey = (actor: LiveActor, connId: string | undefined): string =>
  actor.kind === "human" ? `p:${connId ?? actor.id}` : `a:${actor.id}`;

const principalKey = (actor: LiveActor): string =>
  actor.principal ? `${actor.principal.kind}:${actor.principal.id}` : `self:${actor.id}`;

export class Buckets {
  readonly #now: () => number;
  readonly #agent: Rate;
  readonly #person: Rate;
  readonly #maxAgents: number;
  readonly #strikes: { count: number; windowMs: number };
  readonly #document: Bucket;
  readonly #actors = new Map<string, Bucket>();
  readonly #slowDowns = new Map<string, number[]>();
  readonly #flagged = new Set<string>();
  /** Admitted agents by principal. */
  readonly #agents = new Map<string, Set<string>>();

  constructor(options: BucketsOptions) {
    this.#now = options.now;
    this.#agent = options.agent ?? { perSecond: AGENT_OPS_PER_SECOND, burst: AGENT_OPS_BURST };
    this.#person = options.person ?? { perSecond: PERSON_OPS_PER_SECOND, burst: PERSON_OPS_BURST };
    this.#maxAgents = options.maxAgents ?? MAX_AGENTS_PER_PRINCIPAL;
    this.#strikes = options.strikes ?? { count: SLOW_DOWN_STRIKES, windowMs: SLOW_DOWN_WINDOW_MS };
    this.#document = new Bucket(
      options.document ?? {
        perSecond: DOCUMENT_AGENT_OPS_PER_SECOND,
        burst: DOCUMENT_AGENT_OPS_BURST,
      },
      options.now(),
    );
  }

  /**
   * An actor wants to apply `ops` operations now. Agents are charged to their own bucket and
   * to the document's; people to their connection's (`connId`, §10) only, so agents never slow
   * people down.
   */
  spend(actor: LiveActor, ops = 1, connId?: string): SpendResult {
    const now = this.#now();
    const agent = actor.kind !== "human";
    const own = this.#bucket(bucketKey(actor, connId), agent, now);
    own.refill(now);
    const buckets = agent ? [own, this.#document] : [own];
    if (agent) this.#document.refill(now);
    const wait = Math.max(...buckets.map((b) => b.wait(ops)));
    if (wait === 0) {
      for (const b of buckets) b.tokens -= ops;
      return { ok: true };
    }
    const retryAfterMs = Math.min(wait, RETRY_AFTER_MAX_MS);
    return {
      ok: false,
      notice: { code: "slow_down", retryAfterMs },
      runBranch: agent && this.#strike(runKey(actor), now),
    };
  }

  /** True when this actor's run kept going over its budget (§6a.7). */
  flagged(actor: LiveActor): boolean {
    return this.#flagged.has(runKey(actor));
  }

  /**
   * An agent starts working on the node: refused past `live.maxAgents` identities for its
   * principal (`maxAgents`, the site's setting when the caller knows it). People are always
   * admitted.
   */
  admit(actor: LiveActor, maxAgents = this.#maxAgents): AdmitResult {
    if (actor.kind === "human") return { ok: true };
    const key = principalKey(actor);
    const agents = this.#agents.get(key) ?? new Set<string>();
    if (!agents.has(actor.id) && agents.size >= maxAgents)
      return { ok: false, problem: "too_many_agents" };
    agents.add(actor.id);
    this.#agents.set(key, agents);
    return { ok: true };
  }

  /**
   * The actor (or a person's connection, `connId`) left the node: its admission and, once full
   * again, its bucket go.
   */
  leave(actor: LiveActor, connId?: string): void {
    const key = principalKey(actor);
    const agents = this.#agents.get(key);
    if (agents?.delete(actor.id) && agents.size === 0) this.#agents.delete(key);
    const id = bucketKey(actor, connId);
    const bucket = this.#actors.get(id);
    if (bucket) {
      bucket.refill(this.#now());
      if (bucket.full) this.#actors.delete(id);
    }
  }

  /**
   * Keeps the admissions of the agents in `present` only (the room's presence): an agent that
   * left the node no longer counts against its principal's `live.maxAgents`.
   */
  retain(present: ReadonlySet<string>): void {
    for (const [key, agents] of this.#agents) {
      for (const id of agents) if (!present.has(id)) agents.delete(id);
      if (agents.size === 0) this.#agents.delete(key);
    }
  }

  /** A run closed or was stopped: forget its strikes and flag. */
  forgetRun(key: string): void {
    this.#slowDowns.delete(key);
    this.#flagged.delete(key);
  }

  #bucket(id: string, agent: boolean, now: number): Bucket {
    let bucket = this.#actors.get(id);
    if (!bucket) {
      bucket = new Bucket(agent ? this.#agent : this.#person, now);
      this.#actors.set(id, bucket);
    }
    return bucket;
  }

  /** Counts a slow-down; true once the run is flagged. */
  #strike(key: string, now: number): boolean {
    if (this.#flagged.has(key)) return true;
    const recent = (this.#slowDowns.get(key) ?? []).filter((t) => now - t < this.#strikes.windowMs);
    recent.push(now);
    if (recent.length >= this.#strikes.count) {
      this.#flagged.add(key);
      this.#slowDowns.delete(key);
      return true;
    }
    this.#slowDowns.set(key, recent);
    return false;
  }
}
