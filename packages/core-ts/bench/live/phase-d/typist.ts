/**
 * A person in phase D's gate: a Studio tab on the article's room at `bodies`, typing through the
 * editor's `CommitClient` as Studio does. Each seeded action types, deletes, splits or joins
 * (`personEdit`, words are single CJK characters), says where it is (`presence` on a block: an
 * agent's write there is filed as a proposal), drops its connection, or does nothing. One batch is
 * in flight at a time; the next goes out as soon as the room answers, as a real client sends it.
 *
 * - **Frames**: `accepted` answers the batch in flight, `bodySteps` are others' commits, both given
 *   to the client at once; a gap, `rejected {code: "resync"}` or `room_unavailable` reloads the
 *   tab (a fresh `welcome` with the document; what it had not sent is lost and counted).
 * - **A dropped connection** rejoins on a later action with `hello {bodyVersion}`: the room
 *   catches it up with `bodySteps`, and the batch in flight is sent again exactly as first sent.
 * - **Saved**: the highest `saved {version}` heard; gate 3 checks every word of the person's own
 *   batches up to it.
 */
import type { LiveActor } from "@cloudhal/core-contracts";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { Step } from "@tiptap/pm/transform";
import { type ClientStats, CommitClient } from "../../../src/body-doc/collab/client.ts";
import { personEdit } from "../../../src/body-doc/gates/edits.ts";
import { bodySchema } from "../../../src/body-doc/schema.ts";
import type { Ledger } from "./ledger.ts";
import type { BodyGateTarget, GateFrame, PersonLink } from "./target.ts";

/** The words (single CJK characters) in committed steps' slices: what a batch inserted. */
export function sliceWords(steps: readonly unknown[]): string[] {
  const out: string[] = [];
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    const n = node as { text?: unknown; content?: unknown[] };
    if (typeof n.text === "string")
      for (const ch of n.text) {
        const cp = ch.codePointAt(0) ?? 0;
        if (cp >= 0x4e00 && cp <= 0x9fff) out.push(ch);
      }
    for (const c of n.content ?? []) walk(c);
  };
  for (const s of steps) walk((s as { slice?: unknown }).slice);
  return out;
}

/** A person's edit on their document (the gate's `personEdit`, or the crowd's hot typing). */
export type PersonEdit = (doc: PMNode, rand: () => number, word: () => string) => Step[];

/** The shares of actions that edit, say where the person is, or drop the connection (the rest idle). */
export interface ActionMix {
  edit: number;
  presence: number;
  drop: number;
}

const GATE_MIX: ActionMix = { edit: 0.6, presence: 0.15, drop: 0.03 };

/** A batch as sent: when, from which version, how many steps. */
interface Sent {
  at: number;
  version: number;
  steps: number;
}

const ZERO: ClientStats = { sent: 0, committed: 0, refused: 0, dropped: 0, mismatches: 0 };

export class Typist {
  readonly actor: LiveActor;
  readonly clientId: string;
  client: CommitClient | undefined;
  /** Every client's stats, the ones replaced by a reload included. */
  readonly #past: ClientStats = { ...ZERO };
  #link: PersonLink | undefined;
  /** Frames of an older connection are ignored. */
  #generation = 0;
  #welcomed = false;
  /** The connection dropped on purpose: the next action rejoins. */
  #dropped = false;
  #loads = 0;
  #sent = new Map<string, Sent>();
  readonly #recorded = new Set<string>();
  readonly #rand: () => number;
  readonly #word: () => string;
  readonly #ledger: Ledger;
  readonly #t: BodyGateTarget;
  readonly #seed: number;
  readonly #entry: { siteId: string; id: string };
  readonly #edit: PersonEdit;
  readonly #mix: ActionMix;

  constructor(o: {
    actor: LiveActor;
    rand: () => number;
    word: () => string;
    ledger: Ledger;
    t: BodyGateTarget;
    seed: number;
    entry: { siteId: string; id: string };
    edit?: PersonEdit;
    mix?: ActionMix;
  }) {
    this.actor = o.actor;
    this.clientId = `tab-${o.actor.name}`;
    this.#rand = o.rand;
    this.#word = o.word;
    this.#ledger = o.ledger;
    this.#t = o.t;
    this.#seed = o.seed;
    this.#entry = o.entry;
    this.#edit = o.edit ?? personEdit;
    this.#mix = o.mix ?? GATE_MIX;
  }

  /** How long the batch in flight has waited for its answer (0: none). */
  waiting(now: number): number {
    let longest = 0;
    for (const s of this.#sent.values()) longest = Math.max(longest, now - s.at);
    return longest;
  }

  /** Every client's stats so far (gate 4 and 7). */
  get stats(): ClientStats {
    const now = this.client?.stats ?? ZERO;
    const out = { ...this.#past };
    for (const k of Object.keys(out) as (keyof ClientStats)[]) out[k] += now[k];
    return out;
  }

  get welcomed(): boolean {
    return this.#welcomed && !this.#dropped;
  }

  /** Not done yet: steps unconfirmed, or not in the room. */
  get busy(): boolean {
    return !this.welcomed || !this.client || this.client.unconfirmed > 0;
  }

  get doc(): PMNode | undefined {
    return this.client?.doc;
  }

  /** Joins (or rejoins): `catchUp` asks the room for the steps since the client's version. */
  async join(catchUp = false): Promise<void> {
    this.#link?.close();
    this.#welcomed = false;
    this.#dropped = false;
    const generation = ++this.#generation;
    this.#link = await this.#t.join(this.actor, (f) => {
      if (generation === this.#generation) this.#receive(f);
    });
    const bodyVersion = catchUp ? this.client?.version : undefined;
    this.#send({
      kind: "hello",
      lastSeq: 0,
      ...(bodyVersion !== undefined ? { bodyVersion } : {}),
    });
  }

  close(): void {
    this.#generation++;
    this.#link?.close();
    this.#link = undefined;
  }

  /** One seeded action (see the module comment). */
  async act(): Promise<void> {
    if (this.#dropped) {
      await this.join(true);
      this.#ledger.reconnects++;
      return;
    }
    if (!this.welcomed || !this.client) return;
    const r = this.#rand();
    const { edit, presence, drop } = this.#mix;
    if (r < edit) {
      const steps = this.#edit(this.client.doc, this.#rand, this.#word);
      if (steps.length) this.client.apply(steps);
      this.sendNext();
    } else if (r < edit + presence) this.#presence();
    else if (r < edit + presence + drop) {
      // The connection drops: frames in flight to it are lost.
      this.close();
      this.#dropped = true;
    }
  }

  /** Sends the next batch if none is in flight. */
  sendNext(): void {
    const c = this.client;
    if (!c || !this.welcomed) return;
    const batch = c.send();
    if (!batch) return;
    this.#sent.set(batch.batchId, {
      at: this.#t.now(),
      version: batch.version,
      steps: batch.steps.length,
    });
    this.#send({ kind: "steps", ...batch });
  }

  #send(frame: { kind: string } & Record<string, unknown>): void {
    this.#link?.send(frame);
  }

  #presence(): void {
    const doc = this.client?.doc;
    if (!doc || doc.childCount === 0) return;
    const block = doc.child(Math.floor(this.#rand() * doc.childCount)).attrs.blockId;
    if (typeof block !== "string") return;
    this.#send({
      kind: "presence",
      at: {
        siteId: this.#entry.siteId,
        node: { kind: "entry", id: this.#entry.id },
        field: "body",
        block,
      },
      activity: "editing",
    });
  }

  #receive(f: GateFrame): void {
    if (f.kind === "welcome") this.#welcome(f);
    else if (f.kind === "accepted") this.#accepted(f);
    else if (f.kind === "bodySteps") this.#steps(f);
    else if (f.kind === "rejected") {
      const code = String(f.code);
      this.#ledger.reject(code);
      if (code === "resync" || code === "room_unavailable") void this.#reload();
    } else if (f.kind === "notice") this.#notice(f);
  }

  #welcome(f: GateFrame): void {
    const body = f.body as { version: number; doc?: unknown } | undefined;
    if (!body || (body.doc === undefined && !this.client)) {
      this.#ledger.reject("no_body");
      return;
    }
    if (body.doc !== undefined) {
      if (this.client) {
        this.#ledger.reloads++;
        this.#ledger.resyncedSteps += this.client.unconfirmed;
        this.#retire(this.client);
      }
      this.client = new CommitClient(
        this.clientId,
        bodySchema().nodeFromJSON(body.doc),
        body.version,
        { session: `s${this.#seed}x${++this.#loads}` },
      );
    }
    this.#welcomed = true;
    // A rejoin: the batch in flight again, exactly as first sent (the room knows it or rebases it).
    const again = this.client?.resend();
    if (again) this.#send({ kind: "steps", ...again });
    else this.sendNext();
  }

  /**
   * A client replaced by a reload: its stats are kept, less its batch in flight, which the room
   * never answered to it (its steps are in the new document if the room committed them).
   */
  #retire(c: CommitClient): void {
    const s = c.stats;
    const inFlight = s.sent - s.committed - s.refused;
    this.#sent.clear();
    for (const k of Object.keys(this.#past) as (keyof ClientStats)[]) this.#past[k] += s[k];
    this.#past.sent -= inFlight;
  }

  #own(f: GateFrame): void {
    const batchId = String(f.batchId);
    if (f.clientId !== this.clientId || this.#recorded.has(batchId)) return;
    const steps = (f.steps ?? []) as unknown[];
    this.#recorded.add(batchId);
    if (steps.length === 0) return;
    this.#ledger.own.push({
      actorId: this.actor.id,
      clientId: this.clientId,
      batchId,
      end: Number(f.version) + steps.length,
      steps: steps.length,
      words: sliceWords(steps),
    });
  }

  #accepted(f: GateFrame): void {
    const c = this.client;
    if (!c) return;
    const batchId = String(f.batchId);
    const sent = this.#sent.get(batchId);
    if (sent !== undefined) {
      this.#sent.delete(batchId);
      this.#ledger.answered({
        ms: this.#t.now() - sent.at,
        rebased: Number(f.version) !== sent.version,
        steps: sent.steps,
        refused: Number(f.refused ?? 0),
        ...(typeof f.code === "string" ? { code: f.code } : {}),
      });
    }
    this.#own(f);
    const mine = c.inflight === batchId;
    const ok = c.receive({
      version: Number(f.version),
      steps: (f.steps ?? []) as unknown[],
      clientId: String(f.clientId),
      batchId,
    });
    if (!ok) return void this.#reload();
    if (mine) this.sendNext();
  }

  #steps(f: GateFrame): void {
    const c = this.client;
    if (!c) return;
    this.#own(f);
    const mine = c.inflight !== undefined && c.inflight === f.batchId;
    const ok = c.receive({
      version: Number(f.version),
      steps: (f.steps ?? []) as unknown[],
      clientId: (f.clientId as string | undefined) ?? "room",
      batchId: (f.batchId as string | undefined) ?? `seq:${String(f.seq)}`,
    });
    if (!ok) return void this.#reload();
    if (mine) this.sendNext();
  }

  #notice(f: GateFrame): void {
    const code = String(f.code);
    this.#ledger.notice(code);
    if (code === "saved" || code === "recovery_saved") {
      const v = Number(f.version);
      if (v > (this.#ledger.savedSeen.get(this.actor.id) ?? -1))
        this.#ledger.savedSeen.set(this.actor.id, v);
    }
  }

  /** A fresh load: the welcome brings the document; unsent steps are lost (and counted). */
  async #reload(): Promise<void> {
    if (this.#dropped) return;
    await this.join(false);
  }
}
