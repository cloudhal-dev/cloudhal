/**
 * A room's coordination (RFC-0058 §6, §6a.4–5, phase B3), without a runtime: the node's
 * `ClaimBook` and `WorkPlan`, Stop and Take over, and where their notices go. The Durable Object
 * and the Node rooms keep one next to their `PresenceRoom`; both answer the same frames and the
 * same room API (`CoordRequest`) through it.
 *
 * - **People** claim, release, take over and stop with frames (`receive`), edit access only.
 *   Their notices go to their sockets (`flush().notices`).
 * - **Agents** (and Studio's REST calls) use the room API (`apply`). An agent has no socket, so
 *   its notices wait in a mailbox (at most 50 each, 15 minutes) and come back with its next
 *   answer.
 * - **Stop** ends the runs' claims and queued requests and remembers the runs for a day, so their
 *   later claims, plans and touches answer `run_stopped`. The server decides who may stop over the
 *   API; a `stop` frame is allowed to editors and above and to the run's principal.
 * - **Take over** ends the holder's claim; the holder and its principal get `taken_over`. The
 *   checkpoint of the holder's unflushed work comes with room-sequenced writes (B4a); until then
 *   a room holds no unflushed work.
 *
 * Pure and Worker-safe; `now` is injected. The runtime flushes with the room's `seq`, saves when
 * `takeChanged()` says so and wakes at `nextWake()`.
 */
import type {
  LiveActor,
  LiveClaim,
  LiveClaimDeltaFrame,
  LiveLocator,
  LiveNoticeFrame,
  LivePresence,
  LiveRejectedFrame,
  LiveWorkDeltaFrame,
  LiveWorkItem,
} from "@cloudhal/core-contracts";
import { isEditorOrAbove, roleOfActor } from "./claim-rules.ts";
import type { ClaimResult } from "./claim-types.ts";
import { ClaimBook } from "./claims.ts";
import type {
  CoordAnswer,
  CoordCaller,
  CoordOp,
  CoordProblem,
  CoordRequest,
  CoordResult,
  SavedCoordination,
} from "./coordination-types.ts";
import { runTree } from "./coordination-types.ts";
import type { LiveClaimClientFrame } from "./frames.ts";
import { FRAME_ITEMS, WORK_ITEMS_PER_NODE } from "./limits.ts";
import { type AddressedNotice, type LiveNotice, noticeFrame, rejectedFrame } from "./notices.ts";
import type { LiveRun } from "./runs.ts";
import type { LiveAccess } from "./signing.ts";
import { WorkPlan } from "./work-plan.ts";

/** A stopped run is remembered this long (an idle session run closes after 30 minutes). */
export const STOPPED_KEEP_MS = 24 * 60 * 60_000;
/** An agent's notice waits this long for its next call. */
export const MAILBOX_KEEP_MS = 15 * 60_000;
/** Notices kept per agent; older ones are dropped. */
export const MAILBOX_PER_ACTOR = 50;
const MAILBOX_ACTORS = 1_000;
const STOPPED_CAP = 1_000;
const PEOPLE_CAP = 5_000;
/** Answers remembered by `requestId`, so a retried request is answered once. */
const ANSWERS_KEPT = 128;

export interface CoordinationOptions {
  siteId: string;
  node: LiveLocator["node"];
  now: () => number;
  /** The room's sequence (`PresenceRoom.nextSeq`), for the frames this sends. */
  nextSeq: () => number;
  /** Mint `clm_` and `wki_` ids (tests pass counters). */
  newClaimId?: () => string;
  newItemId?: () => string;
}

/** A person's frame: who, their access and role, and whether the site is at `coordination`. */
export interface FrameSender extends CoordCaller {
  access: LiveAccess;
  coordination: boolean;
}

/** What the room knows around a frame: its runs (for Stop's cascade) and who is present. */
export interface FrameContext {
  runs: readonly LiveRun[];
  presence: readonly LivePresence[];
}

export interface CoordinationFlush {
  frames: (LiveClaimDeltaFrame | LiveWorkDeltaFrame)[];
  /** Notice frames for people's sockets, by actor id. */
  notices: { actorId: string; frame: LiveNoticeFrame }[];
}

type Handler = (req: CoordRequest) => CoordResult;

const refused = (problem: CoordProblem): CoordResult => ({ status: "refused", problem });

export class Coordination {
  readonly book: ClaimBook;
  readonly plan: WorkPlan;
  readonly #now: () => number;
  readonly #nextSeq: () => number;
  #rev = 0;
  readonly #stopped = new Map<string, { at: number; by?: LiveActor }>();
  readonly #mailbox = new Map<string, { notice: LiveNotice; at: number }[]>();
  #outbox: AddressedNotice[] = [];
  readonly #people = new Set<string>();
  readonly #answers = new Map<string, CoordAnswer>();
  #changed = false;
  readonly #ops: Record<CoordOp["op"], Handler>;

  constructor(options: CoordinationOptions) {
    this.#now = options.now;
    this.#nextSeq = options.nextSeq;
    const where = { siteId: options.siteId, node: options.node, now: options.now };
    this.book = new ClaimBook({
      ...where,
      ...(options.newClaimId ? { newId: options.newClaimId } : {}),
      fence: () => ({ rev: this.#rev }),
    });
    this.plan = new WorkPlan({
      ...where,
      book: this.book,
      ...(options.newItemId ? { newId: options.newItemId } : {}),
    });
    this.#ops = {
      claim: (r) => this.#claim(r as CoordRequest & { op: "claim" }),
      take: (r) => this.#take(r as CoordRequest & { op: "take" }),
      renew: (r) => this.#renew(r as CoordRequest & { op: "renew" }),
      release: (r) => this.#release(r as CoordRequest & { op: "release" }),
      takeover: (r) => this.#takeover(r as CoordRequest & { op: "takeover" }),
      plan: (r) => this.#planItems(r as CoordRequest & { op: "plan" }),
      update: (r) => this.#update(r as CoordRequest & { op: "update" }),
      stop: (r) => this.stop(r.actor, (r as CoordRequest & { op: "stop" }).runIds),
      preempt: (r) => this.#preempt(r as CoordRequest & { op: "preempt" }),
      view: () => this.#view(),
    };
  }

  /** One room API request (§7's tools, Studio's REST); refusals are answers, never throws. */
  apply(asked: CoordRequest): CoordAnswer {
    const seen = asked.requestId === undefined ? undefined : this.#answers.get(asked.requestId);
    if (seen) return seen;
    // Only people hold a role, whatever the server sent (§6).
    const { role: _role, ...rest } = asked;
    const role = roleOfActor(asked.actor, asked.role);
    const req = (role ? { ...rest, role } : rest) as CoordRequest;
    this.#know(req.actor);
    this.#prune();
    const result = this.#ops[req.op](req);
    this.#route();
    const answer: CoordAnswer = { ...result, notices: this.#drain(req.actor.id) };
    if (req.op !== "view") {
      this.#changed = true;
      if (req.requestId !== undefined) this.#remember(req.requestId, answer);
    }
    return answer;
  }

  /**
   * A person's claim frame (`claim`, `release`, `takeover`, `stop`): nothing when it was done
   * (the next flush carries the change), else the `rejected` frame for the sender.
   */
  receive(
    sender: FrameSender,
    frame: LiveClaimClientFrame,
    context: FrameContext,
  ): LiveRejectedFrame | undefined {
    if (!sender.coordination) return this.#rejected("coordination_off");
    if (sender.access !== "edit") return this.#rejected("view_only");
    this.touch(sender.actor);
    const role = roleOfActor(sender.actor, sender.role);
    const { role: _role, ...rest } = sender;
    const fail = this.#frame(role ? { ...rest, role } : rest, frame, context);
    this.#route();
    this.#changed = true;
    return fail;
  }

  #frame(
    sender: FrameSender,
    frame: LiveClaimClientFrame,
    context: FrameContext,
  ): LiveRejectedFrame | undefined {
    const caller = { actor: sender.actor, ...(sender.role ? { role: sender.role } : {}) };
    if (frame.kind === "stop") {
      if (!this.#mayStop(sender, frame.runId, context)) return this.#rejected("not_allowed");
      this.stop(sender.actor, runTree(frame.runId, context.runs), context.presence);
      return undefined;
    }
    const result =
      frame.kind === "claim"
        ? this.#claim({ ...caller, op: "claim", ...frame })
        : frame.kind === "release"
          ? this.#release({ ...caller, op: "release", claimId: frame.claimId })
          : this.#takeover({ ...caller, op: "takeover", claimId: frame.claimId });
    if (result.status === "conflict")
      return rejectedFrame(this.#nextSeq(), "claim_conflict", result.issues);
    if (result.status !== "refused") return undefined;
    const claimId = frame.kind === "claim" ? undefined : frame.claimId;
    return this.#rejected(result.problem, claimId);
  }

  /** Editors and above stop any run; anyone stops a run that acts for them (§6). */
  #mayStop(sender: FrameSender, runId: string, context: FrameContext): boolean {
    if (isEditorOrAbove(sender.role)) return true;
    const actors = [
      ...context.presence.map((p) => p.actor),
      ...this.book.claims().map((c) => c.actor),
    ];
    return actors.some((a) => a.runId === runId && a.principal?.id === sender.actor.id);
  }

  /**
   * Stop (§6): ends every claim and queued request of `runIds`, remembers the runs, and tells
   * their agents (`run_stopped`; those in `presence` too). Returns the claims ended.
   */
  stop(
    by: LiveActor,
    runIds: readonly string[],
    presence: readonly LivePresence[] = [],
  ): CoordResult & { status: "stopped" } {
    const now = this.#now();
    const runs = new Set(runIds);
    const queued = this.book.waiting().map((w) => w.actor);
    const ended = this.book.endRuns(runs);
    for (const runId of runs) this.#stopped.set(runId, { at: now, by });
    if (this.#stopped.size > STOPPED_CAP) this.#prune(true);
    const told = new Set<string>();
    const actors = [...ended.map((c) => c.actor), ...queued, ...presence.map((p) => p.actor)];
    for (const actor of actors) {
      const runId = actor.runId;
      if (runId === undefined || !runs.has(runId) || told.has(`${actor.id}\n${runId}`)) continue;
      told.add(`${actor.id}\n${runId}`);
      this.#notify(actor.id, { code: "run_stopped", runId, by });
    }
    this.#changed = true;
    return { status: "stopped", runIds: [...runs], ended };
  }

  /**
   * A notice from outside the claim book (B4b: the room's writes, `save_refused`): to a person's
   * sockets or an agent's mailbox, like the book's own.
   */
  tell(actorId: string, notice: LiveNotice): void {
    this.#notify(actorId, notice);
    this.#changed = true;
  }

  /** True when the run was stopped here (its claims, plans and touches answer `run_stopped`). */
  isStopped(runId: string | undefined): boolean {
    return runId !== undefined && this.#stopped.has(runId);
  }

  /** The actor did something on the node (an op, a presence frame): its claims renew. */
  touch(actor: LiveActor): void {
    this.#know(actor);
    this.book.touch(actor.id);
  }

  /** What `welcome` adds: the open claims and the work board. */
  welcome(): { claims: LiveClaim[]; workItems: LiveWorkItem[] } {
    return {
      claims: this.book.claims().slice(0, FRAME_ITEMS),
      workItems: this.plan.items().slice(0, WORK_ITEMS_PER_NODE),
    };
  }

  /** Applies expiry and returns the frames to send, `seq` from the room. */
  flush(): CoordinationFlush {
    const frames = [...this.book.flush(this.#nextSeq), ...this.plan.flush(this.#nextSeq)];
    this.#route();
    const out = this.#outbox;
    this.#outbox = [];
    if (frames.length > 0) this.#changed = true;
    return {
      frames,
      notices: out.map((n) => ({
        actorId: n.actorId,
        frame: noticeFrame(this.#nextSeq(), n.notice),
      })),
    };
  }

  /** When a claim, queued request or work item is due to change by itself. */
  nextWake(): number | undefined {
    const a = this.book.nextWake();
    const b = this.plan.nextWake();
    if (a === undefined) return b;
    return b === undefined ? a : Math.min(a, b);
  }

  /** True once since the last call when something worth saving changed. */
  takeChanged(): boolean {
    const changed = this.#changed;
    this.#changed = false;
    return changed;
  }

  /**
   * The notices waiting for an agent's next call (B4a: a room write's reply carries them, §6),
   * after expiry and the claim book's latest are routed. A person's go to their sockets instead.
   */
  noticesFor(actor: LiveActor): LiveNotice[] {
    this.#know(actor);
    this.#prune();
    this.#route();
    return this.#drain(actor.id);
  }

  /**
   * A listening agent's waiting notices (§6a.1, §6a.4: they arrive "on its next call or on its
   * stream"): taken like `noticesFor`, so the next call does not repeat them. Nothing for an
   * actor without mail, and nothing changes then.
   */
  takeMail(actorId: string): LiveNotice[] {
    this.#route();
    if (!this.#mailbox.has(actorId)) return [];
    this.#prune();
    return this.#drain(actorId);
  }

  /** True when nothing is kept: no claim, request, item, stopped run or waiting notice. */
  get empty(): boolean {
    this.#prune();
    return (
      this.book.claims().length === 0 &&
      this.book.waiting().length === 0 &&
      this.plan.items().length === 0 &&
      this.#stopped.size === 0 &&
      this.#mailbox.size === 0
    );
  }

  /** What the runtime saves in the room's storage. */
  save(): SavedCoordination {
    this.#route();
    this.#prune();
    return {
      v: 1,
      claims: this.book.save(),
      work: this.plan.save(),
      rev: this.#rev,
      stopped: [...this.#stopped].map(([runId, s]) => ({
        runId,
        at: s.at,
        ...(s.by ? { by: s.by } : {}),
      })),
      mailbox: [...this.#mailbox].flatMap(([actorId, list]) =>
        list.map((m) => ({ actorId, notice: m.notice, at: m.at })),
      ),
      people: [...this.#people],
    };
  }

  /** Rebuilds a fresh room's coordination from `save()`; what lapsed meanwhile expires next. */
  restore(saved: SavedCoordination): void {
    if (saved.v !== 1) return;
    this.book.restore(saved.claims);
    this.plan.restore(saved.work);
    this.#rev = saved.rev;
    for (const s of saved.stopped)
      this.#stopped.set(s.runId, { at: s.at, ...(s.by ? { by: s.by } : {}) });
    for (const m of saved.mailbox) this.#post(m.actorId, m.notice, m.at);
    for (const id of saved.people) this.#people.add(id);
    this.#prune();
  }

  #claim(req: CoordRequest & { op: "claim" }): CoordResult {
    if (this.isStopped(req.actor.runId)) return refused("run_stopped");
    const fence = this.#fenceOf(req.fence);
    return claimed(
      this.book.claim({
        actor: req.actor,
        ...(req.role ? { role: req.role } : {}),
        scope: req.scope,
        intent: req.intent,
        mode: req.mode,
        ttlSec: req.ttlSec,
        fence,
        ...(req.wait ? { wait: true } : {}),
        ...(req.candidates ? { candidates: req.candidates } : {}),
      }),
    );
  }

  #take(req: CoordRequest & { op: "take" }): CoordResult {
    if (this.isStopped(req.actor.runId)) return refused("run_stopped");
    return claimed(
      this.plan.take(req.workItemId, {
        actor: req.actor,
        ...(req.role ? { role: req.role } : {}),
        mode: req.mode,
        ttlSec: req.ttlSec,
        fence: this.#fenceOf(req.fence),
        ...(req.wait ? { wait: true } : {}),
        ...(req.candidates ? { candidates: req.candidates } : {}),
      }),
    );
  }

  #renew(req: CoordRequest & { op: "renew" }): CoordResult {
    if (this.isStopped(req.actor.runId)) return refused("run_stopped");
    const r = this.book.renew(req.claimId, req.actor.id, req.ttlSec);
    if (r.status === "queued")
      return { status: "waiting", claimId: r.claimId, expiresAt: r.expiresAt };
    return r;
  }

  #release(req: CoordRequest & { op: "release" }): CoordResult {
    const done = this.book.release(req.claimId, req.actor.id);
    return done === true ? { status: "released", claimId: req.claimId } : refused(done);
  }

  #takeover(req: CoordRequest & { op: "takeover" }): CoordResult {
    const r = this.book.takeover(req.claimId, req.actor, req.role, req.ttlSec);
    if (r.status === "refused") return r;
    for (const old of r.ended) {
      const notice: LiveNotice = { code: "taken_over", claimId: old.id, by: req.actor };
      this.#notify(old.actor.id, notice);
      const principal = old.actor.principal;
      if (principal?.kind === "human" && principal.id !== req.actor.id)
        this.#outbox.push({ actorId: principal.id, notice });
    }
    return { status: "taken", claim: r.claim, ended: r.ended };
  }

  /** §6: a person changed blocks outside the room; agents' claims over them end there. */
  #preempt(req: CoordRequest & { op: "preempt" }): CoordResult {
    if (req.actor.kind !== "human") return refused("not_allowed");
    return { status: "preempted", claimIds: this.book.preempt(req.actor, req.blocks) };
  }

  #planItems(req: CoordRequest & { op: "plan" }): CoordResult {
    if (this.isStopped(req.actor.runId)) return refused("run_stopped");
    return this.plan.plan(req.actor, req.items);
  }

  #update(req: CoordRequest & { op: "update" }): CoordResult {
    if (this.isStopped(req.actor.runId)) return refused("run_stopped");
    const change = {
      ...(req.state !== undefined ? { state: req.state } : {}),
      ...(req.order !== undefined ? { order: req.order } : {}),
    };
    return this.plan.update(req.workItemId, change);
  }

  #view(): CoordResult {
    return {
      status: "view",
      claims: this.book
        .claims()
        .map((claim) => ({ claim, queue: this.book.queueLength(claim.scope) })),
      waiting: this.book.waiting(),
      workItems: this.plan.items(),
      stopped: [...this.#stopped.keys()],
    };
  }

  /** The caller's fence, remembering its `rev` for claims granted later; else the last one. */
  #fenceOf(fence: LiveClaim["fence"] | undefined): LiveClaim["fence"] {
    if (!fence) return { rev: this.#rev };
    this.#rev = Math.max(this.#rev, fence.rev);
    return fence;
  }

  #rejected(problem: CoordProblem, claimId?: string): LiveRejectedFrame {
    return rejectedFrame(this.#nextSeq(), problem, [
      { code: problem, ...(claimId !== undefined ? { claimId } : {}) },
    ]);
  }

  /** Moves the claim book's notices to sockets (people) or mailboxes (agents). */
  #route(): void {
    for (const n of this.book.takeNotices()) this.#notify(n.actorId, n.notice);
  }

  #notify(actorId: string, notice: LiveNotice): void {
    if (this.#people.has(actorId)) this.#outbox.push({ actorId, notice });
    else this.#post(actorId, notice, this.#now());
  }

  #post(actorId: string, notice: LiveNotice, at: number): void {
    let list = this.#mailbox.get(actorId);
    if (!list) {
      if (this.#mailbox.size >= MAILBOX_ACTORS) this.#prune(true);
      list = [];
      this.#mailbox.set(actorId, list);
    }
    list.push({ notice, at });
    if (list.length > MAILBOX_PER_ACTOR) list.splice(0, list.length - MAILBOX_PER_ACTOR);
  }

  #drain(actorId: string): LiveNotice[] {
    const list = this.#mailbox.get(actorId);
    if (!list) return [];
    this.#mailbox.delete(actorId);
    this.#changed = true;
    return list.map((m) => m.notice);
  }

  #know(actor: LiveActor): void {
    if (actor.kind !== "human" || this.#people.has(actor.id)) return;
    if (this.#people.size >= PEOPLE_CAP) this.#people.clear();
    this.#people.add(actor.id);
  }

  #remember(requestId: string, answer: CoordAnswer): void {
    this.#answers.set(requestId, answer);
    if (this.#answers.size > ANSWERS_KEPT) {
      const oldest = this.#answers.keys().next().value;
      if (oldest !== undefined) this.#answers.delete(oldest);
    }
  }

  /** Drops stopped runs and notices past their time (`hard`: also the oldest past the caps). */
  #prune(hard = false): void {
    const now = this.#now();
    for (const [runId, s] of this.#stopped)
      if (now - s.at >= STOPPED_KEEP_MS || (hard && this.#stopped.size > STOPPED_CAP))
        this.#stopped.delete(runId);
    for (const [actorId, list] of this.#mailbox) {
      const kept = list.filter((m) => now - m.at < MAILBOX_KEEP_MS);
      if (kept.length === 0 || (hard && this.#mailbox.size >= MAILBOX_ACTORS))
        this.#mailbox.delete(actorId);
      else if (kept.length !== list.length) this.#mailbox.set(actorId, kept);
    }
  }
}

/** A claim book (or work plan) answer as a room API result. */
function claimed(r: ClaimResult | { status: "refused"; problem: CoordProblem }): CoordResult {
  return r;
}
