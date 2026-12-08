/**
 * RFC-0058 §11a's gates 1 and 4 on the page sequencer: 3 people and 1 agent patch one page's
 * surfaces at once — edit headings, add and remove them, reorder children, move, add and remove
 * sections, rename the page — each from the draft it last heard of, while the network delays and
 * interleaves everything. Seeded, so a failure replays from its seed. Run by
 * `node scripts/live-gates.ts` and by core-ts's tests with a few seeds.
 *
 * Checked:
 * 1. every replica, applying the committed ops it receives in order, ends equal to the room's draft
 *    (and each commit's ops on its `before` give its `page`);
 * 2. every batch sent is answered exactly once, applied or rejected, and an applied one keeps all
 *    its ops; a rejection names its issues, a structural one with the sender's own pointer;
 * 3. the last committed write to a heading's text is the text it ends with, wherever the heading
 *    moved (last writer wins; nothing accepted is lost silently).
 */
import type { LiveActor, Page, SurfaceSection } from "@cloudhal/core-contracts";
import { prng } from "../../body-doc/gates/edits.ts";
import { canonicalJson } from "../../hash.ts";
import { createCatalog } from "../../surfaces/catalog/index.ts";
import { applyPatch, type PatchOp } from "../../surfaces/patch/json-patch.ts";
import { type PageApplyResult, type PageCommit, PageSequencer } from "../page-sequencer.ts";
import { pageOps } from "./page-ops.ts";

export interface PageGateOptions {
  seed: number;
  people?: number;
  agents?: number;
  /** Random actions (default 400). */
  ticks?: number;
}

export interface PageGateReport {
  seed: number;
  failures: string[];
  stats: {
    sent: number;
    applied: number;
    rebased: number;
    structure: number;
    invalid: number;
    other: number;
  };
}

type Delivery =
  | { kind: "commit"; commit: PageCommit }
  | { kind: "answer"; batchId: string; result: PageApplyResult };

interface Writer {
  actor: LiveActor;
  agent: boolean;
  doc: Page;
  rev: number;
  inflight?: { batchId: string; ops: PatchOp[] };
  outbox: { batchId: string; rev: number; ops: PatchOp[] }[];
  inbox: Delivery[];
  batches: number;
}

const actorOf = (i: number, agent: boolean): LiveActor => ({
  kind: agent ? "agent" : "human",
  id: `${agent ? "key" : "user"}_gate${String(i).padStart(4, "0")}`,
  name: `${agent ? "Agent" : "Person"} ${i}`,
  color: agent ? "#8a3ffc" : "#2f6fdb",
});

function startPage(): Page {
  const section = (n: number): SurfaceSection =>
    ({
      id: `sec_gate${String(n).padStart(4, "0")}`,
      kind: "surface",
      catalog: "blog@1",
      components: [
        { id: "root", component: "Stack", children: ["h0", "h1", "h2"] },
        ...[0, 1, 2].map((i) => ({
          id: `h${i}`,
          component: "Heading",
          props: { text: `S${n}H${i}`, level: 2 },
        })),
      ],
    }) as SurfaceSection;
  return {
    schemaVersion: 1,
    id: "page_gate0001",
    siteId: "site_gate0001",
    path: "/",
    title: "Gate",
    locale: "en",
    status: "draft",
    sections: [0, 1, 2].map(section),
    rev: 1,
    createdAt: "2026-12-08T00:00:00.000Z",
    updatedAt: "2026-12-08T00:00:00.000Z",
  } as unknown as Page;
}

/** The heading a text replace targets, as `<section id>/<component id>` on `page`. */
function textTarget(page: Page, op: PatchOp): string | undefined {
  const m = /^\/sections\/(\d+)\/components\/(\d+)\/props\/text$/.exec(op.path);
  if (!m || op.op !== "replace") return undefined;
  const section = page.sections[Number(m[1])] as SurfaceSection | undefined;
  const component = section?.components?.[Number(m[2])];
  return section && component ? `${section.id}/${component.id}` : undefined;
}

/** A batch's heading text edits, in order: the heading each lands on (on `page`) and the text. */
function textTargets(page: Page, ops: readonly PatchOp[]): [string, unknown][] {
  const out: [string, unknown][] = [];
  let draft = page;
  for (const op of ops) {
    const key = textTarget(draft, op);
    if (key) out.push([key, op.value]);
    draft = applyPatch(draft, [op]);
  }
  return out;
}

function textsOf(page: Page): Map<string, unknown> {
  const out = new Map<string, unknown>();
  for (const s of page.sections as SurfaceSection[])
    for (const c of s.components ?? []) out.set(`${s.id}/${c.id}`, c.props?.text);
  return out;
}

export function runPageGate(options: PageGateOptions): PageGateReport {
  const rand = prng(options.seed);
  const pick = (n: number) => Math.floor(rand() * n);
  const people = options.people ?? 3;
  const agents = options.agents ?? 1;
  const ticks = options.ticks ?? 400;
  const failures: string[] = [];
  const stats = { sent: 0, applied: 0, rebased: 0, structure: 0, invalid: 0, other: 0 };
  const room = new PageSequencer({ page: startPage(), catalog: createCatalog({ name: "blog" }) });
  const writers: Writer[] = Array.from({ length: people + agents }, (_, i) => ({
    actor: actorOf(i, i >= people),
    agent: i >= people,
    doc: room.page,
    rev: room.rev,
    outbox: [],
    inbox: [],
    batches: 0,
  }));
  const sentOps = new Map<string, PatchOp[]>();
  const answered = new Set<string>();
  const lastText = new Map<string, unknown>();
  /** Each batch's text edits, as the heading each was meant for. */
  const intended = new Map<string, string[]>();
  let fresh = 0;
  const nextId = () => `g${(fresh++).toString(36)}`;

  const send = (w: Writer) => {
    const ops = pageOps(w.doc, { rand, nextId, groups: w.agent ? 2 + pick(3) : 1, word: nextId });
    if (ops.length === 0) return;
    const batchId = `${w.actor.id}:s1:${w.batches++}`;
    w.inflight = { batchId, ops };
    w.outbox.push({ batchId, rev: w.rev, ops });
    sentOps.set(batchId, ops);
    intended.set(
      batchId,
      textTargets(w.doc, ops).map(([key]) => key),
    );
    stats.sent++;
  };

  const process = (w: Writer) => {
    const batch = w.outbox.shift();
    if (!batch) return;
    const result = room.apply({
      rev: batch.rev,
      ops: batch.ops,
      actor: w.actor,
      batchId: batch.batchId,
    });
    if (result.status === "applied") {
      const c = result.commit;
      stats.applied++;
      if (c.rebased) stats.rebased++;
      if (c.ops.length !== batch.ops.length)
        failures.push(`${batch.batchId}: sent ${batch.ops.length} ops, committed ${c.ops.length}`);
      if (canonicalJson(applyPatch(c.before, c.ops)) !== canonicalJson(c.page))
        failures.push(`rev ${c.rev}: the committed ops do not give the committed draft`);
      const landed = textTargets(c.before, c.ops);
      const meant = intended.get(batch.batchId) ?? [];
      landed.forEach(([key, value], k) => {
        if (meant[k] !== key)
          failures.push(`${batch.batchId}: a text edit meant for ${meant[k]} landed on ${key}`);
        lastText.set(key, value);
      });
      for (const x of writers) x.inbox.push({ kind: "commit", commit: c });
      return;
    }
    if (result.code === "structure_changed") stats.structure++;
    else if (result.code === "invalid_surface") stats.invalid++;
    else stats.other++;
    if (result.issues.length === 0) failures.push(`${batch.batchId}: rejected without issues`);
    const sent = new Set(batch.ops.flatMap((o) => [o.path, o.from]));
    if (result.code === "structure_changed")
      for (const i of result.issues)
        if (i.pointer === undefined || !sent.has(i.pointer))
          failures.push(`${batch.batchId}: issue ${JSON.stringify(i)} is not one of its pointers`);
    w.inbox.push({ kind: "answer", batchId: batch.batchId, result });
  };

  const receive = (w: Writer) => {
    const d = w.inbox.shift();
    if (!d) return;
    const id = d.kind === "commit" ? d.commit.batchId : d.batchId;
    if (d.kind === "commit") {
      if (d.commit.rev !== w.rev + 1)
        failures.push(`${w.actor.id}: got rev ${d.commit.rev} after ${w.rev}`);
      w.doc = applyPatch(w.doc, d.commit.ops);
      w.rev = d.commit.rev;
    }
    if (id === undefined || id !== w.inflight?.batchId) return;
    if (answered.has(id)) failures.push(`${id}: answered twice`);
    answered.add(id);
    delete w.inflight;
  };

  for (let t = 0; t < ticks; t++) {
    const w = writers[pick(writers.length)] as Writer;
    const roll = rand();
    if (roll < 0.35) {
      if (!w.inflight) send(w);
    } else if (roll < 0.65) process(w);
    else receive(w);
  }
  // Drain: everything sent is processed, everything committed is heard.
  for (let guard = 0; guard < 100_000; guard++) {
    const busy = writers.filter((w) => w.outbox.length || w.inbox.length);
    if (busy.length === 0) break;
    for (const w of busy) {
      process(w);
      receive(w);
    }
  }

  for (const w of writers) {
    if (w.inflight) failures.push(`${w.inflight.batchId}: never answered`);
    if (w.rev !== room.rev)
      failures.push(`${w.actor.id}: at rev ${w.rev}, the room at ${room.rev}`);
    if (canonicalJson(w.doc) !== canonicalJson(room.page))
      failures.push(`${w.actor.id}: its draft differs from the room's`);
  }
  if (answered.size !== sentOps.size)
    failures.push(`${sentOps.size} batches sent, ${answered.size} answered`);
  const texts = textsOf(room.page);
  for (const [key, value] of lastText)
    if (texts.has(key) && texts.get(key) !== value)
      failures.push(`${key}: ends as ${String(texts.get(key))}, last written ${String(value)}`);
  return { seed: options.seed, failures, stats };
}
