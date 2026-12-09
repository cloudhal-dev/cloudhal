/**
 * Live fields in an editor (RFC-0058 §4, phase C6a): the title, summary, SEO and typed fields set
 * through the document's room instead of a REST save, as the room takes them (packages/mcp-server
 * `live-room-field-set.ts`). Pure apart from its timers; `use-live-doc.ts` drives it.
 *
 * - **Up.** The editor reports its values after every change (`edit`); a field whose value moved
 *   is sent as `fieldSet` once typing pauses (`FIELD_DEBOUNCE_MS`), with `baseHash` the hash of
 *   the room's value the person last saw (`seen`). A value the editor holds back (an empty title,
 *   a canonical address that is not one yet) or the room refused is not sent again.
 * - **Down.** A `fieldDelta` is the room's value (`base`). This tab's own set coming back is
 *   just that; anyone else's, the same person's from another tab or device included, is written
 *   into the editor unless the person is changing the field here, in which case the room judges
 *   their next set by what they last saw.
 * - **Moved.** `notice {code: "field_moved"}` means someone else changed the field moments before
 *   the person's set, which was not applied: the field shows the other value and who set it until
 *   the person keeps theirs (sent again over the new value) or takes the other (written into the
 *   editor). Nothing is overwritten silently, and the field is not sent while it waits.
 * - **Saved.** A field is saved once a `notice {code: "saved"}` names it after its last change,
 *   when that change was the person's (`state`: `saving` until every field they set is).
 * - **Again.** After a `welcome` (a reconnect) what had not come back is sent again, a moment
 *   after the room's unsaved values (a `fieldDelta` right after `welcome`) have arrived; the
 *   editor loads the stored node too (`load`), which fields the room told about since keep.
 */
import type { LiveActor, LiveFieldChange, LiveFrame, LiveIssue } from "@cloudhal/core-contracts";
import { canonicalJson, sameValue, valueHash } from "./live-hash.ts";

/** A node's live fields by path (`title`, `summary`, `seo.description`, `fields.price`). */
export type FieldValues = Readonly<Record<string, unknown>>;

/** Someone else changed a field just before the person's set (`field_moved`). */
export interface FieldConflict {
  field: string;
  /** The field's value in the room now. */
  value: unknown;
  by: LiveActor;
}

export type SyncState = "idle" | "saving" | "saved";

/** Refusal codes of claims, never a field's or a patch's (`presence.rejected` words them). */
export const CLAIM_CODES: ReadonlySet<string> = new Set([
  "claim_conflict",
  "not_allowed",
  "view_only",
  "coordination_off",
  "not_found",
  "takeover_needs_role",
  "run_stopped",
]);

export interface FieldSyncHost {
  /** A frame up; false while it cannot be sent (not connected, not editing). */
  send(frame: { kind: string } & Record<string, unknown>): boolean;
  /** The person's actor id (their own sets come back under it). */
  self(): string | undefined;
  /** The room changed fields the person is not changing: write them into the editor. */
  apply(values: Record<string, unknown>): void;
  /** What the fields show changed (state, conflicts, refusals). */
  changed(): void;
  /** True for a value the editor holds back for now (it would be refused). */
  hold?(field: string, value: unknown): boolean;
}

/** How long typing pauses before a field is sent. */
export const FIELD_DEBOUNCE_MS = 400;
/** A set that nothing answered after this long no longer counts as on its way. */
export const FIELD_ANSWER_MS = 10_000;

interface Slot {
  /** The room's value as last heard (or as stored). */
  base: unknown;
  /** The room's value the person last saw: the next set's `baseHash`. */
  seen: unknown;
  /** The editor's value as last reported or written. */
  shown: unknown;
  /** Values sent (canonical JSON) that have not come back yet, oldest first. */
  sent: string[];
  /** The field's last change was the person's own set: it waits for `saved`. */
  unsaved: boolean;
  conflict?: FieldConflict;
  refused?: { key: string; code: string };
  /** A `fieldDelta` named it since the last `welcome`: a stored reload leaves it. */
  told: boolean;
}

const slotOf = (value: unknown): Slot => ({
  base: value,
  seen: value,
  shown: value,
  sent: [],
  unsaved: false,
  told: false,
});

const isChange = (c: unknown): c is LiveFieldChange => {
  const v = c as LiveFieldChange | undefined;
  return typeof v?.field === "string" && typeof v.actor?.id === "string";
};

export class FieldSync {
  readonly #host: FieldSyncHost;
  readonly #slots = new Map<string, Slot>();
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #waiters = new Set<() => void>();
  #touched = false;
  #stopped = false;

  constructor(host: FieldSyncHost) {
    this.#host = host;
  }

  /** The node as stored (the editor's load, a reload after `welcome`). */
  load(values: FieldValues): void {
    const apply: Record<string, unknown> = {};
    for (const field of this.#fields(values)) {
      const value = values[field] ?? null;
      const slot = this.#slots.get(field);
      if (!slot) {
        this.#slots.set(field, slotOf(value));
        continue;
      }
      if (slot.told) continue;
      slot.base = value;
      if (this.#busy(field, slot)) continue;
      slot.seen = value;
      if (!sameValue(slot.shown, value)) {
        slot.shown = value;
        apply[field] = value;
      }
    }
    if (Object.keys(apply).length) this.#host.apply(apply);
    this.#changed();
  }

  /** The editor's values after a change: fields that moved are sent once typing pauses. */
  edit(values: FieldValues): void {
    for (const field of this.#fields(values)) {
      const value = values[field] ?? null;
      let slot = this.#slots.get(field);
      if (!slot) {
        slot = slotOf(null);
        this.#slots.set(field, slot);
      }
      if (sameValue(slot.shown, value)) continue;
      slot.shown = value;
      if (!slot.conflict) this.#schedule(field, FIELD_DEBOUNCE_MS);
    }
    this.#changed();
  }

  /** Sends what waits (the editor may send now: it went live, or it is editable again). */
  kick(): void {
    for (const [field, slot] of this.#slots)
      if (this.#local(slot) && !slot.conflict && !this.#timers.has(field))
        this.#schedule(field, FIELD_DEBOUNCE_MS);
  }

  /** A document frame; true when it is a refusal this shows on a field. */
  receive(frame: LiveFrame): boolean {
    if (frame.kind === "welcome") this.#welcome();
    else if (frame.kind === "fieldDelta")
      for (const c of Array.isArray(frame.fields) ? frame.fields : [])
        if (isChange(c)) this.#delta(c.field, c.value, c.actor);
    if (frame.kind === "rejected") return this.#rejected(frame.issues, frame.code);
    return frame.kind === "notice" && this.#notice(frame as LiveFrame & Record<string, unknown>);
  }

  /** `field_moved` (true: shown on its field), `saved` and `slow_down`. */
  #notice(notice: Record<string, unknown>): boolean {
    if (notice.code === "field_moved") return this.#moved(notice);
    if (notice.code === "saved" && Array.isArray(notice.fields)) {
      for (const field of notice.fields) {
        const slot = this.#slots.get(String(field));
        if (slot) slot.unsaved = false;
      }
      this.#changed();
    }
    if (notice.code === "slow_down") {
      const wait = typeof notice.retryAfterMs === "number" ? notice.retryAfterMs : 1000;
      for (const [field, slot] of this.#slots)
        if (slot.sent.length) {
          slot.sent = [];
          this.#schedule(field, wait);
        }
    }
    return false;
  }

  /** Values set by a page patch (an agent's `patch_draft` on the title or SEO), as `fieldDelta`s. */
  external(values: FieldValues, actor: LiveActor): void {
    for (const [field, value] of Object.entries(values)) {
      const slot = this.#slots.get(field);
      if (!slot || !sameValue(slot.base, value)) this.#delta(field, value ?? null, actor);
    }
  }

  /** Keeps the person's value over the one that moved: sent again, based on the new one. */
  keepMine(field: string): void {
    const slot = this.#slots.get(field);
    if (!slot?.conflict) return;
    slot.seen = slot.conflict.value;
    slot.conflict = undefined;
    this.#schedule(field, 0);
    this.#changed();
  }

  /** Takes the value that moved into the editor; the person's is dropped. */
  useTheirs(field: string): void {
    const slot = this.#slots.get(field);
    if (!slot?.conflict) return;
    const value = slot.base;
    slot.conflict = undefined;
    slot.seen = value;
    slot.shown = value;
    slot.sent = [];
    this.#clear(field);
    this.#host.apply({ [field]: value });
    this.#changed();
  }

  get conflicts(): FieldConflict[] {
    return [...this.#slots.values()].flatMap((s) => (s.conflict ? [s.conflict] : []));
  }

  /** Why the room refused the field's value, while the editor still shows it. */
  refusal(field: string): string | undefined {
    const slot = this.#slots.get(field);
    return slot?.refused && slot.refused.key === canonicalJson(slot.shown)
      ? slot.refused.code
      : undefined;
  }

  get state(): SyncState {
    for (const [field, slot] of this.#slots) {
      if (this.#timers.has(field) || slot.sent.length || slot.unsaved) return "saving";
      if (this.#waiting(field, slot)) return "saving";
    }
    return this.#touched ? "saved" : "idle";
  }

  /** Resolves once nothing is on its way (or after `ms`). */
  settled(ms: number): Promise<void> {
    if (this.state !== "saving") return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.#waiters.delete(done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      this.#waiters.add(done);
    });
  }

  stop(): void {
    this.#stopped = true;
    for (const timer of this.#timers.values()) clearTimeout(timer);
    this.#timers.clear();
    for (const done of [...this.#waiters]) done();
  }

  // ── Inside ────────────────────────────────────────────────────────────────────────────────

  #fields(values: FieldValues): Set<string> {
    return new Set([...this.#slots.keys(), ...Object.keys(values)]);
  }

  /** The editor shows a value of the person's that the room has not taken (yet). */
  #local(slot: Slot): boolean {
    return !sameValue(slot.shown, slot.seen) && !sameValue(slot.shown, slot.base);
  }

  /** The person is changing the field: typed, sent, or deciding a conflict. */
  #busy(field: string, slot: Slot): boolean {
    return (
      this.#timers.has(field) ||
      slot.sent.length > 0 ||
      slot.conflict !== undefined ||
      !sameValue(slot.shown, slot.seen)
    );
  }

  /** A local value that will still be sent (not held back, refused or in a conflict). */
  #waiting(field: string, slot: Slot): boolean {
    if (!this.#local(slot) || slot.conflict) return false;
    if (slot.refused?.key === canonicalJson(slot.shown)) return false;
    return !this.#host.hold?.(field, slot.shown);
  }

  #delta(field: string, value: unknown, actor: LiveActor): void {
    let slot = this.#slots.get(field);
    if (!slot) {
      slot = slotOf(value);
      this.#slots.set(field, slot);
    }
    slot.base = value;
    slot.told = true;
    const mine = actor.id === this.#host.self();
    const at = mine ? slot.sent.indexOf(canonicalJson(value ?? null)) : -1;
    if (at >= 0) slot.sent.splice(0, at + 1);
    if (mine && (at >= 0 || sameValue(value, slot.shown))) {
      // The person's own set (this tab's, or one sent before a reconnect) is the room's now.
      slot.seen = value;
      slot.unsaved = true;
    } else {
      // Someone else's set, or the same person's from another tab or device: the room's value.
      slot.unsaved = false;
      if (slot.conflict) slot.conflict = { field, value, by: actor };
      else if (!this.#busy(field, slot)) {
        slot.seen = value;
        if (!sameValue(slot.shown, value)) {
          slot.shown = value;
          this.#host.apply({ [field]: value });
        }
      }
    }
    this.#changed();
  }

  #moved(notice: Record<string, unknown>): boolean {
    const field = notice.field;
    const by = notice.by as LiveActor | undefined;
    if (typeof field !== "string" || typeof by?.id !== "string") return false;
    const slot = this.#slots.get(field) ?? slotOf(null);
    this.#slots.set(field, slot);
    slot.base = notice.value ?? null;
    slot.sent = [];
    this.#clear(field);
    slot.conflict = { field, value: slot.base, by };
    this.#changed();
    return true;
  }

  #rejected(issues: readonly LiveIssue[] | undefined, code: string): boolean {
    if (CLAIM_CODES.has(code)) return false;
    let mine = false;
    for (const issue of Array.isArray(issues) ? issues : []) {
      const slot = typeof issue.field === "string" ? this.#slots.get(issue.field) : undefined;
      if (!slot || (!slot.sent.length && !this.#local(slot))) continue;
      slot.refused = { key: canonicalJson(slot.shown), code: issue.code || code };
      slot.sent = [];
      mine = true;
    }
    if (mine) this.#changed();
    return mine;
  }

  #welcome(): void {
    for (const [field, slot] of this.#slots) {
      slot.told = false;
      // Sets on their way may be lost: what has not come back is sent again, after the room's
      // unsaved values (the `fieldDelta` right behind the welcome).
      slot.sent = [];
      if (this.#local(slot) && !slot.conflict) this.#schedule(field, FIELD_DEBOUNCE_MS);
    }
    this.#changed();
  }

  #schedule(field: string, ms: number): void {
    this.#clear(field);
    this.#timers.set(
      field,
      setTimeout(() => {
        this.#timers.delete(field);
        void this.#flush(field);
      }, ms),
    );
  }

  #clear(field: string): void {
    const timer = this.#timers.get(field);
    if (timer !== undefined) clearTimeout(timer);
    this.#timers.delete(field);
  }

  async #flush(field: string): Promise<void> {
    const slot = this.#slots.get(field);
    if (!slot || slot.conflict || this.#stopped) return this.#changed();
    if (!this.#local(slot)) {
      // Back to the room's value: nothing to send.
      if (sameValue(slot.shown, slot.base)) slot.seen = slot.base;
      return this.#changed();
    }
    const value = slot.shown;
    const key = canonicalJson(value);
    if (slot.refused?.key === key || this.#host.hold?.(field, value)) return this.#changed();
    const baseHash = await valueHash(slot.seen);
    if (this.#stopped || !sameValue(slot.shown, value) || slot.conflict) return;
    if (!this.#host.send({ kind: "fieldSet", field, value, baseHash })) return this.#changed();
    slot.sent.push(key);
    slot.refused = undefined;
    this.#touched = true;
    // An answer that never comes (a set the room found unchanged) stops counting after a while.
    setTimeout(() => {
      const at = slot.sent.indexOf(key);
      if (at >= 0 && !this.#stopped) {
        slot.sent.splice(at, 1);
        this.#changed();
      }
    }, FIELD_ANSWER_MS);
    this.#changed();
  }

  #changed(): void {
    if (this.#stopped) return;
    if (this.state !== "saving") for (const done of [...this.#waiters]) done();
    this.#host.changed();
  }
}
