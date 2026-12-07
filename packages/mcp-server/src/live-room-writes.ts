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
 *   identical call within a minute is refused as a duplicate (`OpLog.duplicate`), as a stale
 *   `ifHash` refuses one.
 * - **Durability.** `log`: the log is written to room storage every 250 ms, and a call is answered
 *   once its op is in a written batch (`pending: true`, the last committed `rev`); the room commits
 *   on the checkpoint clock (`checkpointDue`). `commit`: every flush is a checkpoint, so a call is
 *   answered once its op is in the store (Node, whose only storage that outlives the process is
 *   the store itself).
 * - **Checkpoints.** The log is written first (store before save), then the node goes to the store
 *   with one CAS carrying every op since the last checkpoint, `keepIndex` (the ids and provenance
 *   the ops gave blocks) and one audit row per op (`node_kind`, `node_id`, `seq`, actor, run,
 *   `channel`) anchored on the new hash in the same batch. The store's writer runs its checks once
 *   more as a backstop. A conflict (an outside write) reloads the node and applies the log again
 *   on top; an op that no longer applies is dropped and audited as an error.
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
 * - **Landings** (§6, B4b): a write is planned first, then judged (`Lander`, `live-landing.ts`)
 *   before it changes the room's node. Applied, it enters the log; a proposal or the run's branch
 *   is filed from the room's node (`fileLanding`) and never enters the log, so a replay never
 *   files it again; held back, it is refused. The room's `desk` keeps the budgets and the run
 *   tallies, and is reset when the segment ends.
 * - **Two queues** (§6a.7): people's writes run before agents' whenever both wait (`FairQueue`).
 * - **Refused saves**: ops dropped by a replay, and a checkpoint the store refuses, are told to
 *   their actors (`notify`, `save_refused`).
 */
import { AuditLog } from "@cloudhal/agent-runtime";
import type {
  Actor,
  ContentEntry,
  LiveActor,
  LiveNotice,
  Page,
  Snapshot,
} from "@cloudhal/core-contracts";
import {
  ConflictError,
  canonicalJson,
  SiteGraphStore,
  type SiteGraphStoreOptions,
  type SnapshotInput,
  sha256Hex,
} from "@cloudhal/core-ts";
import {
  CHECKPOINT_RETRY_MS,
  checkpointDue,
  checkpointWake,
  FairQueue,
  LandingDesk,
  type LoggedOp,
  OPLOG_FLUSH_MS,
  OpLog,
  type OpLogMeta,
  type RoomWriteAnswer,
  type RoomWriteRequest,
  SEGMENT_QUIET_MS,
  seededIds,
  WRITE_ANSWERS_KEPT,
} from "@cloudhal/core-ts/live";
import type { SqlDriver } from "@cloudhal/storage";
import { type ToolContext, ToolError, toToolError } from "./common.ts";
import type { LiveNode } from "./live.ts";
import type { Lander, Verdict } from "./live-landing.ts";
import { type HeldNode, RoomGraph, roomToolStore } from "./live-room-graph.ts";
import { fileLanding } from "./live-room-propose.ts";
import { roomTool } from "./live-room-tools.ts";

/** Where a room keeps its op log (the Durable Object's storage; nothing on Node). */
export interface OpLogStorage {
  load(): { meta: OpLogMeta; entries: LoggedOp[] } | undefined;
  /** Writes `entries` and `meta`. On a Durable Object the output gate holds every reply until it is durable. */
  save(entries: readonly LoggedOp[], meta: OpLogMeta): void;
  /** Drops the entries up to `meta.checkpointed` and writes `meta`. */
  trim(meta: OpLogMeta): void;
}

/** Nothing kept: the `commit` runtimes' storage. */
export const NO_STORAGE: OpLogStorage = { load: () => undefined, save: () => {}, trim: () => {} };

export interface RoomWritesOptions {
  siteId: string;
  node: LiveNode;
  /** How to open the store (the deployment's options: blocks, catalog support, …). */
  store: SiteGraphStoreOptions;
  storage: OpLogStorage;
  durability: "log" | "commit";
  now?: () => number;
  /** Asks the runtime to call `tick()` at `at` (or earlier). */
  wake: (at: number) => void;
  log?: (line: string) => void;
  /** Tells an actor something about its ops (`save_refused`): the room's coordination routes it. */
  notify?: (actorId: string, notice: LiveNotice) => void;
}

type Applied = { status: "applied"; seq: number; result: Record<string, unknown> };
type Refused = Extract<RoomWriteAnswer, { status: "refused" }>;
type Proposed = Extract<RoomWriteAnswer, { status: "proposed" }>;
/** What one op's run of its tool came to: applied to the room's node, or judged elsewhere. */
type Executed = { result: Record<string, unknown>; verdict?: Verdict };

/** The system actor a room's closing snapshot is written as. */
const ROOM_ACTOR: Actor = { kind: "system", id: "sys_liveroom", name: "Live room" };

const refused = (e: unknown): Refused => {
  const err = toToolError(e);
  if (!(err instanceof ToolError)) throw err;
  return {
    status: "refused",
    error: {
      code: err.code,
      message: err.message,
      ...(Object.keys(err.details).length ? { details: { ...err.details } } : {}),
    },
    notices: [],
  };
};

const runOf = (op: LoggedOp) => op.run?.runId ?? op.actor.runId;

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
  #waiters: { seq: number; resolve: () => void }[] = [];
  readonly #queue = new FairQueue();
  /** Digests of filed proposals (a repeated call files nothing twice). */
  readonly #filed = new Map<string, number>();
  /** Ops up to this one were told their checkpoint was refused. */
  #refusedThrough = 0;
  #held: HeldNode | undefined;
  #working: HeldNode | undefined;
  #ids: (prefix: string) => string = seededIds(newSalt());
  #salt = newSalt();
  #snapshotId: string | undefined;
  #snapshot: Snapshot | undefined;
  #firstPendingAt: number | undefined;
  #lastWriteAt: number | undefined;
  #flushAt: number | undefined;
  #retryAt: number | undefined;
  #segment = false;
  /** See `OpLogMeta.base`. */
  #base: number | undefined;
  /** A checkpoint in flight when the room stopped (from its storage), until it is resolved. */
  #inflight: number | undefined;

  constructor(options: RoomWritesOptions) {
    this.#o = options;
    this.#now = options.now ?? Date.now;
    this.desk = new LandingDesk({ now: this.#now });
    this.#plain = new SiteGraphStore(options.store);
    this.#sql = options.store.sql;
    this.#graph = new RoomGraph(
      { ...options.store, idGen: (p) => this.#ids(p) },
      () => this.#working ?? this.#held,
    );
    const kept = options.storage.load();
    if (kept) {
      this.#log.restore(kept.meta, kept.entries);
      this.#salt = kept.meta.salt ?? this.#salt;
      this.#snapshotId = kept.meta.snapshotId;
      this.#base = kept.meta.base;
      this.#inflight = kept.meta.inflight?.through;
      if (this.#log.size > 0) {
        this.#firstPendingAt = this.#now();
        this.#lastWriteAt = this.#now();
        this.#segment = true;
      }
    }
    this.#wakeNext();
  }

  /** Ops waiting for a checkpoint. */
  get pending(): number {
    return this.#log.size;
  }

  /** When an agent last wrote here (ms); a room stays live 10 minutes after (§6a.3). */
  get lastWriteAt(): number | undefined {
    return this.#lastWriteAt;
  }

  /** True when the room keeps nothing of its writes: no op, no open segment. */
  get idle(): boolean {
    return this.#log.size === 0 && !this.#segment && this.#waiters.length === 0;
  }

  /** The answer to a request this room took before, if it still remembers it (§9). */
  answered(requestId: string): Promise<RoomWriteAnswer> | undefined {
    return this.#answers.get(requestId);
  }

  /** Actors whose ops wait for a checkpoint. */
  pendingActors(): LiveActor[] {
    const seen = new Map<string, LiveActor>();
    for (const op of this.#log.pending()) seen.set(op.actor.id, op.actor);
    return [...seen.values()];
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
      return this.#answer(applied);
    });
    this.#answers.set(request.requestId, answer);
    if (this.#answers.size > WRITE_ANSWERS_KEPT) {
      const [oldest] = this.#answers.keys();
      if (oldest !== undefined) this.#answers.delete(oldest);
    }
    // A failure that is no answer (the store unreachable) may be tried again with the same id.
    answer.catch(() => this.#answers.delete(request.requestId));
    return answer;
  }

  /** When `tick` should run next, if anything is due. */
  nextWake(): number | undefined {
    const at: number[] = [];
    if (this.#flushAt !== undefined) at.push(this.#flushAt);
    if (this.#o.durability === "log") {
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
    const dup = this.#log.duplicate(request.actor.id, digest, now);
    const filedAt = this.#filed.get(digest);
    if (filedAt !== undefined && now - filedAt < 60_000)
      return refused(
        new ToolError(
          "conflict",
          "this exact call was filed as a proposal a moment ago; read the node again before you repeat a change",
        ),
      );
    if (dup)
      return refused(
        new ToolError(
          "conflict",
          `this exact call was applied a moment ago (seq ${dup.seq}); read the node again before you repeat a change`,
          { seq: dup.seq },
        ),
      );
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
    const { result, verdict } = executed;
    if (verdict && verdict.route !== "apply") return this.#landElsewhere(op, verdict, digest);
    const entry = this.#log.append(op);
    this.#lastWriteAt = now;
    this.#firstPendingAt ??= now;
    this.#segment = true;
    this.#flushAt ??= now + OPLOG_FLUSH_MS;
    this.#wakeNext();
    return { status: "applied", seq: entry.seq, result };
  }

  /**
   * A write judged a proposal or the run's branch is filed from the room's node; one held back
   * (a page or field write a person is in the way of) is refused with the reason.
   */
  async #landElsewhere(
    op: Omit<LoggedOp, "seq">,
    verdict: Verdict,
    digest: string,
  ): Promise<Proposed | Refused> {
    const notice = verdict.landing.mode === "apply" ? undefined : verdict.landing.notice;
    if (verdict.route === "held" || !notice)
      return refused(
        new ToolError(
          "conflict",
          `a person is working on this part (${notice?.reason ?? "occupied"}) and pages and fields take no proposals yet, so this write was not applied. Wait for them (claim_work with wait: true queues you) or work on another part`,
          {
            landing: verdict.landing.mode,
            ...(notice ? { reason: notice.reason, holders: notice.holders } : {}),
          },
        ),
      );
    this.#ids = seededIds(`${this.#salt}:proposal:${op.requestId}`);
    try {
      const result = await fileLanding(
        { ...op.args },
        this.#opContext(op, this.#held as HeldNode),
        verdict,
        runOf(op as LoggedOp),
      );
      this.#filed.set(digest, this.#now());
      if (this.#filed.size > WRITE_ANSWERS_KEPT) {
        const [oldest] = this.#filed.keys();
        if (oldest !== undefined) this.#filed.delete(oldest);
      }
      return { status: "proposed", result, notices: [notice] };
    } catch (e) {
      return refused(e);
    }
  }

  /** The tool context an op runs in: the room's node through `roomToolStore`, as its writer. */
  #opContext(op: Omit<LoggedOp, "seq">, held: HeldNode): ToolContext {
    const store = roomToolStore(this.#graph, {
      held: () => this.#working ?? held,
      wrote: (next) => {
        this.#working = next;
      },
      snapshot: (siteId, input) => this.#segmentSnapshot(siteId, input),
      formsWrite: op.formsWrite,
    });
    return {
      store,
      principal: {
        actor: op.writer.actor,
        scopes: op.writer.scopes as ToolContext["principal"]["scopes"],
        ...(op.writer.mode ? { mode: op.writer.mode as ToolContext["principal"]["mode"] } : {}),
      },
      client: op.client,
      report: () => {},
    };
  }

  /** Runs one op's tool against the room's node; the node changes only when it succeeds. */
  async #execute(
    op: Omit<LoggedOp, "seq">,
    seq: number,
    replay: boolean,
    lander?: Lander,
  ): Promise<Executed> {
    const held = this.#held as HeldNode;
    const args = { ...op.args };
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
    const ctx = this.#opContext(op, held);
    try {
      const result = (await roomTool(op.tool).handler(args, ctx)) as Record<string, unknown>;
      const planned = this.#working;
      // A replayed op was judged when it first arrived: it applies again, never lands elsewhere.
      const verdict = planned && lander && !replay ? lander(held, planned) : undefined;
      if (planned && (!verdict || verdict.route === "apply")) this.#held = planned;
      return verdict ? { result, verdict } : { result };
    } finally {
      this.#working = undefined;
    }
  }

  /** The node from the store; with a kept log, the log applied again on top. */
  async #ensureLoaded(): Promise<void> {
    if (this.#held) return;
    const node = await this.#load();
    const kept = this.#log.pending();
    if (kept.length === 0) {
      this.#log.start(node.node.rev, await this.#seqBase());
      this.#held = node;
      this.#base = node.node.rev;
      return;
    }
    const inflight = this.#inflight;
    if (inflight !== undefined && node.node.rev !== this.#log.rev && (await this.#landed(inflight)))
      this.#log.checkpointed(inflight, node.node.rev);
    this.#inflight = undefined;
    await this.#reapply(node);
  }

  async #load(): Promise<HeldNode> {
    const { kind, id } = this.#o.node;
    const node =
      kind === "entry"
        ? await this.#plain.getContentEntry(id)
        : kind === "page"
          ? await this.#plain.getPage(id)
          : undefined;
    if (!node || node.siteId !== this.#o.siteId)
      throw new ToolError("not_found", `${kind} ${id} not found`);
    return kind === "entry"
      ? { kind: "entry", node: node as ContentEntry }
      : { kind: "page", node: node as Page };
  }

  /** The node's highest `seq` in the audit log: a room with no log numbers after it. */
  async #seqBase(): Promise<number> {
    const row = await this.#sql.get<{ seq: number | null }>(
      "SELECT MAX(seq) AS seq FROM audit WHERE site_id = ? AND node_kind = ? AND node_id = ?",
      [this.#o.siteId, this.#o.node.kind, this.#o.node.id],
    );
    return row?.seq ?? 0;
  }

  /** Whether the checkpoint through `seq` reached the store: its audit rows are in its batch. */
  async #landed(seq: number): Promise<boolean> {
    const row = await this.#sql.get<{ one: number }>(
      "SELECT 1 AS one FROM audit WHERE site_id = ? AND node_kind = ? AND node_id = ? AND seq = ? LIMIT 1",
      [this.#o.siteId, this.#o.node.kind, this.#o.node.id, seq],
    );
    return row !== undefined;
  }

  /** `node` from the store, with every logged op applied again in order; failures dropped. */
  async #reapply(node: HeldNode): Promise<void> {
    this.#held = node;
    this.#base = node.node.rev;
    this.#log.rebased(node.node.rev);
    const failed = new Set<number>();
    for (const op of this.#log.pending()) {
      try {
        await this.#execute(op, op.seq, true);
      } catch (e) {
        failed.add(op.seq);
        await this.#auditDropped(op, e).catch(() => undefined);
      }
    }
    if (failed.size > 0) {
      this.#tellRefused(
        this.#log.pending().filter((op) => failed.has(op.seq)),
        true,
      );
      this.#log.drop(failed);
    }
    this.#o.storage.save([], this.#meta());
  }

  /** Tells each actor which of its ops were not saved (`save_refused`), once per op. */
  #tellRefused(ops: readonly LoggedOp[], dropped: boolean): void {
    const notify = this.#o.notify;
    if (!notify) return;
    const byActor = new Map<string, number[]>();
    for (const op of ops) {
      if (!dropped && op.seq <= this.#refusedThrough) continue;
      byActor.set(op.actor.id, [...(byActor.get(op.actor.id) ?? []), op.seq]);
    }
    if (!dropped) this.#refusedThrough = Math.max(this.#refusedThrough, ...ops.map((o) => o.seq));
    for (const [actorId, seqs] of byActor) {
      const [first, ...rest] = seqs.slice(-1000);
      if (first !== undefined)
        notify(actorId, { code: "save_refused", seqs: [first, ...rest], dropped });
    }
  }

  async #auditDropped(op: LoggedOp, e: unknown): Promise<void> {
    const reason = e instanceof Error ? e.message : String(e);
    await new AuditLog(this.#sql).record({
      ...this.#auditOf(op),
      outcome: "error",
      reason: `live room: an outside write changed what this op wrote, so it was not saved (${reason})`,
    });
  }

  #auditOf(op: LoggedOp) {
    return {
      at: new Date(op.at).toISOString(),
      actor: op.writer.actor,
      siteId: this.#o.siteId,
      tool: op.tool,
      decision: "allow" as const,
      ...(op.writer.mode ? { mode: op.writer.mode } : {}),
      ...(runOf(op) ? { runId: runOf(op) } : {}),
      node: { kind: this.#o.node.kind, id: this.#o.node.id },
      seq: op.seq,
      channel: "mcp" as const,
    };
  }

  /** One audit row per op, anchored on the node's new hash (hard rule 4). */
  #anchored(ops: readonly LoggedOp[], hash: string) {
    return ops.map((op) => {
      const { sql, params } = AuditLog.statement({
        ...this.#auditOf(op),
        outcome: "ok",
        reason: "live checkpoint",
      });
      return {
        sql: `${sql.replace(" VALUES (", " SELECT ").slice(0, -1)} WHERE EXISTS (SELECT 1 FROM nodes WHERE id = ? AND hash = ?)`,
        params: [...params, this.#o.node.id, hash],
      };
    });
  }

  async #segmentSnapshot(siteId: string, input: SnapshotInput): Promise<Snapshot> {
    if (this.#snapshot) return this.#snapshot;
    if (this.#snapshotId) {
      const kept = await this.#plain.getSnapshot(this.#snapshotId);
      if (kept) {
        this.#snapshot = kept;
        return kept;
      }
    }
    const made = await this.#plain.createSnapshot(siteId, input);
    this.#snapshot = made;
    this.#snapshotId = made.id;
    this.#o.storage.save([], this.#meta());
    return made;
  }

  #meta(inflight?: number): OpLogMeta {
    return this.#log.meta({
      salt: this.#salt,
      ...(this.#base !== undefined ? { base: this.#base } : {}),
      ...(this.#snapshotId ? { snapshotId: this.#snapshotId } : {}),
      ...(inflight !== undefined ? { inflight: { through: inflight } } : {}),
    });
  }

  #clock() {
    return {
      now: this.#now(),
      pending: this.#log.size,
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
      if (this.#o.durability === "commit") {
        await this.#checkpoint();
        if (this.#log.size > 0) this.#flushAt = this.#retryAt ?? now + OPLOG_FLUSH_MS;
      } else this.#flush();
    }
    if (this.#o.durability === "log" && checkpointDue(this.#clock())) await this.#checkpoint();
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
    const through = this.#o.durability === "commit" ? this.#log.seq : this.#log.flushedSeq;
    const ready = this.#waiters.filter((w) => w.seq <= through);
    this.#waiters = this.#waiters.filter((w) => w.seq > through);
    for (const w of ready) w.resolve();
  }

  #durable(seq: number): Promise<void> {
    if (this.#o.durability === "log" && seq <= this.#log.flushedSeq) return Promise.resolve();
    if (this.#o.durability === "commit" && seq <= this.#log.checkpointedSeq)
      return Promise.resolve();
    return new Promise((resolve) => this.#waiters.push({ seq, resolve }));
  }

  #answer(applied: Applied): RoomWriteAnswer {
    const pending = applied.seq > this.#log.checkpointedSeq;
    const result = pending ? applied.result : this.#committed(applied.result);
    return { status: "applied", seq: applied.seq, pending, result, notices: [] };
  }

  /** A reply whose op is in the store: its `rev` (and node) the committed ones. */
  #committed(result: Record<string, unknown>): Record<string, unknown> {
    const held = this.#held;
    if (!held) return result;
    const out = { ...result };
    if (typeof out.rev === "number") out.rev = held.node.rev;
    if (held.kind === "entry" && typeof out.entry === "object") out.entry = held.node;
    if (held.kind === "page" && typeof out.page === "object") out.page = held.node;
    return out;
  }

  /** One CAS for every op since the last checkpoint (see the module comment). */
  async #checkpoint(): Promise<void> {
    const held = this.#held;
    const ops = this.#log.pending();
    const last = ops.at(-1);
    if (!held || !last) return;
    if (this.#o.durability === "log") {
      this.#flush();
      this.#o.storage.save([], this.#meta(last.seq));
    }
    const writer = { actor: last.writer.actor, via: "mcp" as const };
    const options = {
      keepIndex: true,
      writer,
      anchored: (hash: string) => this.#anchored(ops, hash),
    };
    try {
      const saved =
        held.kind === "entry"
          ? ({
              kind: "entry",
              node: await this.#plain.updateContentEntry(held.node, options),
            } as const)
          : ({ kind: "page", node: await this.#plain.updatePage(held.node, options) } as const);
      this.#held = saved;
      this.#log.checkpointed(last.seq, saved.node.rev);
      this.#firstPendingAt = undefined;
      this.#retryAt = undefined;
      this.#o.storage.trim(this.#meta());
    } catch (e) {
      if (e instanceof ConflictError) {
        await this.#reapply(await this.#load());
        this.#o.storage.save([], this.#meta());
        return;
      }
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
    const opened = this.#snapshotId;
    this.#snapshot = undefined;
    this.#snapshotId = undefined;
    this.#o.storage.save([], this.#meta());
    if (!opened) return;
    await this.#plain.createSnapshot(this.#o.siteId, {
      actor: ROOM_ACTOR,
      reason: "agentMutation",
      label: "Live room: agents' session ended",
    });
  }

  #wakeNext(): void {
    const at = this.nextWake();
    if (at !== undefined) this.#o.wake(at);
  }
}
