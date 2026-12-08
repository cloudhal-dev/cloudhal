/**
 * A live room's fields (RFC-0058 §4, phase C4a): the node's `FieldRegister` beside the room's held
 * node, and what the room owes its clients about them. `RoomWrites` keeps one per node it holds;
 * every field change, a person's `fieldSet` or an agent's call, goes through `register`, so a
 * person and an agent on one field are last writer wins with `field_moved`.
 *
 * - **Opened from the store.** The register starts from the stored node (`liveFieldsOf`), checked
 *   against its collection's field definitions (RFC-0041), its translation's original and the
 *   store's block registry, as the store's writer checks them.
 * - **Sent once durable.** A change waits here with its op's `seq` until the runtime says that op
 *   is durable (`take(durable)`): in room storage on a Durable Object, in the store on Node. So a
 *   `fieldDelta` is never sent for a set a crash could still lose.
 * - **Saved once stored.** A field's latest change is `touched` until a checkpoint holding it lands;
 *   then the field is reported saved (`notice {code: "saved", fields}`), after its `fieldDelta`.
 */
import type {
  ContentEntry,
  LiveActor,
  LiveFieldChange,
  LiveFieldPath,
  LiveValueHash,
  Page,
} from "@cloudhal/core-contracts";
import { canonicalJson, type SiteGraphStore } from "@cloudhal/core-ts";
import { fieldDefinitions } from "@cloudhal/core-ts/fields";
import {
  FIELD_SET_OP,
  FieldRegister,
  type FieldRules,
  type FieldSetInput,
  type FieldWrite,
  type LiveFieldMovedNotice,
  type LiveFieldValues,
  type LoggedOp,
  liveFieldsOf,
  withLiveFields,
} from "@cloudhal/core-ts/live";
import { ToolError } from "./common.ts";
import type { HeldNode } from "./live-room-graph.ts";

/** A base no value hashes to: the writer did not see the room's current value. */
export const STALE: LiveValueHash = "";

/**
 * An agent's write over a field someone else changed in the last 5 s that the agent had not seen:
 * refused, and the reply carries the `field_moved` notice with the current value.
 */
export class FieldMovedError extends ToolError {
  readonly notice: LiveFieldMovedNotice;

  constructor(notice: LiveFieldMovedNotice) {
    super(
      "conflict",
      `${notice.field} was changed a moment ago by ${notice.by.name ?? notice.by.id}, after the version you read; read the node again and decide whether your change still applies`,
      { code: "field_moved", field: notice.field, hash: notice.hash },
    );
    this.notice = notice;
  }
}

/**
 * A person's field set as the room logs it: written as one with `content:write` (their join's edit
 * access), through Studio, with an id no retry repeats.
 */
export function fieldSetOp(
  request: Omit<FieldSetInput, "now">,
  hash: LiveValueHash,
  now: number,
): Omit<LoggedOp, "seq"> {
  const { field, value, actor } = request;
  return {
    at: now,
    requestId: `${FIELD_SET_OP}:${crypto.randomUUID()}`,
    digest: `${FIELD_SET_OP}:${field}:${hash}`,
    actor,
    writer: { actor: { kind: "human", id: actor.id, name: actor.name }, scopes: ["content:write"] },
    client: "studio",
    tool: FIELD_SET_OP,
    args: { field, value },
    formsWrite: false,
  };
}

/** The held node with `values` written into its fields (`null` clears one). */
export function withHeldFields(held: HeldNode, values: LiveFieldValues): HeldNode {
  return held.kind === "entry"
    ? { kind: "entry", node: withLiveFields<ContentEntry>(held.node, values) }
    : { kind: "page", node: withLiveFields<Page>(held.node, values) };
}

/** The translation group's original in the same site, when `entry` is a translation (as the store reads it). */
async function originalOf(
  store: SiteGraphStore,
  entry: ContentEntry,
): Promise<ContentEntry | undefined> {
  const t = entry.translation;
  if (!t || t.group === entry.id || t.source?.siteId !== undefined) return undefined;
  const original = await store.getContentEntry(t.group);
  if ((original?.translation?.group ?? original?.id) !== t.group) return undefined;
  return original?.siteId === entry.siteId ? original : undefined;
}

async function rulesOf(store: SiteGraphStore, held: HeldNode): Promise<FieldRules> {
  if (held.kind === "page") return { node: "page", blocks: store.blocks };
  const site = await store.getSite(held.node.siteId);
  const original = await originalOf(store, held.node);
  return {
    node: "entry",
    definitions: site ? fieldDefinitions(site, held.node.collection) : [],
    ...(original ? { original: { id: original.id, values: original.fields ?? {} } } : {}),
    blocks: store.blocks,
  };
}

const registerOf = async (store: SiteGraphStore, held: HeldNode) =>
  FieldRegister.open({ ...(await rulesOf(store, held)), values: liveFieldsOf(held.node) });

export class RoomFields {
  #register: FieldRegister;
  /** Each field's latest change (its op's `seq`) until a checkpoint stores it. */
  readonly #touched = new Map<LiveFieldPath, number>();
  /** Changes not sent yet, oldest first. */
  #out: { seq: number; change: LiveFieldChange }[] = [];
  readonly #saved = new Set<LiveFieldPath>();

  private constructor(register: FieldRegister) {
    this.#register = register;
  }

  /** The register over `held` as the store holds it. */
  static async open(store: SiteGraphStore, held: HeldNode): Promise<RoomFields> {
    return new RoomFields(await registerOf(store, held));
  }

  get register(): FieldRegister {
    return this.#register;
  }

  /**
   * The node was loaded again (an outside write, a restart): a fresh register over it, to which
   * the log is applied again. What waits to be sent stays.
   */
  async reload(store: SiteGraphStore, held: HeldNode): Promise<void> {
    this.#register = await registerOf(store, held);
    this.#touched.clear();
  }

  /**
   * The fields an agent's planned write changes (`before` → `after`), as sets by `actor`. The
   * agent read the stored node, so its base is the stored value: a field the room changed and has
   * not stored yet is stale for it, and so is every field when the call names an older `rev`
   * than the room's last checkpoint.
   */
  inputs(
    before: HeldNode,
    after: HeldNode,
    by: { actor: LiveActor; now: number; staleRev: boolean },
  ): FieldSetInput[] {
    const was = liveFieldsOf(before.node);
    const now = liveFieldsOf(after.node);
    const dirty = new Set(this.#register.dirty().map((w) => w.field));
    const out: FieldSetInput[] = [];
    for (const field of [...new Set([...Object.keys(was), ...Object.keys(now)])].sort()) {
      const value = now[field] ?? null;
      if (canonicalJson(was[field] ?? null) === canonicalJson(value)) continue;
      const current = this.#register.get(field).hash;
      const baseHash = by.staleRev || dirty.has(field) ? STALE : current;
      out.push({ field, value, baseHash, actor: by.actor, now: by.now });
    }
    return out;
  }

  /**
   * The fields an agent's planned write (`before` → `after`, the op `seq`) changes, through the
   * register, all or none: refused when someone else changed one in the last 5 s and the agent had
   * not seen it (`FieldMovedError`). The store's writer checked the values against the whole node
   * already. Applied again after a restart (`replay`), it is never refused for that.
   */
  async agentWrite(write: {
    op: Pick<LoggedOp, "actor" | "at" | "args">;
    seq: number;
    replay: boolean;
    before: HeldNode;
    after: HeldNode;
  }): Promise<void> {
    const { op, seq, replay, before, after } = write;
    const rev = op.args.rev;
    const staleRev = !replay && typeof rev === "number" && rev < before.node.rev;
    const inputs = this.inputs(before, after, { actor: op.actor, now: op.at, staleRev });
    if (inputs.length === 0) return;
    const set = await this.#register.setAll(inputs, { checked: true, force: replay });
    if (set.status === "moved") throw new FieldMovedError(set.notice);
    if (set.status === "refused") throw new ToolError("invalid", set.messages.join("; "));
    this.applied(seq, set.changes, !replay);
  }

  /**
   * A logged `field_set` applied again (a restart, an outside write): never `moved`, still
   * checked (a value now refused is dropped by the caller). The values for the held node.
   */
  async replay(op: Omit<LoggedOp, "seq">, seq: number): Promise<LiveFieldValues> {
    const field = String(op.args.field);
    const value = op.args.value ?? null;
    const input = { field, value, baseHash: STALE, actor: op.actor, now: op.at };
    const set = await this.#register.setAll([input], { force: true });
    if (set.status === "refused") throw new ToolError("invalid", set.messages.join("; "));
    if (set.status === "applied") this.applied(seq, set.changes, false);
    return { [field]: value };
  }

  /** `changes` applied by the op `seq`; `broadcast: false` when clients saw them (a replay). */
  applied(seq: number, changes: readonly LiveFieldChange[], broadcast = true): void {
    for (const c of changes) {
      this.#touched.set(c.field, seq);
      if (broadcast) this.#out.push({ seq, change: c });
    }
  }

  /** §5: fields an outside write changed, already in the store: sent with the next batch. */
  external(changes: readonly LiveFieldChange[]): void {
    for (const change of changes) this.#out.push({ seq: 0, change });
  }

  /** What a checkpoint starting now writes (pass it to `checkpointed`). */
  writing(): FieldWrite[] {
    return this.#register.dirty();
  }

  /** A checkpoint of the ops through `through` landed, writing `written`. */
  checkpointed(through: number, written: readonly FieldWrite[]): void {
    this.#register.checkpointed(written);
    for (const [field, seq] of this.#touched) {
      if (seq > through) continue;
      this.#touched.delete(field);
      this.#saved.add(field);
    }
  }

  /** After a restart's replay: the room's unsaved values go out again (to tabs that stayed). */
  announce(durable: number): void {
    for (const change of this.unsaved(durable)) this.#out.push({ seq: 0, change });
  }

  /** True when `take` has something to give once the ops through `durable` are durable. */
  waiting(durable: number): boolean {
    return this.#saved.size > 0 || this.#out.some((o) => o.seq <= durable);
  }

  /** True when a change waits for its op to become durable. */
  get undurable(): boolean {
    return this.#out.length > 0;
  }

  /**
   * The changes whose ops are durable through `durable`, a field once with its last value, and
   * then the fields a checkpoint saved.
   */
  take(durable: number): { changes: LiveFieldChange[]; saved: LiveFieldPath[] } {
    const ready = this.#out.filter((o) => o.seq <= durable);
    this.#out = this.#out.filter((o) => o.seq > durable);
    const last = new Map<LiveFieldPath, LiveFieldChange>();
    for (const { change } of ready) {
      last.delete(change.field);
      last.set(change.field, change);
    }
    const saved = [...this.#saved].sort();
    this.#saved.clear();
    return { changes: [...last.values()], saved };
  }

  /**
   * The room's values that differ from the store's (§4's rejoin), each as its last change; only
   * those whose op is durable through `durable` (the rest go out with the next batch).
   */
  unsaved(durable: number): LiveFieldChange[] {
    const out: LiveFieldChange[] = [];
    for (const w of this.#register.dirty()) {
      const state = this.#register.get(w.field);
      const seq = this.#touched.get(w.field) ?? 0;
      if (!state.by || state.at === undefined || seq > durable) continue;
      out.push({
        field: w.field,
        value: state.value,
        hash: state.hash,
        actor: state.by,
        at: new Date(state.at).toISOString(),
      });
    }
    return out;
  }
}
