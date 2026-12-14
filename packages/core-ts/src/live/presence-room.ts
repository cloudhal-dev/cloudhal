/**
 * A document room's presence (RFC-0058 §2–§3), without a runtime: the Durable Object and the
 * Node rooms add sockets, storage and alarms; this decides what everyone sees.
 *
 * - People join per connection, say where they are with `presence` frames (at most ten applied
 *   per second per connection, the rest coalesced), and are heard through heartbeats. A
 *   connection that drops leaves its entry in place, so a reconnect inside the window restores
 *   it without a remove/add flicker.
 * - Agents appear through `touch` from their tool calls, after the policy decision.
 * - The runtime calls `flush` every 50 ms (sending each person's connection its own frames and
 *   closing the connections it names), `takeRollup` to feed the lobby, and wakes at `nextWake`.
 * - Each person's connection gets its own view (phase D6, `presence-views.ts`): full carets only in
 *   their viewport and the ten nearest, the rest folded into their blocks, at most ten batches a
 *   second. The room-wide batch (`frames`) is for listening agents, which scope it themselves.
 *
 * Pure and Worker-safe; `now` is injected.
 */
import type {
  LiveActor,
  LiveFieldSetFrame,
  LiveHelloFrame,
  LiveLocator,
  LivePatchFrame,
  LivePresence,
  LivePresenceDeltaFrame,
  LivePresenceFrame,
  LiveStepsFrame,
  LiveWelcomeFrame,
} from "@cloudhal/core-contracts";
import { DeltaQueue } from "./deltas.ts";
import {
  entryState,
  nextChange,
  presenceOf,
  type RoomEntry,
  sameActor,
  sameLocator,
  shownActivity,
} from "./entry.ts";
import { type FrameProblem, type LiveClaimClientFrame, parseClientFrame } from "./frames.ts";
import { PERSON_REMOVE_MS, PRESENCE_GAP_MS } from "./limits.ts";
import { type BlockPlaces, PresenceViews, type ViewerState } from "./presence-views.ts";
import { type NodeRollup, nodeLevel, RollupSchedule } from "./rollup.ts";
import { groupByRun, type LiveRun, type PresenceGroups } from "./runs.ts";
import { type RestoredConn, roomEntry, type SavedRoom, savedEntry } from "./saved.ts";
import { activityOfTool, stepOf, type ToolCall } from "./steps.ts";

export interface PresenceRoomOptions {
  siteId: string;
  node: LiveLocator["node"];
  now: () => number;
  /** The room's document version, for `welcome` (phase D's rooms hold a document). */
  version?: () => number | undefined;
  /**
   * A live body's top-level blocks (phase D6): which carets each person sees in full. The same
   * object while the body is unchanged; none while no body is live (every caret is then full).
   */
  places?: () => BlockPlaces | undefined;
}

/** Why a client frame changed nothing. */
export type RoomProblem = FrameProblem | "not_joined" | "wrong_node" | "server_activity";

/**
 * A frame read. `claim` is a phase B frame (`claim`, `release`, `takeover`, `stop`) for the
 * runtime's `Coordination`, `field` a `fieldSet` (phase C4a), `patch` a page `patch` (phase C4b)
 * and `steps` a batch of body steps (phase D3) for the runtime's room writes, which take them only
 * from an edit connection at `coordination` (`steps` at `bodies`): presence only counts any of
 * them as a heartbeat. A `hello` comes back with its `welcome` (`reply`), for a body room's
 * `bodyVersion`.
 */
export type ReceiveResult =
  | {
      ok: true;
      reply?: LiveWelcomeFrame;
      hello?: LiveHelloFrame;
      claim?: LiveClaimClientFrame;
      field?: LiveFieldSetFrame;
      patch?: LivePatchFrame;
      steps?: LiveStepsFrame;
    }
  | { ok: false; problem: RoomProblem };

export interface FlushResult {
  /**
   * The room-wide batch: every entry that changed, in full. Listening agents get it (they scope it
   * themselves); people's connections get `views`.
   */
  frames: LivePresenceDeltaFrame[];
  /** Each person's connection's own frames (phase D6), by connection; a quiet one is left out. */
  views: Map<string, LivePresenceDeltaFrame[]>;
  /** Connections silent past the removal window: the runtime closes them. */
  close: string[];
}

interface Connection {
  actorId: string;
  heard: number;
  /** The newest presence frame not applied yet (coalesced). */
  pending?: LivePresenceFrame;
  /** When this connection's last presence frame was applied. */
  applied: number;
  /** What this connection was sent of the room's presence (phase D6). */
  view: ViewerState;
}

export class PresenceRoom {
  readonly #siteId: string;
  readonly #node: LiveLocator["node"];
  readonly #now: () => number;
  readonly #version: () => number | undefined;
  readonly #entries = new Map<string, RoomEntry>();
  readonly #conns = new Map<string, Connection>();
  readonly #runs = new Map<string, LiveRun>();
  readonly #deltas = new DeltaQueue();
  readonly #rollup = new RollupSchedule();
  readonly #views: PresenceViews;

  constructor(options: PresenceRoomOptions) {
    this.#siteId = options.siteId;
    this.#node = { kind: options.node.kind, id: options.node.id };
    this.#now = options.now;
    this.#version = options.version ?? (() => undefined);
    const places = options.places ?? (() => undefined);
    this.#views = new PresenceViews(() => this.presence(), places);
  }

  /** The room's `seq`: the last frame it sent. */
  get seq(): number {
    return this.#deltas.seq;
  }

  /** Takes the room's next `seq` for a frame it sends besides presence (claims, work, notices). */
  nextSeq(): number {
    return this.#deltas.next();
  }

  /** How many entries are present. */
  get size(): number {
    return this.#entries.size;
  }

  /**
   * A person's connection opened (after the join token was checked). Their entry appears at
   * node level as `viewing`, or, on a reconnect inside the window, is restored as it was. The
   * connection views the room from here, before its `hello`: a flush in between sends it
   * `presenceDelta`s (its own entry first) ahead of the `welcome`, which then holds everyone at a
   * `seq` no lower than theirs, so a client resets to it (#831).
   */
  join(connId: string, actor: LiveActor): void {
    const now = this.#now();
    this.leave(connId, { gone: true });
    this.#conns.set(connId, this.#conn(actor.id, now));
    const entry = this.#entries.get(actor.id);
    if (entry && !entry.agent) {
      entry.conns.add(connId);
      if (!sameActor(entry.actor, actor)) {
        entry.actor = actor;
        this.#changed(entry, false);
      }
      this.#hear(entry, now);
      return;
    }
    this.#add({
      actor,
      agent: false,
      at: this.#nodeLocator(),
      activity: "viewing",
      since: now,
      heard: now,
      stalled: false,
      conns: new Set([connId]),
    });
  }

  /**
   * A connection closed. Its entry stays for the reconnect window unless `gone` (the person
   * closed the document) and no other connection of theirs is open.
   */
  leave(connId: string, options: { gone?: boolean } = {}): void {
    const conn = this.#conns.get(connId);
    if (!conn) return;
    this.#conns.delete(connId);
    const entry = this.#entries.get(conn.actorId);
    if (!entry || entry.agent) return;
    entry.conns.delete(connId);
    if (options.gone && entry.conns.size === 0) this.#remove(entry);
  }

  /** The person a connection belongs to, as their entry shows them (phase B's claim frames). */
  actorOf(connId: string): LiveActor | undefined {
    const conn = this.#conns.get(connId);
    return conn ? this.#entries.get(conn.actorId)?.actor : undefined;
  }

  /** A heartbeat (or the runtime's last auto-response time) from a connection. */
  heard(connId: string, at = this.#now()): void {
    const conn = this.#conns.get(connId);
    if (!conn || at <= conn.heard) return;
    conn.heard = at;
    const entry = this.#entries.get(conn.actorId);
    if (entry && !entry.agent) this.#hear(entry, at);
  }

  /**
   * One client frame, as text or parsed JSON. `hello` is answered with a `welcome`; the claim
   * frames are handed back (`claim`) for the runtime's `Coordination`, and `fieldSet` (`field`),
   * `patch` (`patch`) and `steps` (`steps`) for its room writes.
   */
  receive(connId: string, input: unknown): ReceiveResult {
    const conn = this.#conns.get(connId);
    if (!conn) return { ok: false, problem: "not_joined" };
    const parsed = parseClientFrame(input);
    if (!parsed.ok) return parsed;
    this.heard(connId);
    const frame = parsed.frame;
    if (frame.kind === "hello") {
      const presence = this.#views.welcome(conn.view);
      return { ok: true, reply: this.#deltas.welcome(presence, this.#version()), hello: frame };
    }
    if (frame.kind === "fieldSet") return { ok: true, field: frame };
    if (frame.kind === "patch") return { ok: true, patch: frame };
    if (frame.kind === "steps") return { ok: true, steps: frame };
    if (frame.kind !== "presence") return { ok: true, claim: frame };
    if (!this.#isHere(frame.at)) return { ok: false, problem: "wrong_node" };
    if (frame.activity === "stalled") return { ok: false, problem: "server_activity" };
    conn.pending = frame;
    this.#applyPending(conn, this.#now());
    return { ok: true };
  }

  /**
   * An agent's tool call on this node, after the policy decision (allowed or refused). The
   * activity follows from the tool unless the call names one; `step` is built from the tool's
   * name. With `run`, the agent's run is known to be open. False when the locator is elsewhere.
   */
  touch(actor: LiveActor, at: LiveLocator, call: ToolCall, run?: LiveRun): boolean {
    if (!this.#isHere(at)) return false;
    if (run && actor.runId === run.runId) this.openRun(run);
    const now = this.#now();
    const activity = call.activity ?? activityOfTool(call.tool);
    const step = stepOf(call);
    const entry = this.#entries.get(actor.id);
    if (!entry?.agent) {
      if (entry) this.#remove(entry);
      const added: RoomEntry = {
        actor,
        agent: true,
        at,
        activity,
        since: now,
        heard: now,
        stalled: false,
        conns: new Set(),
      };
      if (step !== undefined) added.step = step;
      this.#add(added);
      return true;
    }
    const before = shownActivity(entry);
    const moved =
      !sameLocator(entry.at, at) || !sameActor(entry.actor, actor) || entry.step !== step;
    entry.actor = actor;
    entry.at = at;
    entry.activity = activity;
    if (step === undefined) delete entry.step;
    else entry.step = step;
    entry.heard = now;
    entry.stalled = false;
    if (shownActivity(entry) !== before) this.#changed(entry, true, now);
    else if (moved) this.#changed(entry, false);
    return true;
  }

  /** A run is open (`open_run`, `begin_run`): its agents stay while it lasts. */
  openRun(run: LiveRun): void {
    const known = this.#runs.get(run.runId);
    if (known && known.parentRunId === run.parentRunId && known.label === run.label) return;
    this.#runs.set(run.runId, { ...run });
    this.#rollup.changed();
  }

  /** A run closed: its agents linger 90 s after their last call, then go. */
  closeRun(runId: string): void {
    if (this.#runs.delete(runId)) this.#rollup.changed();
  }

  /** What the runtime saves to survive a loss of memory (hibernation, eviction). */
  save(): SavedRoom {
    return {
      seq: this.#deltas.seq,
      entries: [...this.#entries.values()].map(savedEntry),
      runs: this.runs(),
    };
  }

  /**
   * Rebuilds a fresh room from what was saved and the connections the runtime still holds. Nothing
   * is sent: clients saw all of it already. `seq` continues from the saved one, or `seq` when the
   * runtime knows a later one. Returns the connections whose actor was not saved (they joined
   * after the last save); the runtime closes them so they join again.
   */
  restore(saved: SavedRoom, conns: readonly RestoredConn[], seq = 0): string[] {
    if (this.#entries.size > 0 || this.#conns.size > 0)
      throw new Error("restore needs a fresh room");
    this.#deltas.resume(Math.max(saved.seq, seq));
    for (const run of saved.runs) this.#runs.set(run.runId, { ...run });
    for (const raw of saved.entries) {
      if (this.#isHere(raw.at)) this.#entries.set(raw.actor.id, roomEntry(raw));
    }
    const unknown: string[] = [];
    for (const conn of conns) {
      const entry = this.#entries.get(conn.actorId);
      if (!entry || entry.agent) {
        unknown.push(conn.connId);
        continue;
      }
      entry.conns.add(conn.connId);
      const heard = Math.max(entry.heard, conn.heard ?? -Infinity);
      entry.heard = heard;
      this.#conns.set(conn.connId, this.#conn(conn.actorId, heard));
    }
    // The lobby may have dropped this node while the room was away: push once on wake.
    if (this.#entries.size > 0) this.#rollup.changed();
    return unknown;
  }

  /** Applies timers and coalesced frames due at `now`, and returns the batch to send. */
  flush(): FlushResult {
    const now = this.#now();
    const close: string[] = [];
    for (const [connId, conn] of this.#conns) {
      if (now - conn.heard >= PERSON_REMOVE_MS) {
        close.push(connId);
        this.leave(connId);
      } else this.#applyPending(conn, now);
    }
    for (const entry of [...this.#entries.values()]) this.#age(entry, now);
    const frames = this.#deltas.flush();
    const viewers = [...this.#conns].map(([id, c]): [string, ViewerState] => [id, c.view]);
    const views = this.#views.flush(viewers, now, frames, () => this.#deltas.next());
    return { frames, views, close };
  }

  /**
   * A `welcome` of everyone present now, every caret in full (listening agents fold them
   * themselves); a person's `hello` is answered with their own view instead.
   */
  welcome(_hello?: LiveHelloFrame): LiveWelcomeFrame {
    return this.#deltas.welcome(this.presence(), this.#version());
  }

  /** Everyone present, people first. */
  presence(): LivePresence[] {
    const entries = [...this.#entries.values()];
    entries.sort((a, b) => Number(a.agent) - Number(b.agent));
    return entries.map(presenceOf);
  }

  /** Presence grouped by run, child runs under their parents. */
  groups(): PresenceGroups {
    return groupByRun(this.presence(), this.#runs);
  }

  /** The open runs this room knows of. */
  runs(): LiveRun[] {
    return [...this.#runs.values()];
  }

  /** The roll-up for the lobby when one is due (then counted as pushed), else nothing. */
  takeRollup(): NodeRollup | undefined {
    const now = this.#now();
    const occupied = this.#entries.size > 0;
    if (!this.#rollup.due(now, occupied)) return undefined;
    this.#rollup.pushed(now);
    const presence = this.presence();
    const here = new Set(presence.map((entry) => entry.actor.runId));
    return {
      siteId: this.#siteId,
      node: { ...this.#node },
      presence: presence.map(nodeLevel),
      runs: this.runs().filter((run) => here.has(run.runId)),
    };
  }

  /** When the runtime should wake the room next (a timer, a coalesced frame, a roll-up). */
  nextWake(): number | undefined {
    const now = this.#now();
    let next = this.#rollup.nextAt(this.#entries.size > 0);
    const consider = (at: number): void => {
      if (next === undefined || at < next) next = at;
    };
    for (const entry of this.#entries.values())
      consider(nextChange(entry, now, this.#runOpen(entry)));
    for (const conn of this.#conns.values()) {
      if (conn.pending) consider(conn.applied + PRESENCE_GAP_MS);
      consider(conn.heard + PERSON_REMOVE_MS);
    }
    const views = this.#views.nextWake(
      [...this.#conns.values()].map((c) => c.view),
      now,
    );
    if (views !== undefined) consider(views);
    return next;
  }

  #applyPending(conn: Connection, now: number): void {
    const frame = conn.pending;
    if (!frame || now - conn.applied < PRESENCE_GAP_MS) return;
    delete conn.pending;
    conn.applied = now;
    this.#views.viewport(conn.view, frame.viewport);
    const entry = this.#entries.get(conn.actorId);
    if (!entry || entry.agent) return;
    const before = shownActivity(entry);
    const moved = !sameLocator(entry.at, frame.at);
    entry.at = frame.at;
    entry.activity = frame.activity;
    entry.stalled = false;
    if (shownActivity(entry) !== before) this.#changed(entry, true, now);
    else if (moved) this.#changed(entry, false);
  }

  /** Applies an entry's timers at `now`. */
  #age(entry: RoomEntry, now: number): void {
    const state = entryState(entry, now, this.#runOpen(entry));
    if (state === "gone") {
      this.#remove(entry);
      for (const connId of entry.conns) this.#conns.delete(connId);
    } else if (state === "stalled" && !entry.stalled) {
      entry.stalled = true;
      this.#changed(entry, true, now);
    }
  }

  #hear(entry: RoomEntry, at: number): void {
    if (at > entry.heard) entry.heard = at;
    if (entry.stalled && entryState(entry, at, false) === "live") {
      entry.stalled = false;
      this.#changed(entry, true, at);
    }
  }

  #runOpen(entry: RoomEntry): boolean {
    const runId = entry.actor.runId;
    return runId !== undefined && this.#runs.has(runId);
  }

  #isHere(at: LiveLocator): boolean {
    return (
      at.siteId === this.#siteId && at.node.kind === this.#node.kind && at.node.id === this.#node.id
    );
  }

  /** A connection, its view starting from what the room shows now. */
  #conn(actorId: string, now: number): Connection {
    return { actorId, heard: now, applied: -Infinity, view: this.#views.viewer(now) };
  }

  #nodeLocator(): LiveLocator {
    return { siteId: this.#siteId, node: { ...this.#node } };
  }

  #add(entry: RoomEntry): void {
    this.#entries.set(entry.actor.id, entry);
    this.#changed(entry, true);
  }

  #remove(entry: RoomEntry): void {
    if (this.#entries.get(entry.actor.id) !== entry) return;
    this.#entries.delete(entry.actor.id);
    this.#views.changed();
    this.#deltas.remove({ actorId: entry.actor.id, node: { ...this.#node } });
    this.#rollup.changed();
  }

  /** Queues an entry's upsert; `activity` when the shown activity changed (the lobby cares). */
  #changed(entry: RoomEntry, activity: boolean, at?: number): void {
    if (activity) {
      if (at !== undefined) entry.since = at;
      this.#rollup.changed();
    }
    this.#views.changed();
    this.#deltas.upsert({ actorId: entry.actor.id, node: this.#node }, () =>
      this.#entries.get(entry.actor.id) === entry ? presenceOf(entry) : undefined,
    );
  }
}
