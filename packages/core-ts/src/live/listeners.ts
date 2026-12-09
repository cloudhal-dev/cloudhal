/**
 * What a listening agent hears from a room (RFC-0058 §6a.1, §6a.6): interest management inside
 * the room. People's sockets get every frame, batched every 50 ms, because they hold the
 * document; a listener gets only the frames about its scopes, plus at most once a second a
 * `digest` of the rest (the blocks changed outside its scopes and how many are present).
 *
 * - **Scoped frames.** A presence entry, a claim or a work item reaches a listener when its
 *   locator (or scope) overlaps one of the listener's scopes (`overlaps`, the claims' rule); no
 *   scopes is the whole node. An entry that moves out of the scopes, or ends, is removed for the
 *   listener if it was told of it, so its picture stays right without the rest of the room.
 * - **What agents see of people** is what `get_activity` shows them: never a caret or selection
 *   (`range`) and never an avatar.
 * - **Notices** for the listening actor (a granted claim, a preemption, B4b's `save_refused`) go
 *   on its stream and are taken from its mailbox (`Coordination.takeMail`). Replies take from the
 *   same mailbox (`noticesFor`), so each notice reaches the agent once: on whichever comes first,
 *   its next call or the room's next tick. An agent with several streams on the room gets the
 *   one notice on each under one `seq`.
 * - **Changes** (§5, phase C5): where the document changed, never what to (`listener-changes.ts`):
 *   a `changed` frame's locators in the scopes; the blocks outside them go in the digest.
 * - At most `ROOM_LISTENER_CAP` listeners per room; the runtime refuses more (`listen_full`).
 *
 * Pure and Worker-safe; the runtime (the Durable Object, Node's rooms) owns sockets and timers.
 */
import type {
  LiveActor,
  LiveChangedFrame,
  LiveClaim,
  LiveDigestFrame,
  LiveFrame,
  LiveLocator,
  LivePresence,
  LivePresenceDeltaFrame,
  LiveWelcomeFrame,
  LiveWorkItem,
} from "@cloudhal/core-contracts";
import type { Coordination } from "./coordination.ts";
import { keyOf, presenceKey } from "./deltas.ts";
import { DIGEST_MS, FRAME_ITEMS, ROOM_LISTENER_CAP } from "./limits.ts";
import { type ListenedNode, listenedFrames } from "./listener-changes.ts";
import { nonEmpty, noticeFrame } from "./notices.ts";
import type { PresenceRoom } from "./presence-room.ts";
import { overlaps } from "./scopes.ts";
import type { RoomWriteAnswer } from "./write-types.ts";

/** One listener as the room keeps it. */
export interface ListenerSpec {
  /** Unique in the room (the relay's id for the stream). */
  id: string;
  /** The listening agent (its notices come on the stream). */
  actorId: string;
  /** Locators on the room's node; none is the whole node. */
  scopes: LiveLocator[];
}

export interface PresenceCounts {
  people: number;
  agents: number;
}

const BLOCK = /^blk_[0-9A-Za-z]{8,24}$/;

/** An actor as agents see it: no avatar (people's pictures stay in Studio). */
function agentView(actor: LiveActor): LiveActor {
  const { avatar: _avatar, ...rest } = actor;
  return rest;
}

/** A presence entry as agents see it: no caret or selection, no avatar. */
function presenceView(entry: LivePresence): LivePresence {
  const { range: _range, ...at } = entry.at;
  return { ...entry, actor: agentView(entry.actor), at };
}

const claimView = (claim: LiveClaim): LiveClaim => ({ ...claim, actor: agentView(claim.actor) });
const workView = (item: LiveWorkItem): LiveWorkItem => ({
  ...item,
  createdBy: agentView(item.createdBy),
});

/** People and agents present, as a digest counts them. */
export function presenceCounts(presence: readonly LivePresence[]): PresenceCounts {
  let people = 0;
  for (const p of presence) if (p.actor.kind === "human") people += 1;
  return { people, agents: presence.length - people };
}

/** The blocks an applied room write changed, added or removed (`edit_body`'s reply). */
export function changedBlocksOf(answer: RoomWriteAnswer): string[] {
  if (answer.status !== "applied") return [];
  const out = new Set<string>();
  for (const key of ["changed", "added", "removed"] as const) {
    const list = answer.result[key];
    if (!Array.isArray(list)) continue;
    for (const id of list) if (typeof id === "string" && BLOCK.test(id)) out.add(id);
  }
  return [...out];
}

/** One listener's view of the room: what it was told, and what its next digest says. */
export class ListenerView {
  readonly spec: ListenerSpec;
  readonly #presence = new Set<string>();
  readonly #claims = new Set<string>();
  readonly #work = new Set<string>();
  readonly #changed = new Set<string>();
  #counts: PresenceCounts | undefined;
  #countsDirty = true;
  #digestAt = Number.NEGATIVE_INFINITY;

  constructor(spec: ListenerSpec) {
    this.spec = { ...spec, scopes: spec.scopes.map((s) => ({ ...s, node: { ...s.node } })) };
  }

  /** True when `at` is inside the listener's scopes. */
  covers(at: LiveLocator): boolean {
    const scopes = this.spec.scopes;
    return scopes.length === 0 || scopes.some((s) => overlaps(s, at));
  }

  #coversScope(scope: readonly LiveLocator[]): boolean {
    return scope.some((at) => this.covers(at));
  }

  /** The room now, scoped: what the listener hears first (and again after a room's wake). */
  welcome(frame: LiveWelcomeFrame): LiveWelcomeFrame {
    this.#presence.clear();
    this.#claims.clear();
    this.#work.clear();
    const presence = frame.presence.filter((p) => this.covers(p.at));
    for (const p of presence) this.#presence.add(presenceKey(keyOf(p)));
    const claims = (frame.claims ?? []).filter((c) => this.#coversScope(c.scope));
    for (const c of claims) this.#claims.add(c.id);
    const work = (frame.workItems ?? []).filter((w) => this.#coversScope(w.scope));
    for (const w of work) this.#work.add(w.id);
    this.#countsDirty = true;
    return {
      schemaVersion: 1,
      kind: "welcome",
      seq: frame.seq,
      ...(frame.version !== undefined ? { version: frame.version } : {}),
      presence: presence.map(presenceView),
      claims: claims.map(claimView),
      workItems: work.map(workView),
    };
  }

  /** The scoped part of one frame the room sends people, or nothing. */
  route(frame: LiveFrame): LiveFrame | undefined {
    switch (frame.kind) {
      case "presenceDelta":
        this.#countsDirty = true;
        return this.#presenceDelta(frame);
      case "claimDelta": {
        const d = this.#delta(frame.upsert, frame.remove, this.#claims);
        return d ? { ...frame, upsert: d.upsert.map(claimView), remove: d.remove } : undefined;
      }
      case "workDelta": {
        const d = this.#delta(frame.upsert, frame.remove, this.#work);
        return d ? { ...frame, upsert: d.upsert.map(workView), remove: d.remove } : undefined;
      }
      case "changed":
        return this.#changedFrame(frame);
      default:
        // Build events, welcomes and refusals are a person's; notices come by actor.
        return undefined;
    }
  }

  #presenceDelta(frame: LivePresenceDeltaFrame): LivePresenceDeltaFrame | undefined {
    const upsert: LivePresence[] = [];
    const remove: LivePresenceDeltaFrame["remove"] = [];
    for (const p of frame.upsert) {
      const key = keyOf(p);
      const k = presenceKey(key);
      if (this.covers(p.at)) {
        this.#presence.add(k);
        upsert.push(presenceView(p));
      } else if (this.#presence.delete(k)) remove.push(key);
    }
    for (const key of frame.remove) if (this.#presence.delete(presenceKey(key))) remove.push(key);
    if (upsert.length === 0 && remove.length === 0) return undefined;
    return { ...frame, upsert, remove };
  }

  /** The locators in scope; the blocks outside go in the next digest. */
  #changedFrame(frame: LiveChangedFrame): LiveChangedFrame | undefined {
    const inScope = frame.changed.filter((at) => this.covers(at));
    for (const at of frame.changed)
      if (at.block !== undefined && !inScope.includes(at)) this.changed([at.block], at);
    if (inScope.length === 0) return undefined;
    return { ...frame, changed: nonEmpty(inScope), actor: agentView(frame.actor) };
  }

  /** Claims or work items: the ones in scope, and removes for what the listener knew. */
  #delta<T extends { id: string; scope: LiveLocator[] }>(
    upserts: readonly T[],
    removes: readonly string[],
    known: Set<string>,
  ): { upsert: T[]; remove: string[] } | undefined {
    const upsert: T[] = [];
    const remove: string[] = [];
    for (const item of upserts) {
      if (this.#coversScope(item.scope)) {
        known.add(item.id);
        upsert.push(item);
      } else if (known.delete(item.id)) remove.push(item.id);
    }
    for (const id of removes) if (known.delete(id)) remove.push(id);
    return upsert.length === 0 && remove.length === 0 ? undefined : { upsert, remove };
  }

  /** Blocks a write changed: those outside the scopes go in the next digest. */
  changed(blocks: readonly string[], at: Pick<LiveLocator, "siteId" | "node">): void {
    for (const block of blocks) {
      if (this.#changed.size >= FRAME_ITEMS) return;
      if (!this.covers({ siteId: at.siteId, node: at.node, block })) this.#changed.add(block);
    }
  }

  /** True when a digest would say something. */
  get pending(): boolean {
    return this.#changed.size > 0 || this.#countsDirty;
  }

  /** When the next digest may go. */
  get digestDue(): number {
    return this.#digestAt + DIGEST_MS;
  }

  /** The digest, when one is due and something changed since the last. */
  digest(seq: number, counts: PresenceCounts, now: number): LiveDigestFrame | undefined {
    if (!this.pending || now < this.digestDue) return undefined;
    const same =
      this.#counts !== undefined &&
      this.#counts.people === counts.people &&
      this.#counts.agents === counts.agents;
    this.#countsDirty = false;
    if (same && this.#changed.size === 0) return undefined;
    const changedBlocks = [...this.#changed];
    this.#changed.clear();
    this.#counts = { ...counts };
    this.#digestAt = now;
    return { schemaVersion: 1, kind: "digest", seq, changedBlocks, presenceCounts: { ...counts } };
  }
}

/** A room's listeners (§6a.1): at most `cap`, by id. */
export class RoomListeners {
  readonly #views = new Map<string, ListenerView>();
  readonly #cap: number;

  constructor(cap: number = ROOM_LISTENER_CAP) {
    this.#cap = cap;
  }

  get size(): number {
    return this.#views.size;
  }

  get full(): boolean {
    return this.#views.size >= this.#cap;
  }

  /** A new listener, or nothing when the room is full (or the id is taken). */
  add(spec: ListenerSpec): ListenerView | undefined {
    if (this.full || this.#views.has(spec.id)) return undefined;
    const view = new ListenerView(spec);
    this.#views.set(spec.id, view);
    return view;
  }

  get(id: string): ListenerView | undefined {
    return this.#views.get(id);
  }

  remove(id: string): void {
    this.#views.delete(id);
  }

  views(): ListenerView[] {
    return [...this.#views.values()];
  }

  /** A write's changed blocks, for every listener's digest. */
  changed(blocks: readonly string[], at: Pick<LiveLocator, "siteId" | "node">): void {
    if (blocks.length === 0) return;
    for (const view of this.#views.values()) view.changed(blocks, at);
  }

  /** When a digest is next due, if any listener has one waiting. */
  nextWake(): number | undefined {
    let wake: number | undefined;
    for (const view of this.#views.values()) {
      if (!view.pending) continue;
      const at = view.digestDue;
      if (wake === undefined || at < wake) wake = at;
    }
    return wake;
  }
}

/**
 * One batch for every listener: the scoped part of the frames people get, the listener's
 * notices, and its digest when due. Listeners with nothing to hear are left out.
 */
export function listenerBatch(input: {
  listeners: RoomListeners;
  room: PresenceRoom;
  coord: Coordination;
  frames: readonly LiveFrame[];
  now: number;
  /** The room's node and stored `rev`: with it, the document's changes are summed up too. */
  node?: ListenedNode | undefined;
}): Map<string, LiveFrame[]> {
  const { listeners, room, coord, now } = input;
  const out = new Map<string, LiveFrame[]>();
  if (listeners.size === 0) return out;
  const frames = listenedFrames(input.frames, input.node);
  const counts = presenceCounts(room.presence());
  const mail = new Map<string, LiveFrame[]>();
  for (const view of listeners.views()) {
    const list: LiveFrame[] = [];
    for (const frame of frames) {
      const scoped = view.route(frame);
      if (scoped) list.push(scoped);
    }
    const actorId = view.spec.actorId;
    if (!mail.has(actorId))
      mail.set(
        actorId,
        coord.takeMail(actorId).map((n) => noticeFrame(room.nextSeq(), n)),
      );
    list.push(...(mail.get(actorId) ?? []));
    const digest = view.digest(room.seq, counts, now);
    if (digest) list.push(digest);
    if (list.length > 0) out.set(view.spec.id, list);
  }
  return out;
}

/** The scoped `welcome` a new listener hears first. */
export function listenerWelcome(
  view: ListenerView,
  room: PresenceRoom,
  coord: Coordination,
): LiveWelcomeFrame {
  return view.welcome({ ...room.welcome(), ...coord.welcome() });
}
