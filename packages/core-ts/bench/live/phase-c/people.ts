/**
 * A person in phase C's gate: a Studio tab on the page's room. Every 60–180 ms (seeded) it moves
 * to another section (a `presence` at `/sections/<i>`, which an agent's write there must respect),
 * changes a heading's text (a `patch` from the version its copy holds, mostly in its own section),
 * or sets the title or the SEO description (a `fieldSet` whose `baseHash` is its copy's value). One
 * batch and one field set in flight at a time, as Studio sends them; values are unique, so each
 * answer is matched to what was sent.
 */
import type { LiveActor } from "@cloudhal/core-contracts";
import { valueHash } from "../../../src/live/field-values.ts";
import type { Ledger, SentPatch, SentSet } from "./ledger.ts";
import { GATE_FIELDS, GATE_HEADINGS, GATE_SECTIONS, headingPath } from "./page.ts";
import { Replica } from "./replica.ts";
import { type GateFrame, type GateTarget, type PersonLink, sleep } from "./target.ts";

export class Person {
  readonly replica: Replica;
  #link: PersonLink | undefined;
  #patch: SentPatch | undefined;
  #set: SentSet | undefined;
  #section: number;
  #n = 0;

  readonly actor: LiveActor;
  readonly rand: () => number;
  readonly ledger: Ledger;
  readonly t: GateTarget;
  readonly session: string;

  constructor(o: {
    actor: LiveActor;
    rand: () => number;
    ledger: Ledger;
    t: GateTarget;
    session: string;
  }) {
    this.actor = o.actor;
    this.rand = o.rand;
    this.ledger = o.ledger;
    this.t = o.t;
    this.session = o.session;
    this.replica = new Replica(o.actor.name, o.t.page);
    this.#section = Math.floor(o.rand() * GATE_SECTIONS);
  }

  get busy(): boolean {
    return this.#patch !== undefined || this.#set !== undefined;
  }

  async join(): Promise<void> {
    this.#link = await this.t.join(this.actor, (f) => this.#receive(f));
    for (let i = 0; i < 250 && !this.replica.welcomed; i++) await sleep(20);
    if (!this.replica.welcomed) throw new Error(`${this.actor.name}: no welcome`);
    this.#presence();
  }

  close(): void {
    this.#link?.close();
  }

  /** One seeded action (or nothing, when what it chose is still in flight). */
  async step(): Promise<void> {
    const r = this.rand();
    if (r < 0.15) {
      this.#section = Math.floor(this.rand() * GATE_SECTIONS);
      this.#presence();
    } else if (r < 0.65) this.#sendPatch();
    else await this.#sendSet();
  }

  #send(frame: { kind: string } & Record<string, unknown>): void {
    this.#link?.send(frame);
  }

  #presence(): void {
    this.#send({
      kind: "presence",
      at: {
        siteId: this.t.page.siteId,
        node: { kind: "page", id: this.t.page.id },
        pointer: `/sections/${this.#section}`,
      },
      activity: "editing",
    });
  }

  #sendPatch(): void {
    if (this.#patch) return;
    const s = this.rand() < 0.8 ? this.#section : Math.floor(this.rand() * GATE_SECTIONS);
    const h = Math.floor(this.rand() * GATE_HEADINGS);
    const n = ++this.#n;
    const sent: SentPatch = {
      actorId: this.actor.id,
      batchId: `tab-${this.actor.name}:${this.session}:${n}`,
      rev: this.replica.version,
      path: headingPath(s, h),
      value: `${this.actor.name}-${n}`,
      sentAt: Date.now(),
    };
    this.#patch = sent;
    this.ledger.patches.push(sent);
    this.#send({
      kind: "patch",
      rev: sent.rev,
      ops: [{ op: "replace", path: sent.path, value: sent.value }],
      clientId: `tab-${this.actor.name}`,
      batchId: sent.batchId,
    });
  }

  async #sendSet(): Promise<void> {
    if (this.#set) return;
    const field = GATE_FIELDS[this.rand() < 0.6 ? 0 : 1] as SentSet["field"];
    const n = ++this.#n;
    const sent: SentSet = {
      actorId: this.actor.id,
      field,
      value: `${this.actor.name} ${field} ${n}`,
      baseHash: await valueHash(this.replica.field(field)),
      sentAt: Date.now(),
    };
    this.#set = sent;
    this.ledger.sets.push(sent);
    this.#send({ kind: "fieldSet", field, value: sent.value, baseHash: sent.baseHash });
  }

  #receive(frame: GateFrame): void {
    this.replica.apply(frame);
    const now = Date.now();
    const patch = this.#patch;
    const set = this.#set;
    if (frame.kind === "pagePatched" && patch && frame.batchId === patch.batchId) {
      patch.answer = { status: "applied", rev: Number(frame.rev), ms: now - patch.sentAt };
      this.#patch = undefined;
    } else if (frame.kind === "fieldDelta" && set) {
      const mine = (
        frame.fields as { field: string; value: unknown; actor: { id: string } }[]
      ).find((c) => c.field === set.field && c.value === set.value && c.actor.id === this.actor.id);
      if (mine) {
        const at = (mine as unknown as { at: string }).at;
        set.answer = { status: "applied", at: Date.parse(at), ms: now - set.sentAt };
        this.#set = undefined;
      }
    } else if (frame.kind === "notice") this.#notice(frame, now);
    else if (frame.kind === "rejected") this.#rejected(frame);
  }

  #notice(frame: GateFrame, now: number): void {
    const code = String(frame.code);
    this.ledger.notice(code);
    const set = this.#set;
    if (code === "field_moved" && set && frame.field === set.field) {
      set.answer = {
        status: "moved",
        by: (frame.by as { id: string }).id,
        hash: String(frame.hash),
        value: frame.value,
        receivedAt: now,
      };
      this.#set = undefined;
    }
  }

  #rejected(frame: GateFrame): void {
    const code = String(frame.code);
    this.ledger.rejected.push({ actorId: this.actor.id, code });
    const issues = (frame.issues ?? []) as { field?: string }[];
    if (this.#set && issues.some((i) => i.field === this.#set?.field)) {
      this.#set.answer = { status: "rejected", code };
      this.#set = undefined;
    } else if (this.#patch) {
      this.#patch.answer = { status: "rejected", code };
      this.#patch = undefined;
    }
  }
}
