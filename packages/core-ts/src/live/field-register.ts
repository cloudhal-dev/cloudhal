/**
 * RFC-0058 §4 and §5's live fields for one node: last writer wins per field, a stale `baseHash`
 * refused only while someone else's change is fresh, and outside writes merged against a base. Plain
 * data in, decisions out; no store access, every clock injected.
 *
 * **Sync and async.** A value's hash is SHA-256 over its canonical JSON, and WebCrypto's digest is
 * asynchronous, so `open`, `set` and `mergeExternal` return promises. Each hashes first and then
 * decides and applies in one synchronous step, so a decision never sees a half-applied state; the
 * order in which the room *awaits* its calls is the order writers win in (a Durable Object's input
 * gate and the Node room's queue both keep arrival order).
 *
 * **The merge base** of a field is the hash the store holds as far as the room knows: the value it
 * loaded, wrote at its last checkpoint (`checkpointed`), or took from an outside write. A field whose
 * hash differs from its base is the room's own unflushed change (`dirty`).
 */
import type {
  LiveActor,
  LiveFieldChange,
  LiveFieldPath,
  LiveIssue,
  LiveValueHash,
} from "@cloudhal/core-contracts";
import { type FieldRules, fieldRefusal, type LiveFieldValues, valueHash } from "./field-values.ts";
import { FIELD_ITEMS, FIELD_MOVED_MS } from "./limits.ts";
import type { LiveFieldMovedNotice, LiveMergedLiveNotice } from "./notices.ts";
import { nonEmpty } from "./notices.ts";

/** One field as the room holds it. */
export interface LiveFieldState {
  /** The value; `null` when the field has none. */
  value: unknown;
  hash: LiveValueHash;
  /** Who set it last in this room (absent: as loaded). */
  by?: LiveActor;
  /** When (ms). */
  at?: number;
}

export interface FieldRegisterOptions extends FieldRules {
  /** The node's live fields as stored (`liveFieldsOf`). */
  values: LiveFieldValues;
}

export interface FieldSetInput {
  field: LiveFieldPath;
  /** The new value; `null` clears the field. */
  value: unknown;
  /** The hash of the value the writer last saw. */
  baseHash: LiveValueHash;
  actor: LiveActor;
  now: number;
}

export type FieldSetResult =
  /** Set: broadcast `change` in a `fieldDelta`. */
  | { status: "applied"; change: LiveFieldChange }
  /** The field already holds this value: nothing to broadcast. */
  | { status: "unchanged"; hash: LiveValueHash }
  /** Stale and freshly changed by someone else: nothing set; send `notice` to the writer. */
  | { status: "moved"; notice: LiveFieldMovedNotice }
  /** The value or the field is refused: a `rejected` frame with `code` and `issues`. */
  | { status: "refused"; code: string; issues: LiveIssue[]; messages: string[] };

/** What `setAll` did: every field set (or none, with the reason). */
export type FieldSetAllResult =
  | { status: "applied"; changes: LiveFieldChange[] }
  | Extract<FieldSetResult, { status: "moved" | "refused" }>;

/** A field the next checkpoint writes. */
export interface FieldWrite {
  field: LiveFieldPath;
  value: unknown;
  hash: LiveValueHash;
}

export interface ExternalMerge {
  /** Fields the room took from the store: broadcast them in a `fieldDelta`. */
  changes: LiveFieldChange[];
  /** Fields both changed, where the room's value won (it stays dirty, so the next checkpoint writes it). */
  merged: LiveFieldPath[];
  /** For the outside writer's reply, when `merged` is not empty (at most 100 fields). */
  notice?: LiveMergedLiveNotice;
}

const iso = (ms: number): string => new Date(ms).toISOString();

const change = (field: LiveFieldPath, state: LiveFieldState, actor: LiveActor, at: number) => ({
  field,
  value: state.value,
  hash: state.hash,
  actor,
  at: iso(at),
});

export class FieldRegister {
  readonly #rules: FieldRules;
  readonly #fields = new Map<LiveFieldPath, LiveFieldState>();
  readonly #base = new Map<LiveFieldPath, LiveValueHash>();
  /** The hash of an absent value. */
  readonly #none: LiveValueHash;

  private constructor(rules: FieldRules, none: LiveValueHash) {
    this.#rules = rules;
    this.#none = none;
  }

  /** A register over the node's stored fields: every base is the stored value's hash. */
  static async open(options: FieldRegisterOptions): Promise<FieldRegister> {
    const { values, ...rules } = options;
    const register = new FieldRegister(rules, await valueHash(null));
    for (const [field, value] of Object.entries(values)) {
      if (value === null || value === undefined) continue;
      const hash = await valueHash(value);
      register.#fields.set(field, { value, hash });
      register.#base.set(field, hash);
    }
    return register;
  }

  /** A field's state; an absent field is `null` with the hash of `null`. */
  get(field: LiveFieldPath): LiveFieldState {
    return this.#fields.get(field) ?? { value: null, hash: this.#none };
  }

  /** Every field with a value. */
  values(): Record<LiveFieldPath, unknown> {
    const out: Record<LiveFieldPath, unknown> = {};
    for (const [field, s] of this.#fields) if (s.value !== null) out[field] = s.value;
    return out;
  }

  /** §4's `fieldSet`: checked, then last writer wins unless someone else's fresh change moved it. */
  async set(input: FieldSetInput): Promise<FieldSetResult> {
    const hash = await valueHash(input.value);
    const decided = this.#decide(input, hash, {});
    if (decided.status !== "apply") return decided;
    return { status: "applied", change: this.#apply(input, hash) };
  }

  /**
   * Several fields set by one write (an agent's `update_entry` in a room, phase C4a), all or
   * none: the first that is refused or moved answers for the write and nothing is set. Fields
   * that already hold their value are left out of `changes`.
   *
   * - `checked`: the caller checked the values against the whole node (the store's writer did), so
   *   the per-field checks are skipped (they read the others as they are, not as the write leaves
   *   them).
   * - `force`: never `moved` (a logged op applied again after a restart: it was judged when it
   *   arrived).
   */
  async setAll(
    inputs: readonly FieldSetInput[],
    options: { checked?: boolean; force?: boolean } = {},
  ): Promise<FieldSetAllResult> {
    const hashes = await Promise.all(inputs.map((i) => valueHash(i.value)));
    const apply: number[] = [];
    for (const [i, input] of inputs.entries()) {
      const decided = this.#decide(input, hashes[i] as LiveValueHash, options);
      if (decided.status === "apply") apply.push(i);
      else if (decided.status !== "unchanged") return decided;
    }
    return {
      status: "applied",
      changes: apply.map((i) => this.#apply(inputs[i] as FieldSetInput, hashes[i] as string)),
    };
  }

  /** What a set would do, without doing it. */
  #decide(
    input: FieldSetInput,
    hash: LiveValueHash,
    options: { checked?: boolean; force?: boolean },
  ): Exclude<FieldSetResult, { status: "applied" }> | { status: "apply" } {
    if (!options.checked) {
      const refused = fieldRefusal(input.field, input.value, this.#rules, this.values());
      if (refused) return { status: "refused", ...refused };
    }
    const current = this.get(input.field);
    if (current.hash === hash) return { status: "unchanged", hash };
    const fresh =
      !options.force &&
      current.by !== undefined &&
      current.by.id !== input.actor.id &&
      current.at !== undefined &&
      input.now - current.at < FIELD_MOVED_MS;
    if (input.baseHash !== current.hash && fresh)
      return {
        status: "moved",
        notice: {
          code: "field_moved",
          field: input.field,
          value: current.value,
          hash: current.hash,
          by: current.by as LiveActor,
        },
      };
    return { status: "apply" };
  }

  #apply(input: FieldSetInput, hash: LiveValueHash): LiveFieldChange {
    const next: LiveFieldState = { value: input.value, hash, by: input.actor, at: input.now };
    this.#put(input.field, next);
    return change(input.field, next, input.actor, input.now);
  }

  /** The room's unflushed changes: fields whose value differs from their merge base. */
  dirty(): FieldWrite[] {
    const out: FieldWrite[] = [];
    for (const field of this.#known()) {
      const s = this.get(field);
      if (s.hash !== this.#baseOf(field)) out.push({ field, value: s.value, hash: s.hash });
    }
    return out;
  }

  /**
   * A checkpoint wrote `written` (by default every dirty field as it is now): their merge bases
   * move to the hashes written. Pass what `dirty()` returned when the checkpoint began, so a field
   * set while it was in flight stays dirty.
   */
  checkpointed(written: readonly Pick<FieldWrite, "field" | "hash">[] = this.dirty()): void {
    for (const w of written) this.#base.set(w.field, w.hash);
  }

  /**
   * §5: the store's fields after a write that did not go through the room (`liveFieldsOf` of the
   * stored node; an absent path is a field without a value). A field only the store changed is
   * taken; one both changed keeps the room's value and is reported for `merged_live`. Either way
   * its merge base becomes the stored hash.
   */
  async mergeExternal(
    stored: LiveFieldValues,
    by: { actor: LiveActor; now: number },
  ): Promise<ExternalMerge> {
    const fields = new Set([...this.#known(), ...Object.keys(stored)]);
    const hashes = new Map<LiveFieldPath, LiveValueHash>();
    for (const field of fields) hashes.set(field, await valueHash(stored[field] ?? null));
    const changes: LiveFieldChange[] = [];
    const merged: LiveFieldPath[] = [];
    for (const field of [...fields].sort()) {
      const storedHash = hashes.get(field) as LiveValueHash;
      const base = this.#baseOf(field);
      this.#base.set(field, storedHash);
      if (storedHash === base) continue;
      const current = this.get(field);
      if (current.hash === storedHash) continue;
      if (current.hash !== base) {
        merged.push(field);
        continue;
      }
      const next: LiveFieldState = {
        value: stored[field] ?? null,
        hash: storedHash,
        by: by.actor,
        at: by.now,
      };
      this.#put(field, next);
      changes.push(change(field, next, by.actor, by.now));
    }
    const result: ExternalMerge = { changes, merged };
    if (merged.length)
      result.notice = { code: "merged_live", fields: nonEmpty(merged.slice(0, FIELD_ITEMS)) };
    return result;
  }

  /** A cleared field keeps its state (`null`, who cleared it and when), so a stale set can see it moved. */
  #put(field: LiveFieldPath, state: LiveFieldState): void {
    this.#fields.set(field, state);
  }

  #baseOf(field: LiveFieldPath): LiveValueHash {
    return this.#base.get(field) ?? this.#none;
  }

  #known(): LiveFieldPath[] {
    return [...new Set([...this.#fields.keys(), ...this.#base.keys()])].sort();
  }
}
