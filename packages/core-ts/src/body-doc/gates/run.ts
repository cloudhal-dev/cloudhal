/**
 * RFC-0058 §11a's invariant gates on the room core, first version (phase 0): random edits from
 * people and agents against one `BodyAuthority`, over a network that delays, reorders between
 * clients (never within one) and drops connections. Seeded, so a failure replays from its seed.
 * Run by `node scripts/live-gates.ts` (nightly) and by core-ts's tests with a few seeds.
 *
 * Gates checked here:
 * 1. every replica converges to the room's document;
 * 2. every checkpoint reloads to the markdown it was saved as;
 * 3. no word saved by the room is lost or duplicated (words are single CJK characters);
 * 4. no step is lost silently: every sent step is committed or reported refused;
 * 5. every agent op lands exactly once, retries included;
 * 6. the Markdown round trip is stable: parse → serialize → parse gives the same blocks;
 * 7. the room commits what the client showed for its batch, so no client applies its steps twice.
 *
 * Phase D2 runs them through the production authority: its policy hook (one person may not touch
 * the first block), its size limit (a small `maxChars`), refusals as a suffix, batches served
 * together (`receiveMany`, refusal streaks first), checkpoints with provenance, and an outside
 * writer whose saves land while people type (§5).
 */
import type { Actor } from "@cloudhal/core-contracts";
import type { JSONContent } from "@tiptap/core";
import { Node as PMNode } from "@tiptap/pm/model";
import { withBlockIds } from "../blocks.ts";
import { bodyCodec, type LoadedMarkdown, type MarkdownCodec } from "../codec.ts";
import { type BatchAnswer, BodyAuthority, type StepBatch } from "../collab/authority.ts";
import { CommitClient, type Committed } from "../collab/client.ts";
import { receiveExternal } from "../collab/external.ts";
import { bodySchema } from "../schema.ts";
import {
  agentEdit,
  countWords,
  personEdit,
  prng,
  startingBody,
  stepWords,
  wordMaker,
} from "./edits.ts";
import { type OutsideWrite, outsideWrite } from "./outside.ts";
import { structuredBody, structureEdit } from "./structure.ts";

export interface GateOptions {
  seed: number;
  /** People typing (default 3). */
  people?: number;
  /** Agents rewriting paragraphs (default 1). */
  agents?: number;
  /** Random actions before the network drains (default 1500). */
  ticks?: number;
  /** Paragraphs in the starting body (default 6). */
  blocks?: number;
  /** A policy that refuses this client's steps in the first block, to exercise refusals. */
  lockFirstBlockFor?: string | undefined;
  /** The body's size limit in markdown characters, to exercise `too_large` refusals. */
  maxChars?: number;
  /** An outside writer saving the stored body while people type (§5). */
  outside?: boolean;
  /** Lists, a quote and a table, with structural edits (`structure.ts`). */
  structure?: boolean;
  /** How an agent's paragraph rewrite becomes steps: the differing range (default) or the node. */
  agentSteps?: "minimal" | "whole";
}

export interface GateReport {
  seed: number;
  failures: string[];
  stats: {
    version: number;
    batches: number;
    rebased: number;
    refused: number;
    dropped: number;
    checkpoints: number;
    agentOps: number;
    outsideWrites: number;
    conflicts: number;
    /** Checkpoints whose blocks did not line up with the document (adjacent lists merge). */
    unaligned: number;
  };
}

interface Peer {
  client: CommitClient;
  kind: "person" | "agent";
  actor: Actor;
  inbox: Committed[];
  online: boolean;
}

class GateRun {
  readonly rand: () => number;
  readonly word = wordMaker();
  readonly failures: string[] = [];
  readonly codec: MarkdownCodec;
  readonly loaded: LoadedMarkdown;
  readonly authority: BodyAuthority;
  readonly peers: Peer[] = [];
  /** Words the room saved, minus words it deleted (gate 3). */
  readonly saved = new Map<string, number>();
  /** Requests on the wire, room-bound, in send order per peer. */
  readonly outbox: { peer: Peer; batch: StepBatch }[] = [];
  /** Agent batches and how many times the room applied each (gate 5: exactly once). */
  readonly agentBatches = new Map<string, number>();
  readonly seenAnswers = new Set<object>();
  batches = 0;
  rebased = 0;
  checkpoints = 0;
  outsideWrites = 0;
  conflicts = 0;
  unaligned = 0;
  /** An outside save made on the last checkpoint, landing a few ticks later. */
  pendingOutside: { write: OutsideWrite; due: number } | undefined;
  ticks = 0;

  readonly options: GateOptions;

  constructor(options: GateOptions) {
    this.options = options;
    this.rand = prng(options.seed);
    this.codec = bodyCodec();
    this.loaded = this.codec.load(
      options.structure ? structuredBody(this.word) : startingBody(options.blocks ?? 6, this.word),
    );
    const ids = (this.loaded.doc.content ?? []).map((_, i) => `blk_${String(i).padStart(8, "0")}`);
    const start = PMNode.fromJSON(bodySchema(), withBlockIds(this.loaded.doc, ids));
    countWords(start.textContent, this.saved, 1);
    const lockFor = options.lockFirstBlockFor;
    this.authority = new BodyAuthority(start, 0, {
      codec: this.codec,
      base: this.loaded.base,
      ...(options.maxChars ? { limits: { chars: options.maxChars } } : {}),
      now: () => `2026-12-09T00:00:${String(this.ticks % 60).padStart(2, "0")}.000Z`,
      policy: ({ batch, steps }) => {
        if (batch.clientId !== lockFor) return { ok: true };
        const from = steps.findIndex((s) => s.blocks.ids.includes(ids[0] ?? null));
        return from === -1 ? { ok: true } : { ok: false, code: "forbidden", from };
      },
      onCommit: (step, before) => stepWords(step, before, this.saved),
    });
    const peer = (id: string, kind: Peer["kind"]): Peer => ({
      client: new CommitClient(id, start, 0, { session: "g" }),
      kind,
      actor: { kind: kind === "person" ? "human" : "agent", id: `usr_${id}gate` },
      inbox: [],
      online: true,
    });
    for (let i = 0; i < (options.people ?? 3); i++) this.peers.push(peer(`p${i}`, "person"));
    for (let i = 0; i < (options.agents ?? 1); i++) this.peers.push(peer(`a${i}`, "agent"));
  }

  pick<T>(list: readonly T[]): T {
    return list[Math.floor(this.rand() * list.length)] as T;
  }

  deliver(p: Peer): void {
    const c = p.inbox.shift();
    if (c && !p.client.receive(c)) this.catchUp(p);
  }

  /** A reconnect: the room replays what the client missed, grouped by batch. */
  catchUp(p: Peer): void {
    p.inbox = [];
    const missed = this.authority.since(p.client.version);
    if (!missed) {
      this.failures.push(`${p.client.clientId}: fell behind the kept log`);
      return;
    }
    let version = p.client.version;
    for (let i = 0; i < missed.length; ) {
      const first = missed[i] as (typeof missed)[number];
      const steps: unknown[] = [];
      while (i < missed.length && missed[i]?.batchId === first.batchId)
        steps.push(missed[i++]?.step.toJSON());
      p.client.receive({ version, steps, clientId: first.clientId, batchId: first.batchId });
      version += steps.length;
    }
  }

  reconnect(p: Peer): void {
    p.online = true;
    this.catchUp(p);
    const again = p.client.resend();
    if (again) this.outbox.push({ peer: p, batch: again });
  }

  /** The room takes one request and broadcasts what it committed. */
  process(i: number): void {
    const item = this.outbox.splice(i, 1)[0];
    if (item) this.answered(item, this.authority.receive(item.batch, { actor: item.peer.actor }));
  }

  /** The room takes the oldest request of every peer at once: refusal streaks are served first. */
  processAll(): void {
    const items: { peer: Peer; batch: StepBatch }[] = [];
    for (const peer of this.peers) {
      const i = this.outbox.findIndex((o) => o.peer === peer);
      if (i >= 0) items.push(...this.outbox.splice(i, 1));
    }
    const served = this.authority.receiveMany(
      items.map((it) => ({ batch: it.batch, actor: it.peer.actor })),
    );
    for (const { batch, answer } of served) {
      const item = items.find((it) => it.batch === batch);
      if (item) this.answered(item, answer);
    }
  }

  answered(item: { peer: Peer; batch: StepBatch }, answer: BatchAnswer): void {
    this.batches++;
    if (answer.kind !== "accepted") {
      this.failures.push(`batch ${item.batch.batchId} answered ${answer.kind}/${answer.reason}`);
      return;
    }
    const fresh = !this.seenAnswers.has(answer);
    this.seenAnswers.add(answer);
    if (fresh && item.batch.version < answer.version) this.rebased++;
    if (item.peer.kind === "agent") {
      const n = this.agentBatches.get(item.batch.batchId) ?? 0;
      this.agentBatches.set(item.batch.batchId, n + (fresh ? 1 : 0));
      // The agent's call times out after the room applied it, and the agent retries.
      if (fresh && this.rand() < 0.1) this.outbox.push(item);
    }
    this.broadcast(answer);
  }

  broadcast(answer: BatchAnswer): void {
    if (answer.kind === "accepted" && (answer.steps.length || answer.refused))
      for (const p of this.peers) if (p.online) p.inbox.push(answer);
  }

  /** An outside save lands: the room brings it in on top of what people typed since. */
  outsideLands(): void {
    const pending = this.pendingOutside;
    if (!pending || this.ticks < pending.due) return;
    this.pendingOutside = undefined;
    const { answer, conflicts } = receiveExternal(this.authority, pending.write, {
      actor: { kind: "human", id: "usr_outsidegate" },
      clientId: "outside",
      batchId: `outside:g:${++this.outsideWrites}`,
    });
    this.conflicts += conflicts.length;
    if (answer.kind === "accepted" && answer.refused)
      this.failures.push(`an outside write was refused (${answer.code})`);
    this.broadcast(answer);
  }

  checkpoint(): void {
    const cp = this.authority.checkpoint();
    const md = cp.markdown;
    const again = this.codec.load(md);
    if (this.codec.save(again.doc, again.base) !== md)
      this.failures.push(`gate 2: checkpoint at v${this.authority.version} does not reload`);
    // Paragraphs always line up; two lists that end up adjacent read back as one list.
    if (!cp.blocks) this.unaligned++;
    if (!cp.blocks && !this.options.structure)
      this.failures.push(`checkpoint at v${cp.version}: its blocks do not line up`);
    const actors = new Set(this.peers.map((p) => p.actor.id).concat("usr_outsidegate"));
    for (const b of cp.blocks ?? [])
      if (b.via === "live" && !actors.has(b.by?.id ?? ""))
        this.failures.push(`checkpoint: block ${b.id} has no actor of a step`);
    this.checkpoints++;
    if (this.options.outside && !this.pendingOutside && this.rand() < 0.7) {
      const write = outsideWrite(cp, this.rand, this.word);
      if (write) this.pendingOutside = { write, due: this.ticks + Math.floor(this.rand() * 40) };
    }
  }

  edit(p: Peer): void {
    if (!p.online) return;
    const doc = p.client.doc;
    const steps =
      p.kind === "person"
        ? (this.options.structure ? structureEdit : personEdit)(doc, this.rand, this.word)
        : this.rand() < 0.3
          ? agentEdit(doc, this.rand, this.word, this.options.agentSteps ?? "minimal")
          : [];
    if (steps.length) p.client.apply(steps);
  }

  tick(): void {
    this.ticks++;
    this.outsideLands();
    const p = this.pick(this.peers);
    const r = this.rand();
    if (r < 0.35) this.edit(p);
    else if (r < 0.5) {
      const batch = p.online ? p.client.send() : undefined;
      if (batch) this.outbox.push({ peer: p, batch });
    } else if (r < 0.7) {
      // The room takes the oldest request of a random peer (order within a peer is kept), or one
      // of every peer at once.
      if (this.rand() < 0.2) this.processAll();
      else {
        const peer = this.pick(this.peers);
        const i = this.outbox.findIndex((o) => o.peer === peer);
        if (i >= 0) this.process(i);
      }
    } else if (r < 0.95) {
      if (p.online) this.deliver(p);
    } else if (r < 0.975) {
      if (p.online && p.kind === "person") {
        p.online = false; // the socket drops: frames in flight to it are lost
        p.inbox = [];
      }
    } else if (!p.online) this.reconnect(p);
  }

  /** Everyone reconnects, every request reaches the room, every frame is delivered. */
  drain(): void {
    if (this.pendingOutside) this.pendingOutside.due = 0;
    this.outsideLands();
    for (let guard = 0; guard < 10_000; guard++) {
      for (const p of this.peers) {
        if (!p.online) this.reconnect(p);
        while (p.inbox.length) this.deliver(p);
      }
      while (this.outbox.length) this.process(0);
      let busy = false;
      for (const p of this.peers) {
        while (p.inbox.length) this.deliver(p);
        const batch = p.client.send();
        if (batch) {
          this.outbox.push({ peer: p, batch });
          busy = true;
        }
      }
      if (!busy && this.outbox.length === 0) return;
    }
    this.failures.push("the network did not drain");
  }

  verify(): void {
    const doc = this.authority.doc;
    const final = JSON.stringify(doc.toJSON());
    for (const { client: c } of this.peers) {
      if (c.unconfirmed) this.failures.push(`gate 1: ${c.clientId} has unconfirmed steps`);
      if (JSON.stringify(c.doc.toJSON()) !== final)
        this.failures.push(`gate 1: ${c.clientId} diverged at v${c.version}`);
      const s = c.stats;
      if (s.sent !== s.committed + s.refused)
        this.failures.push(`gate 4: ${c.clientId} sent ${s.sent} ≠ ${s.committed} + ${s.refused}`);
      if (s.mismatches) this.failures.push(`gate 7: ${c.clientId}: ${s.mismatches} batches differ`);
    }
    const present = new Map<string, number>();
    countWords(doc.textBetween(0, doc.content.size, "\n", "\n"), present, 1);
    for (const [w, n] of this.saved) {
      if (n < 0 || n > 1) this.failures.push(`gate 3: word ${w} saved ${n} times`);
      if ((present.get(w) ?? 0) !== Math.max(n, 0))
        this.failures.push(`gate 3: word ${w} present ${present.get(w) ?? 0}, saved ${n}`);
    }
    for (const w of present.keys())
      if (!this.saved.has(w)) this.failures.push(`gate 3: word ${w} was never saved`);
    for (const [id, n] of this.agentBatches)
      if (n !== 1) this.failures.push(`gate 5: agent batch ${id} applied ${n} times`);
    this.roundTrip();
  }

  /** Gate 6: parse → serialize → parse keeps the blocks (and so the ids the store gives them). */
  roundTrip(): void {
    const md = this.codec.save(this.authority.doc.toJSON(), this.loaded.base);
    const once = this.codec.load(md);
    const md2 = this.codec.save(once.doc, once.base);
    const twice = this.codec.load(md2);
    const blocks = (d: JSONContent) => JSON.stringify((d.content ?? []).map(this.codec.block));
    if (md2 !== md) this.failures.push("gate 6: the markdown changes on a second trip");
    if (blocks(once.doc) !== blocks(twice.doc))
      this.failures.push("gate 6: blocks change on a second trip");
  }

  report(): GateReport {
    let refused = 0;
    let dropped = 0;
    for (const p of this.peers) {
      refused += p.client.stats.refused;
      dropped += p.client.stats.dropped;
    }
    return {
      seed: this.options.seed,
      failures: [...new Set(this.failures)],
      stats: {
        version: this.authority.version,
        batches: this.batches,
        rebased: this.rebased,
        refused,
        dropped,
        checkpoints: this.checkpoints,
        agentOps: this.agentBatches.size,
        outsideWrites: this.outsideWrites,
        conflicts: this.conflicts,
        unaligned: this.unaligned,
      },
    };
  }
}

/** One seeded run of the gates. */
export function runConvergence(options: GateOptions): GateReport {
  const run = new GateRun(options);
  for (let t = 0; t < (options.ticks ?? 1500); t++) {
    run.tick();
    if (t % 200 === 199) run.checkpoint();
  }
  run.drain();
  run.checkpoint();
  run.verify();
  return run.report();
}
