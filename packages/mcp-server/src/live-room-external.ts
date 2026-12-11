/**
 * Writes that did not go through the room (RFC-0058 §5, phase C5): a REST save from an old client,
 * an import or `cloudhal push`, a field operation, an accepted proposal. The store tells the
 * node's room (`@cloudhal/core-ts`'s `LiveObserver`), which runs this in people's lane.
 *
 * - **Before the write** (`yieldTo`): when the write touches what the room changed and has not
 *   checkpointed (by id: page sections, entry body blocks, other non-field keys; live fields merge
 *   instead, `touchesUnflushed`; a live body's unsaved steps, D3) and is based on the room's last checkpoint, the room checkpoints
 *   now. The write's CAS then fails as the store's would (409) and the writer reads the node again,
 *   with the room's ops in it. A checkpoint that fails leaves the write to go on as before.
 * - **After the commit** (`fold`): the room reads the stored node. The one it last loaded or
 *   stored itself (its own checkpoint told back, an echo) changes nothing. Otherwise the fields merge (`FieldRegister.mergeExternal`:
 *   a field only the store changed is taken, one both changed keeps the room's value and the writer
 *   is told `merged_live`), the node is loaded again with the room's unsaved ops applied on top (as
 *   after a refused checkpoint; a live body takes the write as steps by its writer), and everyone hears `changed {rev, changed[], actor, via}` first,
 *   then the fields as a `fieldDelta` by the writer, and a page's new draft as one `pagePatched` at
 *   a new version (the difference from the draft the tabs held, sections and components by id).
 * - **Met by a checkpoint** (`reloaded`, #702): a write the store stopped waiting for the room on
 *   (`LIVE_OBSERVER_BUDGET_MS`) may commit before the room's checkpoint, which then fails its CAS.
 *   The room loads the node, says `changed` by the writer the stored node names
 *   (`live-room-outside.ts`) and takes the write in by that writer; the store's later fold of the
 *   same `rev` is an echo.
 * - A room that has not loaded its node holds nothing to fold: the runtime tells the people there
 *   the node changed (`nodeChangedFrame`) and their next load reads the store.
 */
import type {
  Actor,
  ContentEntry,
  LiveActor,
  LiveChangedFrame,
  LiveFieldChange,
  LiveLocator,
  LiveNotice,
  LiveWriteVia,
  Page,
} from "@cloudhal/core-contracts";
import type { ListenedNode } from "@cloudhal/core-ts/live";
import {
  actorColor,
  changedParts,
  liveFieldsOf,
  nonEmpty,
  pageDiff,
  touchesUnflushed,
} from "@cloudhal/core-ts/live";
import type { LiveNode } from "./live.ts";
import type { RoomFields } from "./live-room-fields.ts";
import type { HeldNode } from "./live-room-graph.ts";
import { outsideWriter } from "./live-room-outside.ts";
import type { RoomPages } from "./live-room-pages.ts";
import type { RoomWrites } from "./live-room-writes.ts";

/** An outside write that committed `rev` (the room knows its node). */
export interface ExternalChange {
  rev: number;
  actor: Actor;
  via: LiveWriteVia;
}

/** What the room did with it: `live` when it holds the node; the notices for the writer. */
export interface ExternalAnswer {
  live: boolean;
  notices: LiveNotice[];
}

/** A write about to commit outside the room: the node as it will be written. */
export interface YieldRequest {
  next: Page | ContentEntry;
}

/** `live` when the room holds the node; `checkpointed` when it wrote its ops first. */
export interface YieldAnswer {
  live: boolean;
  checkpointed: boolean;
}

/** A `changed` frame before the runtime numbers it. */
export type Changed = Omit<LiveChangedFrame, "seq">;

/** The room's state the fold reads and changes (`RoomWrites`). */
export interface ExternalHost {
  siteId: string;
  node: LiveNode;
  now(): number;
  held(): HeldNode | undefined;
  /** The node as the store held it when the room last loaded or checkpointed it. */
  stored(): HeldNode | undefined;
  load(): Promise<HeldNode>;
  /** The `rev` of the room's last checkpoint or load, and how many ops wait for the next. */
  log(): { rev: number; size: number };
  /** Loads `node` as the room's base and applies the waiting ops again on top. */
  /** Loads `node` again with the room's ops on top; a live body takes its change by `actor`. */
  reapply(node: HeldNode, actor?: Actor): Promise<void>;
  fields(): RoomFields | undefined;
  pages(): RoomPages | undefined;
  /** A version for a change that is in the store already (`OpLog.skip`). */
  skip(): number;
  /** Writes the log's meta to room storage (after `skip`). */
  saveMeta(): void;
  checkpoint(): Promise<void>;
  enqueue<T>(work: () => Promise<T>): Promise<T>;
  /** The write would replace body steps the room has not checkpointed (D3). */
  bodyTouched(next: Page | ContentEntry): boolean;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const VIA: ReadonlySet<string> = new Set([
  "studio",
  "mcp",
  "api",
  "import",
  "ai-command",
  "proposal",
]);

/** The actor a room shows for an outside write (its writer, with its colour). */
export const liveActorOf = (actor: Actor): LiveActor => ({
  kind: actor.kind,
  id: actor.id,
  name: actor.name ?? actor.id,
  color: actorColor(actor.id),
});

/** An `ExternalChange` as the room's endpoint takes it (from the deployment's own store). */
export function parseExternal(body: unknown): ExternalChange | undefined {
  if (!isRecord(body) || !Number.isInteger(body.rev) || !isRecord(body.actor)) return undefined;
  const { kind, id, name } = body.actor;
  if (kind !== "human" && kind !== "agent" && kind !== "system") return undefined;
  if (typeof id !== "string" || (name !== undefined && typeof name !== "string")) return undefined;
  if (typeof body.via !== "string" || !VIA.has(body.via)) return undefined;
  const actor: Actor = typeof name === "string" ? { kind, id, name } : { kind, id };
  return { rev: body.rev as number, actor, via: body.via as LiveWriteVia };
}

/** A `YieldRequest` as the room's endpoint takes it. */
export function parseYield(body: unknown): YieldRequest | undefined {
  if (!isRecord(body) || !isRecord(body.next)) return undefined;
  const next = body.next;
  if (typeof next.id !== "string" || typeof next.siteId !== "string") return undefined;
  if (!Number.isInteger(next.rev)) return undefined;
  if (!Array.isArray(next.sections) && !isRecord(next.body)) return undefined;
  return { next: next as unknown as Page | ContentEntry };
}

/** For a room that holds nothing of the node: the whole node changed. */
export function nodeChangedFrame(
  at: { siteId: string; node: LiveNode },
  change: ExternalChange,
): Changed {
  return {
    schemaVersion: 1,
    kind: "changed",
    rev: change.rev,
    changed: [{ siteId: at.siteId, node: { kind: at.node.kind, id: at.node.id } }],
    actor: liveActorOf(change.actor),
    via: change.via,
  };
}

/** The same stored node (by `rev` and `updatedAt`). */
const sameStored = (a: HeldNode, b: HeldNode) =>
  a.node.rev === b.node.rev && a.node.updatedAt === b.node.updatedAt;

/** A page op the fields carry (`fieldDelta`), not the draft's patch. */
const isFieldOp = (path: string) =>
  path === "/title" || path.startsWith("/title/") || path === "/seo" || path.startsWith("/seo/");

export class RoomExternal {
  readonly #h: ExternalHost;
  #out: Changed[] = [];

  constructor(host: ExternalHost) {
    this.#h = host;
  }

  /** True when a `changed` frame waits to be sent. */
  get waiting(): boolean {
    return this.#out.length > 0;
  }

  /** The `changed` frames to send, in order (they go out before the batch's other frames). */
  take(): Changed[] {
    return this.#out.splice(0);
  }

  /** A `changed` frame for the next batch (a room that holds nothing to fold). */
  tell(frame: Changed): void {
    this.#out.push(frame);
  }

  /** The store's `rev` of the node as the room last loaded or stored it. */
  get rev(): number | undefined {
    return this.#h.stored()?.node.rev;
  }

  /** See the module comment (before the write). */
  yieldTo(request: YieldRequest): Promise<YieldAnswer> {
    return this.#h.enqueue(async () => {
      const held = this.#h.held();
      const stored = this.#h.stored();
      const log = this.#h.log();
      if (!held || !stored) return { live: false, checkpointed: false };
      if (log.size === 0 || request.next.rev !== log.rev)
        return { live: true, checkpointed: false };
      const touched =
        touchesUnflushed(stored.node, held.node, request.next) || this.#h.bodyTouched(request.next);
      if (!touched) return { live: true, checkpointed: false };
      await this.#h.checkpoint();
      return { live: true, checkpointed: this.#h.log().rev !== log.rev };
    });
  }

  /** See the module comment (after the commit). */
  fold(change: ExternalChange): Promise<ExternalAnswer> {
    return this.#h.enqueue(() => this.#fold(change));
  }

  /**
   * The room's checkpoint met a `rev` it did not write (#702: an outside write the store stopped
   * waiting for, §5's budget). Run in the room's queue, as the checkpoint is: the node is loaded
   * again and everyone hears `changed` by the write's writer as the stored node names it
   * (`outsideWriter`), then the waiting ops are applied on top and a live body takes the write as
   * steps by that writer. The store's `nodeChanged` for the same `rev` then meets an echo: no
   * second `changed`, nothing applied twice.
   */
  async reloaded(): Promise<void> {
    const before = this.#h.stored();
    const stored = await this.#h.load();
    if (!before || sameStored(before, stored)) return this.#h.reapply(stored);
    const writer = outsideWriter(before.node, stored.node);
    const at = { siteId: this.#h.siteId, node: { kind: this.#h.node.kind, id: this.#h.node.id } };
    this.#out.push({
      schemaVersion: 1,
      kind: "changed",
      rev: stored.node.rev,
      changed: nonEmpty(changedParts(at, before.node, stored.node) as LiveLocator[]),
      actor: liveActorOf(writer.actor),
      via: writer.via,
    });
    await this.#h.reapply(stored, writer.actor);
  }

  async #fold(change: ExternalChange): Promise<ExternalAnswer> {
    const before = this.#h.stored();
    if (!this.#h.held() || !before) return { live: false, notices: [] };
    const stored = await this.#h.load();
    // The node the room last loaded or stored (its own checkpoint, or a write its refused
    // checkpoint took in already, `reloaded`: an echo). By content, not by `rev`: an import may
    // write an older one.
    if (sameStored(before, stored)) return { live: true, notices: [] };
    const actor = liveActorOf(change.actor);
    const at = { siteId: this.#h.siteId, node: { kind: this.#h.node.kind, id: this.#h.node.id } };
    const changed = changedParts(at, before.node, stored.node);
    const draft = this.#h.pages()?.sequencer.page;
    const merge = await this.#h
      .fields()
      ?.register.mergeExternal(liveFieldsOf(stored.node), { actor, now: this.#h.now() });
    await this.#h.reapply(stored, change.actor);
    this.#out.push({
      schemaVersion: 1,
      kind: "changed",
      rev: stored.node.rev,
      changed: nonEmpty(changed as LiveLocator[]),
      actor,
      via: change.via,
    });
    if (merge?.changes.length) this.#h.fields()?.external(merge.changes as LiveFieldChange[]);
    const pages = this.#h.pages();
    if (draft && pages) {
      const next = pages.sequencer.page;
      const ops = pageDiff(draft, next).ops.filter((op) => !isFieldOp(op.path));
      if (ops.length > 0) {
        pages.external({ version: this.#h.skip(), page: next, ops, actor });
        this.#h.saveMeta();
      }
    }
    return { live: true, notices: merge?.notice ? [merge.notice] : [] };
  }
}

/** Where a room is, as its runtime names it. */
interface RoomAt {
  siteId: string;
  node: LiveNode;
}

/**
 * A runtime's room told of an outside write (`POST /external`, Node's rooms): folded in; a room
 * that holds nothing of the node but has people or listeners tells them the node changed.
 */
export async function externalInRoom(input: {
  writes: RoomWrites;
  at: RoomAt;
  /** People or listening agents are in the room. */
  present: boolean;
  change: ExternalChange;
}): Promise<ExternalAnswer> {
  const answer = await input.writes.external.fold(input.change);
  if (answer.live || !input.present) return answer;
  input.writes.external.tell(nodeChangedFrame(input.at, input.change));
  return { live: true, notices: [] };
}

/** The batch's `changed` frames, numbered: sent before its field and page frames. */
export function changedFrames(writes: RoomWrites, nextSeq: () => number): LiveChangedFrame[] {
  return writes.external.take().map((frame) => ({ ...frame, seq: nextSeq() }));
}

/** The room's node and stored `rev` for its listeners' summaries (`listenerBatch`'s `node`). */
export function listenedNode(writes: RoomWrites | undefined, at: RoomAt): ListenedNode | undefined {
  const rev = writes?.external.rev;
  return rev === undefined ? undefined : { siteId: at.siteId, node: at.node, rev };
}
