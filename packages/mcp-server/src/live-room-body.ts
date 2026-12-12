/**
 * A live body in a room (RFC-0058 §4, §9, phase D3): the part of `RoomWrites` that holds an
 * entry's markdown body as a `BodyAuthority` (`@cloudhal/core-ts/body-doc`) while people edit it.
 * A runtime reaches it as `RoomWrites.body`.
 *
 * - **Loading** (`ready`): the first editor's join loads the entry and parses its body, its blocks
 *   given their stored ids and provenance. With ops of others waiting, the room checkpoints them
 *   first, so the authority starts from the store. A body that is not markdown, or has more than
 *   5,000 blocks (§10), stays on REST saves: no `welcome.body`, and steps answer `unavailable`.
 *   Every authority counts its versions afresh (`freshBodyVersion`), so a client of an earlier
 *   copy of the room resyncs and never applies steps of another history.
 * - **Steps** (`receive`, people's lane): the batch goes through the authority (rebase, checks, the
 *   per-op policy under its sender, `live-room-body-policy.ts`). The sender gets `accepted`,
 *   everyone else `bodySteps`, both in the room's next batch; the committed steps enter the op log
 *   as one `body_steps` op. A retried batch gets its answer again and is logged once.
 * - **Resync** (`hello`): `welcome.body` with the version, then the `bodySteps` since the client's
 *   `bodyVersion` when the authority still has them, else the whole document.
 * - **Checkpoints** (`RoomWrites`' clock, one CAS): `checkpointEntry` writes the document back with
 *   the codec's minimal-diff save and each block's id and provenance (`via: "live"`). Once stored,
 *   everyone hears `notice {code: "saved", version}`, blocks the room made get the ids the store
 *   gave them (attribute steps from the room, never logged: an id changes no position), and the
 *   document is kept in room storage for a wake. A refused checkpoint keeps the document and tells
 *   everyone `save_refused {version}`; the room tries again.
 * - **Recovery** (phase D3b, `live-room-recovery.ts`): once refusals have lasted an hour, the next
 *   checkpoint is a recovery revision that skips the body's checks; everyone then hears
 *   `recovery_saved {rev, version}` in place of `saved`, and checkpoints go on as before.
 * - **A wake** (`replay`): a room rebuilt from its storage commits its logged batches again on the
 *   document it kept at its last checkpoint. Without that document (it was too large to keep, or a
 *   crash fell between the store and the room's storage) the batches are dropped and reported.
 * - **Outside writes** (`reload`, `touchedBy`): a stored body the room did not write is brought in
 *   as steps (`receiveExternal`); before such a write commits, unsaved steps are checkpointed first.
 * - **The last editor leaving** (`leave`): a checkpoint, and the body closes once it is stored.
 * - **Agents** (phase D4, `live-room-body-agent.ts`): an agent's `edit_body` becomes a batch of
 *   steps the authority commits whole under the agent's writer (`agentEdit`, `commitAgent`);
 *   everyone hears them in the room's next batch, not only once the agent is answered (#730).
 *   Agents read the body as the room holds it (`read`, `live-room-body-read.ts`).
 */
import type { OwnProblemCode } from "@cloudhal/agent-runtime";
import type {
  Actor,
  BodyBlock,
  ContentEntry,
  LiveActor,
  LiveHelloFrame,
  LiveStepsFrame,
  LiveWelcomeBody,
  Page,
} from "@cloudhal/core-contracts";
import {
  type BodyOpCheck,
  bodyOpChecker,
  newId,
  type SiteGraphStore,
  sha256Hex,
} from "@cloudhal/core-ts";
import {
  type BatchAnswer,
  BODY_MAX_BLOCKS,
  type BodyAuthority,
  type BodyCheckpoint,
  blockPlaces,
  freshBodyVersion,
  loadBodyAuthority,
  nameSteps,
  receiveExternal,
  type StepBatch,
  splitMarkdown,
} from "@cloudhal/core-ts/body-doc";
import {
  type BlockPlaces,
  BODY_STEPS_OP,
  type LiveOwnGrant,
  type LoggedOp,
} from "@cloudhal/core-ts/live";
import { ToolError } from "./common.ts";
import {
  type AgentEditInput,
  type AgentEditOutcome,
  type Committed,
  editLiveBody,
  type Steps,
} from "./live-room-body-agent.ts";
import {
  acceptedFrame,
  bodyNotice,
  bodyStepsFrame,
  catchUpFrames,
  type RoutedBodyFrame,
} from "./live-room-body-frames.ts";
import { type BodyWriter, bodyPolicy } from "./live-room-body-policy.ts";
import { type LiveBodyRead, readLiveBody } from "./live-room-body-read.ts";
import { liveActorOf } from "./live-room-external.ts";
import type { HeldNode } from "./live-room-graph.ts";
import { ownRefusal } from "./live-room-own.ts";
import { BodyRecovery, type Recovering } from "./live-room-recovery.ts";
import type { OpLogStorage } from "./live-room-writes-options.ts";

/** The room itself, as the actor of the steps that name its blocks. */
export const ROOM_LIVE_ACTOR: LiveActor = {
  kind: "system",
  id: "sys_liveroom",
  name: "Live room",
  color: "#6b7280",
};

/**
 * A kept document longer than this (JSON characters) is not written to room storage: at most
 * 1.5 MB as UTF-8, under a Durable Object's 2 MB per value.
 */
const SNAPSHOT_MAX_CHARS = 500_000;
/** Senders whose actor the room remembers for catch-up frames. */
const ACTORS_KEPT = 1_000;

/** A person's batch as the room takes it. */
export interface StepsRequest {
  frame: LiveStepsFrame;
  actor: LiveActor;
  connId: string;
  formsWrite: boolean;
  /** See `BodyWriter.claimed`. */
  claimed?: (ids: readonly string[]) => boolean;
  /** The join's own grant (#619): the batch is checked against the held article first. */
  own?: LiveOwnGrant | undefined;
}

export type StepsAnswer =
  | { status: "accepted" }
  | { status: "resync"; reason: "ahead" | "too_old" | "invalid"; version: number }
  | { status: "unavailable" }
  | { status: "not_own"; code: OwnProblemCode };

/** The room's state the body reads and changes (`RoomWrites`). */
export interface BodyHost {
  readonly siteId: string;
  readonly store: SiteGraphStore;
  readonly storage: OpLogStorage;
  now(): number;
  held(): HeldNode | undefined;
  /** Ops waiting for a checkpoint. */
  pending(): number;
  /** Appends the op and starts the room's clocks. */
  append(op: Omit<LoggedOp, "seq">): void;
  /** Runs `work` in people's lane of the room's queue. */
  enqueue<T>(work: () => Promise<T>): Promise<T>;
  ensureLoaded(): Promise<void>;
  /** Writes a checkpoint now (from inside the queue). */
  checkpoint(): Promise<void>;
  /**
   * Frames wait to be sent (`take`): the runtime sends its next batch soon. An agent's steps
   * need it (#730): the runtime hears of the room's other changes as their request ends, but an
   * agent's request ends only once its op is durable (250 ms on; on Node, once checkpointed).
   */
  framesReady(): void;
  log(line: string): void;
}

const toActor = (a: LiveActor): Actor => ({ kind: a.kind, id: a.id, name: a.name });
const iso = (ms: number) => new Date(ms).toISOString();

/**
 * The checkpoint clock's weight of the ops waiting (§4 "every 50 steps"): one per op, a batch of
 * body steps one per step.
 */
export function pendingWeight(ops: readonly LoggedOp[]): number {
  let n = 0;
  for (const op of ops)
    n += op.tool === BODY_STEPS_OP ? Math.max(1, (op.args.steps as unknown[]).length) : 1;
  return n;
}

/**
 * Every op waiting is a person's batch of body steps (people never wait for their checkpoint, §9;
 * an agent's call waits for its own, D4).
 */
export const bodyOnly = (ops: readonly LoggedOp[]): boolean =>
  ops.length > 0 && ops.every((op) => op.tool === BODY_STEPS_OP);

/** An op whose steps the live body holds: a person's batch, or an agent's `edit_body` (D4). */
export const bodyStepsOf = (op: Omit<LoggedOp, "seq">) =>
  op.body ?? (op.tool === BODY_STEPS_OP ? (op.args as NonNullable<LoggedOp["body"]>) : undefined);

/**
 * An agent's write that would replace a body people edit live as a whole (`update_entry`'s `body`)
 * is refused; `edit_body` changes it through the room's authority (phase D4).
 */
export function liveBodyRefusal(before: HeldNode, after: HeldNode): ToolError | undefined {
  if (before.kind !== "entry" || after.kind !== "entry") return undefined;
  if (before.node.body.value === after.node.body.value) return undefined;
  return new ToolError(
    "conflict",
    "people are editing this body live in the room, so it cannot be replaced as a whole: change it with edit_body (read it with get_body), or change the entry's other fields",
    { reason: "live_body" },
  );
}

/** True for a stored body a room can hold: markdown, within the block cap (§10). */
export function liveBody(entry: ContentEntry): boolean {
  if (entry.body.format !== "markdown") return false;
  const blocks = entry.body.blocks?.length;
  if (blocks !== undefined) return blocks <= BODY_MAX_BLOCKS;
  return splitMarkdown(entry.body.value).units.length <= BODY_MAX_BLOCKS;
}

export class RoomBody {
  readonly #h: BodyHost;
  #authority: BodyAuthority | undefined;
  #check: BodyOpCheck | undefined;
  #writer: BodyWriter | undefined;
  /** The authority holds every logged body op (false while a wake replays them). */
  #live = false;
  /** A logged batch could not be committed again on a wake: the rest cannot be either. */
  #broken = false;
  #out: RoutedBodyFrame[] = [];
  readonly #actors = new Map<string, LiveActor>();
  /** The version the last stored checkpoint holds. */
  #saved = 0;
  /**
   * The checkpoint being written: its version, the stored body before it, the last op it holds,
   * and whether it goes as a recovery revision.
   */
  #writing: { version: number; was: string; seq: number; recovery: boolean } | undefined;
  /** Refused checkpoints and the recovery revision (D3b). */
  readonly recovery: BodyRecovery;
  /** The last editor left: the body closes once its steps are stored. */
  #closing = false;
  /** The top-level blocks' places at one version (D6's caret filter), built when first asked. */
  #places: { of: BodyAuthority; version: number; places: BlockPlaces } | undefined;

  constructor(host: BodyHost) {
    this.#h = host;
    this.recovery = new BodyRecovery(() => host.now());
  }

  /** The authority holds the body: steps are taken, `welcome` carries it. */
  get live(): boolean {
    return this.#authority !== undefined && this.#live;
  }

  /** The body's version, while it is live. */
  get version(): number | undefined {
    return this.live ? this.#authority?.version : undefined;
  }

  /**
   * Where the body's top-level blocks are, while it is live (phase D6: which carets each person
   * sees in full). The same object until the body's version moves.
   */
  places(): BlockPlaces | undefined {
    const a = this.#authority;
    if (!this.live || !a) return undefined;
    let kept = this.#places;
    if (kept?.of !== a || kept.version !== a.version) {
      kept = { of: a, version: a.version, places: blockPlaces(a.doc) };
      this.#places = kept;
    }
    return kept.places;
  }

  /** Steps committed since the last stored checkpoint (deletions included). */
  get unsaved(): boolean {
    return this.live && this.#authority?.version !== this.#saved;
  }

  /** When checkpoints began to be refused (ms), while they are. */
  get refusedSince(): number | undefined {
    return this.recovery.since;
  }

  /** The checkpoint being written goes as a recovery revision (D3b): what its audit says. */
  get recovering(): Recovering | undefined {
    const w = this.#writing;
    const since = this.recovery.since;
    if (!w?.recovery || since === undefined) return undefined;
    const refusal = this.recovery.refusal;
    return {
      at: this.#h.now(),
      since,
      version: w.version,
      by: toActor(ROOM_LIVE_ACTOR),
      ...(refusal ? { refusal } : {}),
    };
  }

  /** Frames wait to be sent (a `log` runtime writes its log first). */
  get waiting(): boolean {
    return this.#out.length > 0;
  }

  /**
   * An editor joined: the body is loaded and live when it can be (see the module comment).
   * Never throws.
   */
  ready(): Promise<boolean> {
    this.#closing = false;
    return this.#h
      .enqueue(async () => {
        await this.#h.ensureLoaded();
        if (this.#authority) return this.#live;
        if (this.#h.pending() > 0) await this.#h.checkpoint();
        if (this.#h.pending() > 0) return false;
        return this.#open();
      })
      .catch((e) => {
        this.#h.log(`live body: ${e instanceof Error ? e.message : String(e)}`);
        return false;
      });
  }

  /** The last editor left: checkpoint now, and close the body once it is stored. */
  leave(): Promise<void> {
    this.#closing = true;
    return this.#h
      .enqueue(async () => {
        if (!this.#closing || !this.live) return;
        if (this.unsaved) await this.#h.checkpoint();
        if (this.#closing && !this.unsaved) this.#close();
      })
      .catch(() => undefined);
  }

  /** A person's batch (see the module comment). */
  receive(request: StepsRequest): Promise<StepsAnswer> {
    return this.#h.enqueue(async () => {
      // #619: in the queue, so whatever the room took before (a publish, a new author) counts.
      const held = this.#h.held();
      const own = held ? await ownRefusal(request.own, request.actor.id, held) : undefined;
      return own ? { status: "not_own", code: own } : this.#receive(request);
    });
  }

  #receive(r: StepsRequest): StepsAnswer {
    const a = this.#authority;
    if (!a || !this.#live) return { status: "unavailable" };
    this.#remember(r.actor);
    const { version, steps, clientId, batchId } = r.frame;
    const before = a.version;
    this.#writer = { formsWrite: r.formsWrite, ...(r.claimed ? { claimed: r.claimed } : {}) };
    let answer: ReturnType<BodyAuthority["receive"]>;
    try {
      answer = a.receive({ version, steps, clientId, batchId }, { actor: toActor(r.actor) });
    } finally {
      this.#writer = undefined;
    }
    if (answer.kind === "resync")
      return { status: "resync", reason: answer.reason, version: answer.version };
    this.#out.push({ frame: acceptedFrame(answer), to: r.connId });
    // A retried batch is answered again; only a fresh commit moves the version.
    if (a.version === before || answer.steps.length === 0) return { status: "accepted" };
    const now = this.#h.now();
    const id = `steps:${clientId}:${batchId}`;
    this.#h.append({
      at: now,
      requestId: id,
      digest: id,
      actor: r.actor,
      writer: {
        actor: toActor(r.actor),
        scopes: ["content:write", ...(r.formsWrite ? ["forms:write"] : [])],
      },
      client: "studio",
      tool: BODY_STEPS_OP,
      args: { steps: answer.steps, clientId, batchId },
      formsWrite: r.formsWrite,
    });
    this.#out.push({
      frame: bodyStepsFrame({ ...answer, actor: r.actor }),
      except: r.connId,
    });
    return { status: "accepted" };
  }

  /** The frames for the room's next batch, in order (the runtime numbers them). */
  take(): RoutedBodyFrame[] {
    return this.#out.splice(0);
  }

  /** An agent's `edit_body` while the body is live (D4), from inside the room's queue. */
  agentEdit(input: AgentEditInput): Promise<AgentEditOutcome> {
    const authority = this.#authority as BodyAuthority;
    const body = this;
    return editLiveBody(
      {
        authority,
        store: this.#h.store,
        get unsaved() {
          return body.unsaved;
        },
        checkpoint: () => this.#h.checkpoint(),
        commit: (batch, actor, formsWrite) => this.commitAgent(batch, actor, formsWrite),
        name: (steps) => this.#nameAs(authority, steps),
      },
      input,
    );
  }

  /**
   * An agent's batch, committed whole under its writer or not at all (D4); everyone hears it as
   * `bodySteps` by the agent. The policy's refusal comes back with the store's message.
   */
  commitAgent(batch: StepBatch, actor: LiveActor, formsWrite: boolean): Committed {
    const a = this.#authority as BodyAuthority;
    let refusal: Committed["refusal"];
    this.#writer = {
      formsWrite,
      refused: (r) => {
        refusal = r;
      },
    };
    let answer: BatchAnswer;
    try {
      answer = a.receive(batch, { actor: toActor(actor), whole: true });
    } finally {
      this.#writer = undefined;
    }
    if (answer.kind === "accepted" && answer.steps.length > 0) {
      this.#remember(actor);
      this.#out.push({ frame: bodyStepsFrame({ ...answer, actor }) });
      this.#h.framesReady();
    }
    return { answer, ...(refusal ? { refusal } : {}) };
  }

  /** The body as an agent reads it now (D4), or nothing while it is not live. */
  read(): Promise<LiveBodyRead | undefined> {
    return this.#h.enqueue(async () => {
      const a = this.#authority;
      const held = this.#h.held();
      if (!a || !this.#live || held?.kind !== "entry") return undefined;
      return readLiveBody(a, held.node.rev);
    });
  }

  /**
   * A client's `hello`: `welcome.body` and the `bodySteps` that follow it (see the module comment);
   * nothing while no body is live.
   */
  hello(hello: LiveHelloFrame): { body?: LiveWelcomeBody; frames: RoutedBodyFrame["frame"][] } {
    const a = this.#authority;
    if (!a || !this.#live) return { frames: [] };
    const from = hello.bodyVersion;
    const since = from === undefined ? undefined : a.since(from);
    if (from !== undefined && since)
      return {
        body: { version: a.version },
        frames: catchUpFrames(from, since, (s) =>
          s.actor ? (this.#actors.get(s.actor.id) ?? liveActorOf(s.actor)) : ROOM_LIVE_ACTOR,
        ),
      };
    return {
      body: { version: a.version, doc: a.doc.toJSON() as LiveWelcomeBody["doc"] & object },
      frames: [],
    };
  }

  /**
   * The entry as a checkpoint writes it: the body as the room holds it, with each block's id,
   * hash and provenance (`keepIndex`), holding the log's ops up to `seq`. Unchanged when no body
   * is live.
   */
  async checkpointEntry(entry: ContentEntry, seq: number): Promise<ContentEntry> {
    const a = this.#authority;
    if (!a || !this.#live || entry.body.format !== "markdown") return entry;
    const was = a.stored().markdown;
    const cp = a.checkpoint();
    this.#writing = { version: cp.version, was, seq, recovery: this.recovery.due(seq) };
    const { blocks: _old, ...body } = entry.body;
    const blocks = await indexOf(cp);
    return { ...entry, body: { ...body, value: cp.markdown, ...(blocks ? { blocks } : {}) } };
  }

  /** The checkpoint is stored as `saved` (see the module comment). */
  checkpointed(saved: HeldNode): void {
    const a = this.#authority;
    const w = this.#writing;
    this.#writing = undefined;
    if (!a || !w || saved.kind !== "entry") return;
    this.#saved = w.version;
    this.recovery.stored();
    const rev = saved.node.rev;
    this.#out.push({
      frame: bodyNotice(
        w.recovery
          ? { code: "recovery_saved", version: w.version, rev }
          : { code: "saved", version: w.version },
      ),
    });
    if (w.recovery) this.#h.log(`live body: recovery revision ${rev} at version ${w.version}`);
    // Naming changes no content: a body saved as it is stays saved once its blocks are named.
    const current = a.version === w.version;
    this.#name(a, saved.node);
    if (current) this.#saved = a.version;
    this.#keep(saved.node.rev);
    if (this.#closing && !this.unsaved) this.#close();
  }

  /**
   * The checkpoint was not stored: an outside write came first (`refused` false: the room reloads
   * and tries again), or the store refused it (`why`; everyone hears `save_refused`).
   */
  failed(refused: boolean, why?: unknown): void {
    const a = this.#authority;
    const w = this.#writing;
    this.#writing = undefined;
    if (!a || !w) return;
    a.storedAs(w.was);
    if (!refused) return;
    this.recovery.refused(why, w.recovery ? { seq: w.seq } : undefined);
    this.#out.push({ frame: bodyNotice({ code: "save_refused", version: w.version }) });
  }

  /** True when a write outside the room would replace steps not stored yet (§5). */
  touchedBy(next: Page | ContentEntry): boolean {
    const a = this.#authority;
    if (!a || !this.unsaved || !("body" in next)) return false;
    return next.body.value !== a.stored().markdown;
  }

  /**
   * The room loaded its node again (an outside write, a refused CAS): a body the store holds that
   * the room did not write comes in as steps, by `actor` (§5, `receiveExternal`).
   */
  reload(node: HeldNode, actor?: Actor): void {
    const a = this.#authority;
    if (!a || !this.#live || node.kind !== "entry" || node.node.body.format !== "markdown") return;
    const after = node.node.body.value;
    if (after === a.stored().markdown) return;
    const by = actor ? liveActorOf(actor) : ROOM_LIVE_ACTOR;
    const { answer, conflicts } = receiveExternal(
      a,
      { after, afterIds: node.node.body.blocks?.map((b) => b.id) },
      { actor: toActor(by), clientId: "outside", batchId: `outside:${node.node.rev}:${a.version}` },
    );
    a.storedAs(after);
    if (answer.kind === "accepted" && answer.steps.length > 0)
      this.#out.push({ frame: bodyStepsFrame({ ...answer, actor: by }) });
    if (conflicts.length)
      this.#h.log(`live body: an outside write was kept out of ${conflicts.length} block(s)`);
  }

  /**
   * A logged batch committed again on a wake (see the module comment). Throws when it cannot be,
   * and for every batch after one that could not.
   */
  replay(op: Omit<LoggedOp, "seq">): void {
    if (this.#live) return;
    if (this.#broken) throw new Error("an earlier batch of this body could not be applied again");
    try {
      const a = this.#authority ?? this.#reopen();
      const args = bodyStepsOf(op) as NonNullable<LoggedOp["body"]>;
      a.restore([
        {
          steps: args.steps,
          clientId: args.clientId,
          batchId: args.batchId,
          actor: op.writer.actor,
          at: iso(op.at),
        },
      ]);
      this.#remember(op.actor);
    } catch (e) {
      this.#broken = true;
      throw e;
    }
  }

  /** The wake's replay is over: the body is live again if a batch was committed. */
  async replayed(): Promise<void> {
    this.#broken = false;
    if (!this.#authority || this.#live) return;
    await this.#ready();
  }

  /** The body from the room's node (its log empty): live unless it is over the cap. */
  async #open(): Promise<boolean> {
    const held = this.#h.held();
    if (held?.kind !== "entry" || !liveBody(held.node)) return false;
    this.#authority = this.#load(held.node);
    this.#saved = this.#authority.version;
    this.#keep(held.node.rev);
    await this.#ready();
    return true;
  }

  /** The document as stored at `rev`, kept in room storage for a wake (when it is not too large). */
  #keep(rev: number): void {
    const doc = this.#authority?.doc.toJSON();
    const kept = doc !== undefined && JSON.stringify(doc).length <= SNAPSHOT_MAX_CHARS;
    this.#h.storage.saveBody?.(kept ? { rev, doc } : undefined);
  }

  /** On a wake: the document kept at the stored checkpoint, or nothing to replay on. */
  #reopen(): BodyAuthority {
    const held = this.#h.held();
    const kept = this.#h.storage.loadBody?.();
    if (held?.kind !== "entry" || !kept || kept.rev !== held.node.rev)
      throw new Error("the room kept no document for the stored body");
    this.#authority = this.#load(held.node, kept.doc);
    this.#saved = this.#authority.version;
    return this.#authority;
  }

  #load(entry: ContentEntry, doc?: unknown): BodyAuthority {
    const authority: BodyAuthority = loadBodyAuthority({
      markdown: entry.body.value,
      blocks: entry.body.format === "markdown" ? entry.body.blocks : undefined,
      version: freshBodyVersion(this.#h.now()),
      ...(doc !== undefined ? { doc } : {}),
      now: () => iso(this.#h.now()),
      policy: bodyPolicy({
        check: () => this.#check,
        writer: () => this.#writer,
        markdownOf: (block) => authority.markdownOf(block),
        stored: () => authority.stored().markdown,
      }),
    });
    return authority;
  }

  async #ready(): Promise<void> {
    const held = this.#h.held();
    const locale = held?.kind === "entry" ? held.node.locale : undefined;
    this.#check = await bodyOpChecker(this.#h.store, { siteId: this.#h.siteId, locale });
    this.#live = true;
  }

  /** Blocks the store gave ids get them in the document, from the room (never logged). */
  #name(a: BodyAuthority, saved: ContentEntry): void {
    const ids = saved.body.format === "markdown" ? saved.body.blocks?.map((b) => b.id) : undefined;
    if (!ids) return;
    this.#nameAs(
      a,
      nameSteps(a.doc, ids, (block) => a.markdownOf(block)),
    );
  }

  /** Naming steps, committed as the room's and heard by everyone (never logged). */
  #nameAs(a: BodyAuthority, steps: Steps): void {
    if (steps.length === 0) return;
    const answer = a.receive(
      {
        version: a.version,
        steps: steps.map((s) => s.toJSON()),
        clientId: "room",
        batchId: `name:${a.version}`,
      },
      { actor: toActor(ROOM_LIVE_ACTOR), external: true, carry: true },
    );
    if (answer.kind === "accepted" && answer.steps.length > 0)
      this.#out.push({ frame: bodyStepsFrame({ ...answer, actor: ROOM_LIVE_ACTOR }) });
  }

  #close(): void {
    this.#authority = undefined;
    this.#check = undefined;
    this.#live = false;
    this.#closing = false;
  }

  #remember(actor: LiveActor): void {
    this.#actors.delete(actor.id);
    this.#actors.set(actor.id, actor);
    if (this.#actors.size > ACTORS_KEPT) {
      const [oldest] = this.#actors.keys();
      if (oldest !== undefined) this.#actors.delete(oldest);
    }
  }
}

/** A checkpoint's block index (`keepIndex`), blocks the room made given new ids; none unaligned. */
async function indexOf(cp: BodyCheckpoint): Promise<BodyBlock[] | undefined> {
  if (!cp.blocks) return undefined;
  return Promise.all(
    cp.blocks.map(async (b): Promise<BodyBlock> => {
      return {
        id: b.id ?? newId("blk"),
        hash: await sha256Hex(b.markdown.trimEnd()),
        ...(b.by ? { by: b.by } : {}),
        ...(b.via ? { via: b.via } : {}),
        ...(b.at ? { at: b.at } : {}),
      };
    }),
  );
}
