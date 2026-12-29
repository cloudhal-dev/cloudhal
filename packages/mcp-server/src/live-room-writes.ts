/**
 * Room-sequenced writes (RFC-0058 §4, §6a.3, §9), the part every runtime's room runs: the node's
 * op log, the per-op checks, durability and the checkpoints. The Durable Object and Node's
 * in-process rooms each keep one per node and give it storage and a clock.
 *
 * - **One ordered log.** Calls are applied one at a time, in arrival order. Each runs the tool
 *   itself (`edit_body`, `patch_draft`, `update_entry`) against the room's node, as its writer
 *   (`RoomWriteRequest.writer`): the tool's own checks and the store writer's dry run
 *   (`roomToolStore`), so `ifHash` meets the room's current block hashes and §4's write checks run
 *   per op under the op's actor. A refused call leaves no trace in the log.
 * - **Duplicates.** A `requestId` seen before answers what it answered (§9); the same actor's
 *   identical call within a minute is refused (`OpLog.duplicate`), as a stale `ifHash` is.
 * - **Durability.** `log`: the log is written to room storage every 250 ms, and a call is answered
 *   once its op is in a written batch (`pending: true`, the last committed `rev`); the room commits
 *   on the checkpoint clock (`checkpointDue`). `commit`: every flush is a checkpoint, so a call is
 *   answered once its op is in the store (Node, whose only storage that outlives the process is
 *   the store itself).
 * - **Checkpoints.** The log is written first (store before save), then the node goes to the store
 *   with one CAS carrying every op since the last checkpoint, `keepIndex` (the ids and provenance
 *   the ops gave blocks) and one audit row per op (`node_kind`, `node_id`, `seq`, actor, run,
 *   `channel`) anchored on the new hash in the same batch. The store's writer runs its checks once
 *   more as a backstop (`live-room-checkpoint.ts`; after an hour of refusals, a live body's
 *   recovery revision, D3b). A conflict (an outside write) reloads the node, says `changed` by
 *   its writer (#702) and applies the log again; an op that no longer applies is dropped (audited).
 * - **Rebuilt from storage.** A room evicted or crashed keeps its written log: on the next call or
 *   tick it loads the node from the store, finds whether its last checkpoint landed (its audit
 *   rows), and applies the rest again. Ops mint their ids from the log's salt and their `seq`
 *   (`seededIds`), so ids agents were told stay the same. That holds for `patch_draft` too: its
 *   section and component ids are the agent's own (in the ops), and the only ids it mints (new
 *   body blocks of a rich-text section) come from the store's `newId`, which is the seeded one.
 *   A room with no log loads from the store.
 * - **Snapshots** (§4): one when a session segment starts (the first write, before it: the state
 *   to roll back to, carried as `snapshot` in replies) and one when it ends (10 minutes without a
 *   write, after the last checkpoint).
 * - **Landings** (§6, B4b, C3): a write is planned, then judged (`Lander`, `live-landing.ts`).
 *   Applied, it enters the log; filed as a proposal or on the run's branch (`live-room-filing.ts`),
 *   it never does, so a replay never files it again; held back (a field write), it is refused.
 *   The room's `desk` keeps the budgets and run tallies, reset when the segment ends.
 * - **Two queues** (§6a.7): people's writes run before agents' whenever both wait (`FairQueue`).
 * - **Refused saves**: ops dropped by a replay, and a checkpoint the store refuses, are told to
 *   their actors (`notify`, `save_refused`).
 * - **Fields** (§4, phase C4a, `live-room-fields.ts`): the node's `FieldRegister` beside the held
 *   node; people's `fieldSet` (`setField`) and agents' field changes go through it, out as
 *   `fieldDelta` once durable (`takeFields`; a `log` runtime writes the log first, `flushFields`).
 * - **Pages** (§4, phase C4b, `live-room-pages.ts`, `live-room-patches.ts`): a page room's draft
 *   is one `PageSequencer` versioned by this log's `seq`. People's patches and whole-page saves
 *   (`pages`) and agents' `patch_draft` (its `patchPage` is the sequencer's,
 *   `ToolContext.pagePatcher`) are rebased on it and go out as `pagePatched` once durable.
 * - **Outside writes** (§5, C5, `live-room-external.ts`): told by the store (`external`); the room's
 *   own store has no observer (`withoutLiveObserver`), so its checkpoints are never an echo.
 * - **Bodies** (§4, D3, `live-room-body.ts`): an entry's body people edit live (`body`); its steps
 *   enter this log as `body_steps` ops, and on `commit` a log of only those follows the clock. An
 *   agent's `edit_body` there becomes steps too (D4), logged with its batch (`LoggedOp.body`).
 */
import type {
  Actor,
  LiveActor,
  LiveFieldChange,
  LiveFieldPath,
  LiveProposalFiledNotice,
} from "@cloudhal/core-contracts";
import {
  ConflictError,
  canonicalJson,
  SiteGraphStore,
  type SnapshotHeader,
  type SnapshotInput,
  sha256Hex,
  withoutLiveObserver,
} from "@cloudhal/core-ts";
import {
  BODY_STEPS_OP,
  CHECKPOINT_RETRY_MS,
  checkpointDue,
  checkpointWake,
  FairQueue,
  FIELD_SET_OP,
  LandingDesk,
  type LoggedOp,
  OPLOG_FLUSH_MS,
  OpLog,
  type OpLogMeta,
  PAGE_PATCH_OP,
  type RoomWriteAnswer,
  type RoomWriteRequest,
  SEGMENT_QUIET_MS,
  seededIds,
} from "@cloudhal/core-ts/live";
import type { PagePatchResult } from "@cloudhal/core-ts/surfaces";
import type { SqlDriver } from "@cloudhal/storage";
import type { ToolContext } from "./common.ts";
import type { Lander, Verdict } from "./live-landing.ts";
import { auditDropped } from "./live-room-audit.ts";
import {
  type BodyHost,
  bodyOnly,
  liveBodyRefusal,
  pendingWeight,
  RoomBody,
} from "./live-room-body.ts";
import { storeCheckpoint } from "./live-room-checkpoint.ts";
import { type ExternalHost, RoomExternal } from "./live-room-external.ts";
import { fieldSetOp, RoomFields, withHeldFields } from "./live-room-fields.ts";
import { RoomFiling } from "./live-room-filing.ts";
import { type HeldNode, RoomGraph, roomOpContext } from "./live-room-graph.ts";
import { actorsOf, appliedAnswer, landed, loadHeld, remember, seqBase } from "./live-room-load.ts";
import { ownRefusal } from "./live-room-own.ts";
import { RoomPages } from "./live-room-pages.ts";
import { type PatchHost, RoomPatches } from "./live-room-patches.ts";
import { refused, tellRefused } from "./live-room-refusals.ts";
import { OPENING, SegmentSnapshots } from "./live-room-segment.ts";
import { roomTool } from "./live-room-tools.ts";
import { RoomWaiters } from "./live-room-waiters.ts";
import type {
  FieldSetAnswer,
  FieldSetRequest,
  RoomWritesOptions,
} from "./live-room-writes-options.ts";

type Applied = { status: "applied"; seq: number; result: Record<string, unknown> };
type Refused = Extract<RoomWriteAnswer, { status: "refused" }>;
type Proposed = Extract<RoomWriteAnswer, { status: "proposed" }>;
/** What one op's run of its tool came to: applied (`logged` enters the log), or judged elsewhere. */
type Executed = { result: Record<string, unknown>; verdict?: Verdict; logged?: LoggedOp["body"] };

const newSalt = () => crypto.randomUUID().replaceAll("-", "").slice(0, 16);

export class RoomWrites {
  /** Budgets and run tallies for the landing decision (§6, §6a.7). */
  readonly desk: LandingDesk;
  readonly #o: RoomWritesOptions;
  readonly #now: () => number;
  readonly #plain: SiteGraphStore;
  readonly #sql: SqlDriver;
  readonly #graph: RoomGraph;
  readonly #log = new OpLog();
  readonly #answers = new Map<string, Promise<RoomWriteAnswer>>();
  readonly #waiters = new RoomWaiters();
  readonly #queue = new FairQueue();
  readonly #snapshots: SegmentSnapshots;
  /** A page room's draft: people's patches and saves, and the `pagePatched` frames (C4b). */
  readonly pages: RoomPatches;
  /** Writes outside the room, and their `changed` frames (§5, C5). */
  readonly external: RoomExternal;
  /** An entry's body while people edit it live (§4, D3, `live-room-body.ts`). */
  readonly body: RoomBody;
  readonly #filing: RoomFiling;
  /** Ops up to this one were told their checkpoint was refused. */
  #refusedThrough = 0;
  #held: HeldNode | undefined;
  #stored: HeldNode | undefined; // as the store held it at the last load or checkpoint (§5)
  #working: HeldNode | undefined;
  #ids: (prefix: string) => string = seededIds(newSalt());
  #salt = newSalt();
  #firstPendingAt: number | undefined;
  #lastWriteAt: number | undefined;
  #flushAt: number | undefined;
  #retryAt: number | undefined;
  #segment = false;
  /** See `OpLogMeta.base`. */
  #base: number | undefined;
  /** A checkpoint in flight when the room stopped (from its storage), until it is resolved. */
  #inflight: number | undefined;
  /** The checkpoint in flight now (ops up to this one), kept in every meta written meanwhile. */
  #checkpointing: number | undefined;
  /** The node's live fields, opened with the node (§4, C4a). */
  #fields: RoomFields | undefined;
  /** A page's draft and its sequencer, opened with the node (§4, C4b). */
  #pages: RoomPages | undefined;
  /** A REST save waits for a checkpoint: the next tick makes one. */
  #checkpointAsked = false;

  constructor(options: RoomWritesOptions) {
    this.#o = options;
    this.#now = options.now ?? Date.now;
    this.desk = new LandingDesk({ now: this.#now });
    const store = withoutLiveObserver(options.store);
    this.#plain = new SiteGraphStore(store);
    this.#snapshots = new SegmentSnapshots(this.#plain, () =>
      this.#o.storage.save([], this.#meta()),
    );
    this.#sql = store.sql;
    this.#graph = new RoomGraph(
      { ...store, idGen: (p) => this.#ids(p) },
      () => this.#working ?? this.#held,
    );
    const kept = options.storage.load();
    if (kept) {
      this.#log.restore(kept.meta, kept.entries);
      this.#salt = kept.meta.salt ?? this.#salt;
      this.#snapshots.restore(kept.meta.snapshotId);
      this.#base = kept.meta.base;
      this.#inflight = kept.meta.inflight?.through;
      if (this.#log.size > 0) {
        this.#firstPendingAt = this.#now();
        this.#lastWriteAt = this.#now();
        this.#segment = true;
        // Loaded at the first tick: tabs that stayed see the kept field values at once (C4a).
        this.#flushAt = this.#now();
      }
    }
    this.pages = new RoomPatches(this.#patchHost());
    this.external = new RoomExternal(this.#externalHost());
    this.body = new RoomBody(this.#bodyHost());
    this.body.recovery.restore(kept?.meta.recovery);
    this.#filing = new RoomFiling({
      now: () => this.#now(),
      seed: (ids) => {
        this.#ids = ids;
      },
      salt: () => this.#salt,
      context: (op) => this.#opContext(op, this.#held as HeldNode),
      filed: () => this.#o.fieldsReady?.(),
    });
    this.#wakeNext();
  }

  /** Ops waiting for a checkpoint. */
  get pending(): number {
    return this.#log.size;
  }

  /** When anyone last wrote here (ms); a room stays live 10 minutes after (§6a.3). */
  get lastWriteAt(): number | undefined {
    return this.#lastWriteAt;
  }

  /** True when the room keeps nothing of its writes: no op, no open segment. */
  get idle(): boolean {
    return this.#log.size === 0 && !this.#segment && this.#waiters.size === 0;
  }

  /** The answer to a request this room took before, if it still remembers it (§9). */
  answered(requestId: string): Promise<RoomWriteAnswer> | undefined {
    return this.#answers.get(requestId);
  }

  /** Actors whose ops wait for a checkpoint. */
  pendingActors(): LiveActor[] {
    return actorsOf(this.#log.pending());
  }

  /**
   * One write call (see the module comment), judged by `lander` once planned (without one it
   * applies). Refusals are answers; never throws for them.
   */
  write(request: RoomWriteRequest, lander?: Lander): Promise<RoomWriteAnswer> {
    const seen = this.#answers.get(request.requestId);
    if (seen) return seen;
    const lane = request.actor.kind === "human" ? "people" : "agents";
    const answer = this.#enqueue(() => this.#apply(request, lander), lane).then(async (applied) => {
      if (applied.status !== "applied") return applied;
      await this.#durable(applied.seq);
      return appliedAnswer(applied, this.#log.checkpointedSeq, this.#held);
    });
    remember(this.#answers, request.requestId, answer);
    // A failure that is no answer (the store unreachable) may be tried again with the same id.
    answer.catch(() => this.#answers.delete(request.requestId));
    return answer;
  }

  /**
   * A person's `fieldSet` (§4, phase C4a) in people's lane: judged and applied by the register,
   * then logged. Nothing waits for storage but the node's first load; the `fieldDelta` goes out
   * with a later batch, once the op is durable (`takeFields`).
   */
  setField(request: FieldSetRequest): Promise<FieldSetAnswer> {
    return this.#enqueue(() => this.#setField(request), "people");
  }

  /**
   * Field changes whose ops are durable, one per field with its last value, then the fields a
   * checkpoint saved since the last call (`notice {code: "saved"}`).
   */
  takeFields(): { changes: LiveFieldChange[]; saved: LiveFieldPath[] } {
    return this.#fields?.take(this.#durableSeq()) ?? { changes: [], saved: [] };
  }

  /** Page proposals filed since the last batch (#627, `proposalFrames`). */
  takeFiled(): LiveProposalFiledNotice[] {
    return this.#filing.take();
  }

  /** The room's durable field values that differ from the store's (for a `welcome`, §4's rejoin). */
  unsavedFields(): LiveFieldChange[] {
    return this.#fields?.unsaved(this.#durableSeq()) ?? [];
  }

  /**
   * A `log` runtime about to send a batch: writes the unflushed ops when field changes or page
   * patches wait on them, so the batch carrying their `fieldDelta` and `pagePatched` goes out
   * behind the write (a Durable Object's output gate holds it until the write is confirmed).
   */
  flushFields(): void {
    const waiting = this.#fields?.undurable || this.#pages?.undurable || this.body.waiting;
    if (this.#o.durability === "log" && waiting) this.#flush();
  }

  /** The node as the room holds it, loaded first, from people's lane (#619's own checks). */
  held(): Promise<HeldNode> {
    return this.#enqueue(() => this.#ensureLoaded().then(() => this.#held as HeldNode), "people");
  }

  /** Loads the node now (a page room's `welcome` then carries its version). Never throws. */
  async ready(): Promise<void> {
    await this.#enqueue(() => this.#ensureLoaded(), "people").catch(() => undefined);
  }

  /** When `tick` should run next, if anything is due. */
  nextWake(): number | undefined {
    const at: number[] = [];
    if (this.#checkpointAsked) at.push(this.#now());
    if (this.#flushAt !== undefined) at.push(this.#flushAt);
    if (this.#clocked()) {
      const cp = checkpointWake(this.#clock());
      if (cp !== undefined) at.push(cp);
    }
    if (this.#segment && this.#log.size === 0 && this.#lastWriteAt !== undefined)
      at.push(this.#lastWriteAt + SEGMENT_QUIET_MS);
    return at.length ? Math.min(...at) : undefined;
  }

  /** Flushes, checkpoints and ends the segment when due. Never throws. */
  async tick(): Promise<void> {
    // Judged in the queue: a write being applied now may set the next flush.
    await this.#enqueue(async () => {
      const due = this.nextWake();
      if (due !== undefined && due <= this.#now()) await this.#tickNow();
    }).catch((e) =>
      this.#o.log?.(`live room ${this.#o.node.kind} ${this.#o.node.id}: ${String(e)}`),
    );
    this.#wakeNext();
  }

  /** Runs `work` after what waits before it (people's first): the log has one order. */
  #enqueue<T>(work: () => Promise<T>, lane: "people" | "agents" = "agents"): Promise<T> {
    return this.#queue.run(lane, work);
  }

  async #setField(request: FieldSetRequest): Promise<FieldSetAnswer> {
    try {
      await this.#ensureLoaded();
    } catch (e) {
      return { status: "unavailable", message: e instanceof Error ? e.message : String(e) };
    }
    const own = await ownRefusal(request.own, request.actor.id, this.#held);
    if (own) return { status: "not_own", code: own };
    const fields = this.#fields as RoomFields;
    const now = this.#now();
    const result = await fields.register.set({ ...request, now });
    if (result.status !== "applied") return result;
    this.#held = withHeldFields(this.#held as HeldNode, { [request.field]: request.value });
    const entry = this.#log.append(fieldSetOp(request, result.change.hash, now));
    fields.applied(entry.seq, [result.change]);
    this.pages.fieldSet(entry.seq, request.actor);
    this.#wrote(now);
    return result;
  }

  /** The room's state as people's patches read and change it (`live-room-patches.ts`). */
  #patchHost(): PatchHost {
    return {
      siteId: this.#o.siteId,
      plain: this.#plain,
      graph: this.#graph,
      now: () => this.#now(),
      held: () => this.#held,
      setHeld: (node) => {
        this.#held = node;
      },
      pages: () => this.#pages,
      fields: () => this.#fields as RoomFields,
      log: () => ({ seq: this.#log.seq, size: this.#log.size }),
      append: (op) => {
        const entry = this.#log.append(op);
        this.#wrote(op.at);
        return entry.seq;
      },
      ensureLoaded: () => this.#ensureLoaded(),
      snapshot: (siteId, input) => this.#segmentSnapshot(siteId, input),
      enqueue: (work) => this.#enqueue(work, "people"),
      durableSeq: () => this.#durableSeq(),
      stored: (seq) => {
        const held = this.#held;
        if (seq <= this.#log.checkpointedSeq && held?.kind === "page")
          return Promise.resolve(held.node);
        this.#checkpointAsked = true;
        const wait = this.#waiters.stored(seq);
        this.#wakeNext();
        return wait;
      },
    };
  }

  /** The room's state as an outside write reads and changes it (`live-room-external.ts`). */
  #externalHost(): ExternalHost {
    return {
      siteId: this.#o.siteId,
      node: this.#o.node,
      now: () => this.#now(),
      held: () => this.#held,
      stored: () => this.#stored,
      load: () => this.#load(),
      log: () => ({ rev: this.#log.rev, size: this.#log.size }),
      reapply: (node, actor) => this.#reapply(node, actor),
      fields: () => this.#fields,
      pages: () => this.#pages,
      skip: () => this.#log.skip(),
      saveMeta: () => this.#o.storage.save([], this.#meta()),
      checkpoint: () => this.#checkpointNow(),
      enqueue: (work) => this.#enqueue(work, "people"),
      bodyTouched: (next) => this.body.touchedBy(next),
    };
  }

  /** The room's state as its live body reads and changes it (`live-room-body.ts`). */
  #bodyHost(): BodyHost {
    return {
      siteId: this.#o.siteId,
      store: this.#plain,
      storage: this.#o.storage,
      now: () => this.#now(),
      held: () => this.#held,
      pending: () => this.#log.size,
      append: (op) => this.#wrote(this.#log.append(op).at),
      enqueue: (work) => this.#enqueue(work, "people"),
      ensureLoaded: () => this.#ensureLoaded(),
      checkpoint: () => this.#checkpointNow(),
      framesReady: () => this.#o.fieldsReady?.(),
      log: (line) => this.#o.log?.(line),
    };
  }

  /** A checkpoint now, from inside the queue; the calls it covers are answered. */
  async #checkpointNow(): Promise<void> {
    await this.#checkpoint();
    this.#release();
    this.#wakeNext();
  }

  /** An op entered the log at `now`: the segment, the flush and the checkpoint clocks. */
  #wrote(now: number): void {
    this.#lastWriteAt = now;
    this.#firstPendingAt ??= now;
    this.#segment = true;
    this.#flushAt ??= now + OPLOG_FLUSH_MS;
    this.#wakeNext();
  }

  async #apply(request: RoomWriteRequest, lander?: Lander): Promise<Applied | Proposed | Refused> {
    try {
      await this.#ensureLoaded();
    } catch (e) {
      return refused(e);
    }
    const now = this.#now();
    const digest = await sha256Hex(
      canonicalJson({ actor: request.actor.id, tool: request.tool, args: request.args }),
    );
    const repeated = this.#filing.repeated(
      digest,
      this.#log.duplicate(request.actor.id, digest, now),
    );
    if (repeated) return repeated;
    const op: Omit<LoggedOp, "seq"> = {
      at: now,
      requestId: request.requestId,
      digest,
      actor: request.actor,
      writer: request.writer,
      client: request.client,
      ...(request.touch?.run ? { run: request.touch.run } : {}),
      tool: request.tool,
      args: request.args,
      formsWrite: request.formsWrite,
    };
    let executed: Executed;
    try {
      executed = await this.#execute(op, this.#log.seq + 1, false, lander);
    } catch (e) {
      return refused(e);
    }
    const { result, verdict, logged } = executed;
    if (verdict && verdict.route !== "apply") return this.#filing.land(op, verdict, digest);
    const entry = this.#log.append(logged ? { ...op, body: logged } : op);
    this.#wrote(now);
    return { status: "applied", seq: entry.seq, result };
  }

  /** The tool context an op runs in: the room's node through `roomToolStore`, as its writer. */
  #opContext(op: Omit<LoggedOp, "seq">, held: HeldNode): ToolContext {
    return roomOpContext(this.#graph, op, {
      held: () => this.#working ?? held,
      wrote: (next) => {
        this.#working = next;
      },
      snapshot: (siteId, input) => this.#segmentSnapshot(siteId, input),
      formsWrite: op.formsWrite,
    });
  }

  /** Runs one op's tool against the room's node; the node changes only when it succeeds. */
  async #execute(
    op: Omit<LoggedOp, "seq">,
    seq: number,
    replay: boolean,
    lander?: Lander,
  ): Promise<Executed> {
    if (op.tool === FIELD_SET_OP) {
      await this.#replayField(op, seq);
      return { result: {} };
    }
    if (op.tool === PAGE_PATCH_OP) {
      await this.pages.replay(op, seq);
      return { result: {} };
    }
    if (op.tool === BODY_STEPS_OP || op.body) {
      this.body.replay(op);
      return { result: {} };
    }
    const held = this.#held as HeldNode;
    const args = { ...op.args };
    // C4b: on a page, the version of the draft the agent read (its base for the rebase).
    const pages = held.kind === "page" ? this.#pages : undefined;
    const version = replay ? pages?.sequencer.rev : pages?.versionFor(op.actor.id, args.rev);
    // The room's own checkpoints move `rev` under its writers; ops are fenced by `ifHash` and the
    // tool's checks against the room's node (§6a.3). An op applied again is rebased the same way.
    const rev = args.rev;
    if (
      typeof rev === "number" &&
      (replay || (rev >= (this.#base ?? held.node.rev) && rev <= held.node.rev))
    )
      args.rev = held.node.rev;
    this.#ids = seededIds(`${this.#salt}:${seq}`);
    this.#working = undefined;
    if (!replay && op.tool === "edit_body" && held.kind === "entry" && this.body.live) {
      const ctx = this.#opContext(op, held);
      return this.body.agentEdit({ op, args, held, ctx, lander, newId: this.#ids });
    }
    let patched: PagePatchResult | undefined;
    const patcher = pages?.agentPatcher(version ?? pages.sequencer.rev, (r) => {
      patched = r;
    });
    const ctx = { ...this.#opContext(op, held), ...(patcher ? { pagePatcher: patcher } : {}) };
    try {
      const result = (await roomTool(op.tool).handler(args, ctx)) as Record<string, unknown>;
      const planned = this.#working;
      const live = planned && !replay && this.body.live && liveBodyRefusal(held, planned);
      if (live) throw live;
      // A replayed op was judged when it first arrived: it applies again, never lands elsewhere.
      const verdict = planned && lander && !replay ? lander(held, planned) : undefined;
      if (planned && (!verdict || verdict.route === "apply")) {
        await (this.#fields as RoomFields).agentWrite({
          op,
          seq,
          replay,
          before: held,
          after: planned,
        });
        this.pages.landed(op, { seq, replay, before: held, after: planned, patched });
        this.#held = planned;
      }
      return verdict ? { result, verdict } : { result };
    } finally {
      this.#working = undefined;
    }
  }

  /** A logged `field_set` applied again (a restart, an outside write): unjudged, still checked. */
  async #replayField(op: Omit<LoggedOp, "seq">, seq: number): Promise<void> {
    const values = await (this.#fields as RoomFields).replay(op, seq);
    this.#held = withHeldFields(this.#held as HeldNode, values);
    this.pages.fieldSet(seq, op.actor);
  }

  /**
   * The node's fields, opened (or, on a reload, reopened) over `node` as stored; a page's draft
   * too, at `version` (the log's `seq` of the stored state).
   */
  async #openFields(node: HeldNode, version: number): Promise<void> {
    if (this.#fields) await this.#fields.reload(this.#plain, node);
    else this.#fields = await RoomFields.open(this.#plain, node);
    if (node.kind === "page")
      this.#pages = await RoomPages.open(this.#plain, node.node, version, this.#pages);
  }

  /** The node from the store; with a kept log, the log applied again on top. */
  async #ensureLoaded(): Promise<void> {
    if (this.#held) return;
    const node = await this.#load();
    const kept = this.#log.pending();
    if (kept.length === 0) {
      const seq = await seqBase(this.#sql, this.#o);
      this.#log.start(node.node.rev, seq);
      await this.#openFields(node, this.#log.seq);
      this.#held = node;
      this.#stored = node;
      this.#base = node.node.rev;
      return;
    }
    const inflight = this.#inflight;
    if (
      inflight !== undefined &&
      node.node.rev !== this.#log.rev &&
      (await landed(this.#sql, this.#o, inflight))
    )
      this.#log.checkpointed(inflight, node.node.rev);
    this.#inflight = undefined;
    await this.#reapply(node);
    // Tabs that stayed through the restart see the values the log kept.
    this.#fields?.announce(this.#durableSeq());
    this.#o.fieldsReady?.();
  }

  #load(): Promise<HeldNode> {
    return loadHeld(this.#plain, this.#o);
  }

  /** `node` from the store, with every logged op applied again in order; failures dropped. */
  async #reapply(node: HeldNode, actor?: Actor): Promise<void> {
    await this.#openFields(node, this.#log.checkpointedSeq);
    this.#held = node;
    this.#stored = node;
    this.#base = node.node.rev;
    this.#log.rebased(node.node.rev);
    const failed = new Set<number>();
    for (const op of this.#log.pending()) {
      try {
        await this.#execute(op, op.seq, true);
      } catch (e) {
        failed.add(op.seq);
        await auditDropped(this.#sql, this.#o, op, e).catch(() => undefined);
      }
    }
    if (failed.size > 0) {
      this.#tellRefused(
        this.#log.pending().filter((op) => failed.has(op.seq)),
        true,
      );
      this.#log.drop(failed);
      this.#pages?.dropped(failed);
    }
    this.#pages?.replayed();
    await this.body.replayed();
    this.body.reload(node, actor);
    this.#o.storage.save([], this.#meta());
  }

  /** Tells each actor which of its ops were not saved (`save_refused`), once per op. */
  #tellRefused(ops: readonly LoggedOp[], dropped: boolean): void {
    const told = { dropped, through: this.#refusedThrough };
    this.#refusedThrough = tellRefused(this.#o.notify, ops, told);
  }

  #segmentSnapshot(siteId: string, input: SnapshotInput): Promise<SnapshotHeader> {
    return this.#snapshots.opening(siteId, input);
  }

  #meta(inflight = this.#checkpointing): OpLogMeta {
    return this.#log.meta({
      salt: this.#salt,
      ...(this.#base !== undefined ? { base: this.#base } : {}),
      ...(this.#snapshots.id ? { snapshotId: this.#snapshots.id } : {}),
      ...(inflight !== undefined ? { inflight: { through: inflight } } : {}),
      ...(this.body.recovery.state ? { recovery: this.body.recovery.state } : {}),
    });
  }

  /** Checkpoints follow the clock: always on `log`, on `commit` while only body steps wait. */
  #clocked(): boolean {
    return this.#o.durability === "log" || bodyOnly(this.#log.pending());
  }

  #clock() {
    return {
      now: this.#now(),
      pending: pendingWeight(this.#log.pending()),
      firstPendingAt: this.#firstPendingAt,
      lastWriteAt: this.#lastWriteAt,
      retryAt: this.#retryAt,
    };
  }

  async #tickNow(): Promise<void> {
    const now = this.#now();
    // A log kept from before a restart: load the node and apply it again, then go on.
    if (this.#log.size > 0) await this.#ensureLoaded();
    if (this.#flushAt !== undefined && this.#flushAt <= now) {
      this.#flushAt = undefined;
      if (this.#o.durability === "log") this.#flush();
      else if (!this.#clocked()) {
        await this.#checkpoint();
        if (this.#log.size > 0 && !this.#clocked())
          this.#flushAt = this.#retryAt ?? now + OPLOG_FLUSH_MS;
      }
    }
    if (this.#checkpointAsked || (this.#clocked() && checkpointDue(this.#clock()))) {
      this.#checkpointAsked = false;
      await this.#checkpoint();
    }
    this.#release();
    if (
      this.#segment &&
      this.#log.size === 0 &&
      this.#lastWriteAt !== undefined &&
      now - this.#lastWriteAt >= SEGMENT_QUIET_MS
    )
      await this.#endSegment();
  }

  /** Writes the unwritten ops to room storage; their calls may be answered. */
  #flush(): void {
    const entries = this.#log.unflushed();
    const last = entries.at(-1);
    if (!last) return;
    this.#o.storage.save(entries, this.#meta());
    this.#log.flushed(last.seq);
  }

  /** Answers the calls whose ops are durable (or, on `commit`, whose checkpoint was tried). */
  #release(): void {
    this.#waiters.released(this.#o.durability === "commit" ? this.#log.seq : this.#log.flushedSeq);
  }

  /** Ops up to this one are durable: in room storage (`log`), in the store (`commit`). */
  #durableSeq(): number {
    return this.#o.durability === "commit" ? this.#log.checkpointedSeq : this.#log.flushedSeq;
  }

  #durable(seq: number): Promise<void> {
    if (this.#o.durability === "log" && seq <= this.#log.flushedSeq) return Promise.resolve();
    if (this.#o.durability === "commit" && seq <= this.#log.checkpointedSeq)
      return Promise.resolve();
    return this.#waiters.durable(seq);
  }

  /** One CAS for every op since the last checkpoint (see the module comment). */
  async #checkpoint(): Promise<void> {
    const held = this.#held;
    const ops = this.#log.pending();
    const last = ops.at(-1);
    if (!held || !last) return;
    // A segment a person's field set or patch opened has no snapshot yet: the store still holds
    // its start.
    if (this.#snapshots.id === undefined && ops.some((op) => op.writer.actor.kind === "human"))
      await this.#segmentSnapshot(this.#o.siteId, OPENING);
    const written = this.#fields?.writing() ?? [];
    this.#checkpointing = last.seq;
    if (this.#o.durability === "log") {
      this.#flush();
      this.#o.storage.save([], this.#meta());
    }
    try {
      const at = { store: this.#plain, held, ops, body: this.body, target: this.#o };
      const saved = await storeCheckpoint(at);
      this.#checkpointing = undefined;
      this.#held = saved;
      this.#stored = saved;
      this.#log.checkpointed(last.seq, saved.node.rev);
      this.#fields?.checkpointed(last.seq, written);
      if (saved.kind === "page") this.#pages?.checkpointed(saved.node);
      this.#waiters.checkpointed(last.seq, saved.kind === "page" ? saved.node : undefined);
      this.body.checkpointed(saved);
      this.#firstPendingAt = undefined;
      this.#retryAt = undefined;
      this.#o.storage.trim(this.#meta());
      this.#o.fieldsReady?.();
    } catch (e) {
      this.#checkpointing = undefined;
      this.body.failed(!(e instanceof ConflictError), e);
      if (e instanceof ConflictError) {
        await this.external.reloaded();
        this.#o.storage.save([], this.#meta());
        this.#checkpointAsked ||= this.#waiters.size > 0;
        return;
      }
      this.#waiters.checkpointed(last.seq, undefined);
      this.#retryAt = this.#now() + CHECKPOINT_RETRY_MS;
      this.#o.storage.save([], this.#meta());
      this.#tellRefused(ops, false);
      this.#o.log?.(
        `live room ${this.#o.node.kind} ${this.#o.node.id}: checkpoint refused: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /** The segment is over: its closing snapshot, and the next write starts a new one. */
  async #endSegment(): Promise<void> {
    this.#segment = false;
    this.desk.endSegment();
    await this.#snapshots.end(this.#o.siteId);
  }

  #wakeNext(): void {
    const at = this.nextWake();
    if (at !== undefined) this.#o.wake(at);
  }
}
