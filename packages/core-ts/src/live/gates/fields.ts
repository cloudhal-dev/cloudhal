/**
 * RFC-0058 §11a's gates 1 and 4 on the field register: 3 people and 1 agent set an entry's fields
 * from the values they last heard of, while the network delays everything, the clock moves on,
 * the room checkpoints and outside writers change the stored entry (§5). Seeded, so a failure
 * replays from its seed. Run by `node scripts/live-gates.ts` and by core-ts's tests with a few seeds.
 *
 * Checked:
 * 1. every replica ends with the room's value and hash for every field;
 * 2. every set is answered exactly once (applied, unchanged, moved or refused); `field_moved` comes
 *    exactly when the sender's hash was stale and someone else changed the field less than 5 s
 *    before, and a refusal names its issues;
 * 3. each field ends with the last value the room applied or took from the store (last writer
 *    wins; nothing accepted is lost silently), and an outside write never overwrites a field the
 *    room changed since its last checkpoint (`merged_live`);
 * 4. after a last checkpoint the store holds the room's values and nothing is dirty.
 */
import type { LiveActor, LiveFieldChange, LiveValueHash } from "@cloudhal/core-contracts";
import { prng } from "../../body-doc/gates/edits.ts";
import { FieldRegister } from "../field-register.ts";
import { valueHash } from "../field-values.ts";
import { FIELD_MOVED_MS } from "../limits.ts";

export interface FieldGateOptions {
  seed: number;
  people?: number;
  agents?: number;
  /** Random actions (default 300). */
  ticks?: number;
}

export interface FieldGateReport {
  seed: number;
  failures: string[];
  stats: {
    sent: number;
    applied: number;
    unchanged: number;
    moved: number;
    refused: number;
    taken: number;
    merged: number;
  };
}

const FIELDS = ["title", "summary", "fields.price", "fields.venue"] as const;

interface Sent {
  id: number;
  field: string;
  value: unknown;
  baseHash: LiveValueHash;
}

type Delivery =
  | { kind: "change"; change: LiveFieldChange }
  | { kind: "answer"; id: number; field: string; value?: unknown; hash?: LiveValueHash };

interface Writer {
  actor: LiveActor;
  view: Map<string, { value: unknown; hash: LiveValueHash }>;
  outbox: Sent[];
  inbox: Delivery[];
}

const actorOf = (i: number, agent: boolean): LiveActor => ({
  kind: agent ? "agent" : "human",
  id: `${agent ? "key" : "user"}_gate${String(i).padStart(4, "0")}`,
  name: `${agent ? "Agent" : "Person"} ${i}`,
  color: agent ? "#8a3ffc" : "#2f6fdb",
});

const OUTSIDE: LiveActor = {
  kind: "human",
  id: "user_gateoutside",
  name: "Import",
  color: "#2f6fdb",
};

export async function runFieldGate(options: FieldGateOptions): Promise<FieldGateReport> {
  const rand = prng(options.seed);
  const pick = (n: number) => Math.floor(rand() * n);
  const people = options.people ?? 3;
  const ticks = options.ticks ?? 300;
  const failures: string[] = [];
  const stats = { sent: 0, applied: 0, unchanged: 0, moved: 0, refused: 0, taken: 0, merged: 0 };
  let stored: Record<string, unknown> = { title: "Gate", summary: "Start", "fields.price": 1 };
  const room = await FieldRegister.open({ node: "entry", values: stored });
  let now = Date.parse("2026-12-08T00:00:00Z");
  let next = 0;
  /** The last value the room applied or took, per field, and who and when. */
  const last = new Map<string, { value: unknown; by: string; at: number }>();
  const answered = new Set<number>();
  const writers: Writer[] = [];
  for (let i = 0; i < people + (options.agents ?? 1); i++) {
    const view = new Map(
      FIELDS.map((f) => [f, { value: room.get(f).value, hash: room.get(f).hash }]),
    );
    writers.push({ actor: actorOf(i, i >= people), view, outbox: [], inbox: [] });
  }
  const broadcast = (change: LiveFieldChange) => {
    last.set(change.field, { value: change.value, by: change.actor.id, at: Date.parse(change.at) });
    for (const x of writers) x.inbox.push({ kind: "change", change });
  };

  const send = (w: Writer) => {
    const field = FIELDS[pick(FIELDS.length)] as string;
    const roll = rand();
    // Sometimes the value it already sees, sometimes a cleared or refused one.
    const value =
      roll < 0.05
        ? w.view.get(field)?.value
        : roll < 0.1
          ? field === "title"
            ? ""
            : null
          : `w${next}`;
    w.outbox.push({ id: next++, field, value, baseHash: w.view.get(field)?.hash as LiveValueHash });
    stats.sent++;
  };

  const process = async (w: Writer) => {
    const s = w.outbox.shift();
    if (!s) return;
    const before = room.get(s.field);
    const prior = last.get(s.field);
    const shouldMove =
      s.baseHash !== before.hash &&
      prior !== undefined &&
      prior.by !== w.actor.id &&
      now - prior.at < FIELD_MOVED_MS;
    const r = await room.set({ ...s, actor: w.actor, now });
    stats[r.status]++;
    if (r.status === "refused" && r.issues.length === 0)
      failures.push(`set ${s.id}: refused without issues`);
    if (r.status === "applied" || r.status === "unchanged" || r.status === "moved") {
      const moved = r.status === "moved";
      const same = r.status === "unchanged";
      if (moved !== (shouldMove && !same))
        failures.push(
          `set ${s.id} on ${s.field}: ${r.status}, expected ${shouldMove ? "moved" : "applied"}`,
        );
    }
    if (r.status === "applied") broadcast(r.change);
    const answer: Delivery = { kind: "answer", id: s.id, field: s.field };
    if (r.status === "moved") Object.assign(answer, { value: r.notice.value, hash: r.notice.hash });
    w.inbox.push(answer);
  };

  const receive = (w: Writer) => {
    const d = w.inbox.shift();
    if (!d) return;
    if (d.kind === "change")
      w.view.set(d.change.field, { value: d.change.value, hash: d.change.hash });
    else {
      if (answered.has(d.id)) failures.push(`set ${d.id}: answered twice`);
      answered.add(d.id);
      if (d.hash !== undefined) w.view.set(d.field, { value: d.value, hash: d.hash });
    }
  };

  const checkpoint = () => {
    const written = room.dirty();
    for (const w of written) stored = { ...stored, [w.field]: w.value };
    room.checkpointed(written);
  };

  const outside = async () => {
    const field = FIELDS[pick(FIELDS.length)] as string;
    const dirtyBefore = new Set(room.dirty().map((d) => d.field));
    const roomBefore = room.get(field).value;
    stored = { ...stored, [field]: `x${next++}` };
    const merge = await room.mergeExternal(stored, { actor: OUTSIDE, now });
    stats.taken += merge.changes.length;
    stats.merged += merge.merged.length;
    for (const c of merge.changes) broadcast(c);
    if (merge.merged.includes(field) !== dirtyBefore.has(field))
      failures.push(
        `outside write on ${field}: merged ${merge.merged.includes(field)}, dirty ${dirtyBefore.has(field)}`,
      );
    if (dirtyBefore.has(field) && room.get(field).value !== roomBefore)
      failures.push(`outside write on ${field} overwrote the room's unflushed value`);
  };

  for (let t = 0; t < ticks; t++) {
    now += pick(1_500);
    const w = writers[pick(writers.length)] as Writer;
    const roll = rand();
    if (roll < 0.35) send(w);
    else if (roll < 0.65) await process(w);
    else if (roll < 0.92) receive(w);
    else if (roll < 0.97) checkpoint();
    else await outside();
  }
  for (let guard = 0; guard < 100_000; guard++) {
    const busy = writers.filter((w) => w.outbox.length || w.inbox.length);
    if (busy.length === 0) break;
    for (const w of busy) {
      await process(w);
      receive(w);
    }
  }
  checkpoint();

  if (answered.size !== stats.sent)
    failures.push(`${stats.sent} sets sent, ${answered.size} answered`);
  for (const f of FIELDS) {
    const s = room.get(f);
    if (s.hash !== (await valueHash(s.value)))
      failures.push(`${f}: its hash does not match its value`);
    for (const w of writers)
      if (w.view.get(f)?.hash !== s.hash) failures.push(`${w.actor.id}: sees ${f} differently`);
    const l = last.get(f);
    if (l && l.value !== s.value)
      failures.push(`${f}: ends as ${String(s.value)}, last set ${String(l.value)}`);
    if ((stored[f] ?? null) !== s.value)
      failures.push(`${f}: stored ${String(stored[f])}, room ${String(s.value)}`);
  }
  if (room.dirty().length) failures.push("fields still dirty after the last checkpoint");
  return { seed: options.seed, failures, stats };
}
