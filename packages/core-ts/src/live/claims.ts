/**
 * A node's claims (RFC-0058 §6, §6a.4), without a runtime: the room keeps one `ClaimBook` next to
 * its `PresenceRoom` and decides with it who works where.
 *
 * - Overlap is checked when a claim is made (`scopes.ts`), never at write time. Claims that do
 *   not overlap never wait for each other; an overlapping request gets `claim_conflict` with the
 *   holders and the nearest free scopes, or with `wait` joins the scope's FIFO queue.
 * - A claim lives `ttlSec` (≤ 900) after its last activity, renewed by the holder's ops
 *   (`touch`) or `renew`, and expires otherwise (`claim_expired`).
 * - Queued claims are granted in order per scope: a waiter is granted once no other actor's
 *   claim and no earlier overlapping waiter stands in its way (`claim_granted`).
 * - Exclusive claims refuse other actors' room operations on the scope (`check`, `claimed`).
 * - People win: a person's steps in an agent's claim end that part of it (`preempt`); an editor
 *   or above can take over any claim but a person's is never an agent's to take (`takeover`).
 *
 * Pure and Worker-safe; `now` is injected. The runtime flushes `claimDelta` frames with the room's
 * `seq`, delivers `takeNotices()` and wakes at `nextWake()`.
 */
import type {
  LiveActor,
  LiveClaim,
  LiveClaimDeltaFrame,
  LiveIssue,
  LiveLocator,
} from "@cloudhal/core-contracts";
import { newId } from "../ids.ts";
import { ClaimQueue, type Waiter, type WaitingClaim } from "./claim-queue.ts";
import {
  type ClaimProblem,
  exclusiveProblem,
  type LiveRole,
  shapeProblem,
  takeoverProblem,
  validTtl,
} from "./claim-rules.ts";
import {
  type ClaimBookOptions,
  type ClaimEndReason,
  type ClaimEvent,
  type ClaimRequest,
  type ClaimResult,
  conflictOf,
  type ExclusiveCheck,
  issueOf,
  partsOf,
  type RenewResult,
  type SavedClaims,
  type TakeoverResult,
} from "./claim-types.ts";
import { IdDeltas } from "./id-deltas.ts";
import { CLAIM_QUEUE_CAP, CLAIM_RENEW_SHOWN_MS, CLAIMS_PER_ACTOR, FRAME_ITEMS } from "./limits.ts";
import { type AddressedNotice, nonEmpty } from "./notices.ts";
import { blockLocator, overlaps, sameNode, scopeOf, scopesOverlap } from "./scopes.ts";

interface Held {
  claim: LiveClaim;
  expires: number;
  ttlMs: number;
  /** The `expiresAt` clients were last sent. */
  shown: number;
}

const iso = (ms: number): string => new Date(ms).toISOString();

export class ClaimBook {
  readonly #here: Pick<LiveLocator, "siteId" | "node">;
  readonly #now: () => number;
  readonly #newId: () => string;
  readonly #fence: ((scope: readonly LiveLocator[]) => LiveClaim["fence"]) | undefined;
  readonly #held = new Map<string, Held>();
  readonly #queue = new ClaimQueue();
  readonly #deltas = new IdDeltas<LiveClaim>();
  #notices: AddressedNotice[] = [];
  readonly #listeners: ((event: ClaimEvent) => void)[] = [];

  constructor(options: ClaimBookOptions) {
    this.#here = { siteId: options.siteId, node: { kind: options.node.kind, id: options.node.id } };
    this.#now = options.now;
    this.#newId = options.newId ?? (() => newId("clm", 20));
    this.#fence = options.fence;
  }

  /** Hears every grant and every end (the work plan follows its items' claims). */
  listen(listener: (event: ClaimEvent) => void): void {
    this.#listeners.push(listener);
  }

  /** Makes a claim, queues it, or answers why not. */
  claim(req: ClaimRequest): ClaimResult {
    const now = this.#tick();
    const problem =
      shapeProblem(this.#here, req.scope, req.intent, req.ttlSec) ??
      (req.mode === "exclusive" ? exclusiveProblem(req.actor, req.role, req.scope) : undefined);
    if (problem) return { status: "refused", problem };
    if (this.#countOf(req.actor.id) >= CLAIMS_PER_ACTOR)
      return { status: "refused", problem: "too_many_claims" };
    const scope = req.scope.map((at) => ({ ...at }));
    const claims = this.#blockingClaims(req.actor.id, scope);
    const waiters = this.#queue.blocking(req.actor.id, scope);
    if (claims.length === 0 && waiters.length === 0) {
      const claim = this.#make({ ...req, scope }, this.#newId(), req.fence, now);
      return { status: "granted", claim };
    }
    const conflict = conflictOf({
      wanted: scope,
      claims: claims.map((h) => h.claim),
      waiters,
      candidates: req.candidates ?? [],
      isFree: (at) => this.isFree(at, req.actor.id),
    });
    if (!req.wait) return conflict;
    if (this.#queue.lengthOn(scope) >= CLAIM_QUEUE_CAP)
      return { status: "refused", problem: "queue_full" };
    const waiter: Waiter = {
      id: this.#newId(),
      actor: req.actor,
      scope,
      intent: req.intent,
      mode: req.mode,
      fence: req.fence,
      ttlMs: req.ttlSec * 1000,
      expires: now + req.ttlSec * 1000,
    };
    if (req.workItem !== undefined) waiter.workItem = req.workItem;
    this.#queue.push(waiter);
    const position = waiters.length + 1;
    return { status: "queued", claimId: waiter.id, position, holders: conflict.holders };
  }

  /** Renews one's own claim (or queued request) by `renew`; `ttlSec` replaces its TTL. */
  renew(claimId: string, actorId: string, ttlSec?: number): RenewResult {
    const now = this.#tick();
    if (ttlSec !== undefined && !validTtl(ttlSec))
      return { status: "refused", problem: "invalid_claim" };
    const held = this.#held.get(claimId);
    const waiter = this.#queue.find(claimId);
    const owner = held?.claim.actor.id ?? waiter?.actor.id;
    if (owner === undefined) return { status: "refused", problem: "not_found" };
    if (owner !== actorId) return { status: "refused", problem: "not_holder" };
    if (held) {
      if (ttlSec !== undefined) held.ttlMs = ttlSec * 1000;
      this.#extend(held, now, true);
      return { status: "renewed", claim: held.claim };
    }
    const w = waiter as Waiter;
    if (ttlSec !== undefined) w.ttlMs = ttlSec * 1000;
    w.expires = now + w.ttlMs;
    return { status: "queued", claimId, expiresAt: iso(w.expires) };
  }

  /** The actor did something on the node (an op, a presence frame): its claims renew. */
  touch(actorId: string): void {
    const now = this.#tick();
    for (const held of this.#held.values())
      if (held.claim.actor.id === actorId) this.#extend(held, now, false);
    this.#queue.touch(actorId, now);
  }

  /** Ends one's own claim, or leaves the queue. */
  release(claimId: string, actorId: string): true | ClaimProblem {
    this.#tick();
    const held = this.#held.get(claimId);
    if (held) {
      if (held.claim.actor.id !== actorId) return "not_holder";
      this.#end(held, "released");
      this.#grantWaiters();
      return true;
    }
    const waiter = this.#queue.find(claimId);
    if (!waiter) return "not_found";
    if (waiter.actor.id !== actorId) return "not_holder";
    this.#queue.removeWhere((w) => w === waiter);
    this.#grantWaiters();
    return true;
  }

  /**
   * Ends a claim or queued request whoever holds it: the work plan's cancel, or the room. A
   * work item's claim ended this way reports `why`.
   */
  close(claimId: string, why: ClaimEndReason = "closed"): boolean {
    this.#tick();
    const held = this.#held.get(claimId);
    if (held) this.#end(held, why);
    else if (this.#queue.removeWhere((w) => w.id === claimId).length === 0) return false;
    this.#grantWaiters();
    return true;
  }

  /**
   * An editor or above takes over a claim (§6): it ends (with the holder's other claims that
   * overlap it), and the taker holds the same scope, exclusive only if the taker may hold one.
   * The runtime checkpoints the holder's unflushed work before calling this, and tells the
   * holder and its principal (`ended[0].actor`).
   */
  takeover(claimId: string, by: LiveActor, role?: LiveRole, ttlSec?: number): TakeoverResult {
    const now = this.#tick();
    const held = this.#held.get(claimId);
    if (!held) return { status: "refused", problem: "not_found" };
    const old = held.claim;
    const problem =
      (old.actor.id === by.id ? "invalid_claim" : undefined) ??
      (ttlSec !== undefined && !validTtl(ttlSec) ? "invalid_claim" : undefined) ??
      takeoverProblem(old, by, role);
    if (problem) return { status: "refused", problem };
    if (this.#countOf(by.id) >= CLAIMS_PER_ACTOR)
      return { status: "refused", problem: "too_many_claims" };
    const mode =
      old.mode === "exclusive" && !exclusiveProblem(by, role, old.scope) ? "exclusive" : "soft";
    // The holder's own claims overlapping the scope are the same work: they end with it.
    const ended = [...this.#held.values()].filter(
      (h) =>
        h === held ||
        (h.claim.actor.id === old.actor.id && scopesOverlap(h.claim.scope, old.scope)),
    );
    for (const h of ended) this.#end(h, "taken_over");
    const request: Omit<ClaimRequest, "fence"> = {
      actor: by,
      scope: old.scope,
      intent: old.intent,
      mode,
      ttlSec: ttlSec ?? held.ttlMs / 1000,
    };
    if (old.workItem !== undefined) request.workItem = old.workItem;
    const fence = this.#fence?.(old.scope) ?? old.fence;
    const claim = this.#make(request, this.#newId(), fence, now);
    this.#grantWaiters();
    return { status: "taken", claim, ended: ended.map((h) => h.claim) };
  }

  /**
   * A person's steps touched `blocks` (§6 Preemption): every agent claim covering one of them
   * loses the locators that cover them at once, and ends when nothing is left. Each agent gets a
   * `preempted` notice with the blocks and `by`. Returns the claims affected.
   */
  preempt(by: LiveActor, blocks: readonly string[]): string[] {
    this.#tick();
    if (by.kind !== "human" || blocks.length === 0) return [];
    const touched = blocks.map((block) => blockLocator(this.#here, block));
    const affected: string[] = [];
    for (const held of [...this.#held.values()]) {
      const claim = held.claim;
      if (claim.actor.kind !== "agent") continue;
      const hit = blocks.filter((_, i) =>
        claim.scope.some((at) => overlaps(at, touched[i] as LiveLocator)),
      );
      if (hit.length === 0) continue;
      affected.push(claim.id);
      this.#notify(claim.actor.id, {
        code: "preempted",
        claimId: claim.id,
        blocks: nonEmpty([...new Set(hit)].slice(0, 1000)),
        by,
      });
      const kept = claim.scope.filter((at) => !touched.some((b) => overlaps(at, b)));
      if (kept.length === 0) this.#end(held, "preempted");
      else {
        held.claim = { ...claim, scope: scopeOf(kept) };
        this.#upsert(held);
      }
    }
    if (affected.length) this.#grantWaiters();
    return affected;
  }

  /** Stop (§6): every claim and queued request of these runs ends. Returns the claims ended. */
  endRuns(runIds: Iterable<string>): LiveClaim[] {
    this.#tick();
    const runs = new Set(runIds);
    const inRun = (actor: LiveActor) => actor.runId !== undefined && runs.has(actor.runId);
    const ended: LiveClaim[] = [];
    for (const held of [...this.#held.values()]) {
      if (!inRun(held.claim.actor)) continue;
      ended.push(held.claim);
      this.#end(held, "stopped");
    }
    this.#queue.removeWhere((w) => inRun(w.actor));
    this.#grantWaiters();
    return ended;
  }

  /** Does an exclusive claim of someone else refuse this actor's operation on `targets`? */
  check(actorId: string, targets: readonly LiveLocator[]): ExclusiveCheck {
    this.#tick();
    const issues: LiveIssue[] = [];
    for (const held of this.#held.values()) {
      const c = held.claim;
      if (c.mode !== "exclusive" || c.actor.id === actorId || !scopesOverlap(c.scope, targets))
        continue;
      issues.push(issueOf({ code: "claimed", wanted: targets, ...partsOf(c) }));
    }
    return issues.length
      ? { ok: false, code: "claimed", issues: issues.slice(0, 100) }
      : { ok: true };
  }

  /** True when no other actor's claim or queued request covers `at` (as of the last call). */
  isFree(at: LiveLocator, actorId?: string): boolean {
    const scope = [at];
    return (
      this.#blockingClaims(actorId, scope).length === 0 &&
      this.#queue.blocking(actorId, scope).length === 0
    );
  }

  /** The free ones among the node's scopes (`get_activity`'s `free`, §6b.4). */
  free(candidates: readonly LiveLocator[], actorId?: string): LiveLocator[] {
    this.#tick();
    return candidates.filter((at) => this.isFree(at, actorId));
  }

  /** How many requests wait on anything overlapping `scope`. */
  queueLength(scope: readonly LiveLocator[]): number {
    this.#tick();
    return this.#queue.lengthOn(scope);
  }

  /** Open claims, oldest first. */
  claims(): LiveClaim[] {
    this.#tick();
    return [...this.#held.values()].map((h) => h.claim);
  }

  get(claimId: string): LiveClaim | undefined {
    this.#tick();
    return this.#held.get(claimId)?.claim;
  }

  /** Queued requests in order, each with its position on its scope. */
  waiting(): WaitingClaim[] {
    this.#tick();
    return this.#queue.list();
  }

  /** Applies expiry at `now` and returns the `claimDelta` frames to send, `seq` from the room. */
  flush(nextSeq: () => number): LiveClaimDeltaFrame[] {
    this.#tick();
    return this.#deltas.flush(FRAME_ITEMS).map((batch) => ({
      schemaVersion: 1,
      kind: "claimDelta",
      seq: nextSeq(),
      upsert: batch.upsert,
      remove: batch.remove,
    }));
  }

  /** Notices for actors since the last call (`preempted`, `claim_granted`, `claim_expired`). */
  takeNotices(): AddressedNotice[] {
    this.#tick();
    const out = this.#notices;
    this.#notices = [];
    return out;
  }

  /** When a claim or queued request expires next. */
  nextWake(): number | undefined {
    let next: number | undefined;
    for (const h of this.#held.values())
      if (next === undefined || h.expires < next) next = h.expires;
    const queued = this.#queue.nextExpiry();
    return queued !== undefined && (next === undefined || queued < next) ? queued : next;
  }

  /** What the room saves (§2: claims live in the room's storage; lost ones simply expire). */
  save(): SavedClaims {
    return {
      held: [...this.#held.values()].map((h) => ({
        claim: h.claim,
        expires: h.expires,
        ttlMs: h.ttlMs,
      })),
      queue: this.#queue.all(),
      notices: [...this.#notices],
    };
  }

  /**
   * Rebuilds a fresh book from `save()`. Nothing is sent and listeners hear nothing (clients and
   * the work plan saw it all); claims that lapsed meanwhile expire on the next call, as usual.
   * Claims of another node are dropped.
   */
  restore(saved: SavedClaims): void {
    if (this.#held.size > 0 || this.#queue.size > 0) throw new Error("restore needs a fresh book");
    const here = (scope: readonly LiveLocator[]) =>
      scope.every((at) => sameNode(at, { ...this.#here }));
    for (const h of saved.held) {
      if (!here(h.claim.scope)) continue;
      this.#held.set(h.claim.id, { ...h, shown: h.expires });
    }
    this.#queue.restore(saved.queue.filter((w) => here(w.scope)));
    this.#notices = [...saved.notices];
  }

  /** Applies expiry due now (and grants what it frees); every other call does this first. */
  tick(): void {
    this.#tick();
  }

  /** Expires what is due and grants what that frees. */
  #tick(): number {
    const now = this.#now();
    let changed = false;
    for (const held of [...this.#held.values()]) {
      if (held.expires > now) continue;
      this.#notify(held.claim.actor.id, { code: "claim_expired", claimId: held.claim.id });
      this.#end(held, "expired");
      changed = true;
    }
    for (const w of this.#queue.removeWhere((w) => w.expires <= now)) {
      this.#notify(w.actor.id, { code: "claim_expired", claimId: w.id });
      changed = true;
    }
    if (changed) this.#grantWaiters(now);
    return now;
  }

  /** Grants every queued request nothing stands before any more, oldest first (§6a.4). */
  #grantWaiters(now = this.#now()): void {
    this.#queue.drain(
      (w) => this.#blockingClaims(w.actor.id, w.scope).length > 0,
      (w) => {
        const request: Omit<ClaimRequest, "fence"> = {
          actor: w.actor,
          scope: w.scope,
          intent: w.intent,
          mode: w.mode,
          ttlSec: w.ttlMs / 1000,
        };
        if (w.workItem !== undefined) request.workItem = w.workItem;
        this.#make(request, w.id, this.#fence?.(w.scope) ?? w.fence, now);
        this.#notify(w.actor.id, { code: "claim_granted", claimId: w.id });
      },
    );
  }

  #make(
    req: Omit<ClaimRequest, "fence">,
    id: string,
    fence: LiveClaim["fence"],
    now: number,
  ): LiveClaim {
    const ttlMs = req.ttlSec * 1000;
    const claim: LiveClaim = {
      id,
      actor: req.actor,
      scope: scopeOf(req.scope),
      intent: req.intent,
      mode: req.mode,
      expiresAt: iso(now + ttlMs),
      fence: structuredClone(fence),
    };
    if (req.workItem !== undefined) claim.workItem = req.workItem;
    const held: Held = { claim, expires: now + ttlMs, ttlMs, shown: now + ttlMs };
    this.#held.set(id, held);
    this.#upsert(held);
    this.#emit({ type: "granted", claim });
    return claim;
  }

  /** Moves the expiry; clients hear of it when `always` or once it moved far enough. */
  #extend(held: Held, now: number, always: boolean): void {
    held.expires = now + held.ttlMs;
    const step = Math.min(CLAIM_RENEW_SHOWN_MS, held.ttlMs / 4);
    if (!always && held.expires - held.shown < step) return;
    held.shown = held.expires;
    held.claim = { ...held.claim, expiresAt: iso(held.expires) };
    this.#upsert(held);
  }

  #end(held: Held, why: ClaimEndReason): void {
    if (this.#held.get(held.claim.id) !== held) return;
    this.#held.delete(held.claim.id);
    this.#deltas.remove(held.claim.id);
    this.#emit({ type: "ended", claim: held.claim, why });
  }

  #upsert(held: Held): void {
    const id = held.claim.id;
    this.#deltas.upsert(id, () => this.#held.get(id)?.claim);
  }

  #notify(actorId: string, notice: AddressedNotice["notice"]): void {
    this.#notices.push({ actorId, notice });
  }

  #emit(event: ClaimEvent): void {
    for (const listener of this.#listeners) listener(event);
  }

  /** Open claims and queued requests of an actor (§10: 5 per node). */
  #countOf(actorId: string): number {
    let n = 0;
    for (const h of this.#held.values()) if (h.claim.actor.id === actorId) n++;
    return n + this.#queue.countOf(actorId);
  }

  #blockingClaims(actorId: string | undefined, scope: readonly LiveLocator[]): Held[] {
    return [...this.#held.values()].filter(
      (h) => h.claim.actor.id !== actorId && scopesOverlap(h.claim.scope, scope),
    );
  }
}
