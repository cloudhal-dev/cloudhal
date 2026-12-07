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
 */
import type { JSONContent } from "@tiptap/core";
import { Node as PMNode } from "@tiptap/pm/model";
import { withBlockIds } from "../blocks.ts";
import { createMarkdownCodec, type LoadedMarkdown, type MarkdownCodec } from "../codec.ts";
import { BodyAuthority, type StepBatch } from "../collab/authority.ts";
import { CommitClient, type Committed } from "../collab/client.ts";
import { bodyExtensions, bodySchema } from "../schema.ts";
import {
  agentEdit,
  countWords,
  inFirstBlock,
  personEdit,
  prng,
  startingBody,
  stepWords,
  wordMaker,
} from "./edits.ts";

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
  /** A check that refuses this client's steps in the first block, to exercise refusals. */
  lockFirstBlockFor?: string | undefined;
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
  };
}

interface Peer {
  client: CommitClient;
  kind: "person" | "agent";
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
  readonly answered = new Set<object>();
  batches = 0;
  rebased = 0;
  checkpoints = 0;

  readonly options: GateOptions;

  constructor(options: GateOptions) {
    this.options = options;
    this.rand = prng(options.seed);
    this.codec = createMarkdownCodec(bodyExtensions());
    this.loaded = this.codec.load(startingBody(options.blocks ?? 6, this.word));
    const ids = (this.loaded.doc.content ?? []).map((_, i) => `blk_${String(i).padStart(8, "0")}`);
    const start = PMNode.fromJSON(bodySchema(), withBlockIds(this.loaded.doc, ids));
    countWords(start.textContent, this.saved, 1);
    const lockFor = options.lockFirstBlockFor;
    this.authority = new BodyAuthority(start, 0, {
      check: (step, doc, clientId) => clientId !== lockFor || !inFirstBlock(step, doc, ids[0]),
      onCommit: (step, before) => stepWords(step, before, this.saved),
    });
    const peer = (id: string, kind: Peer["kind"]): Peer => ({
      client: new CommitClient(id, start, 0, { session: "g" }),
      kind,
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
    if (!item) return;
    this.batches++;
    const answer = this.authority.receive(item.batch);
    if (answer.kind !== "accepted") {
      this.failures.push(`batch ${item.batch.batchId} answered ${answer.kind}/${answer.reason}`);
      return;
    }
    const fresh = !this.answered.has(answer);
    this.answered.add(answer);
    if (fresh && item.batch.version < answer.version) this.rebased++;
    if (item.peer.kind === "agent") {
      const n = this.agentBatches.get(item.batch.batchId) ?? 0;
      this.agentBatches.set(item.batch.batchId, n + (fresh ? 1 : 0));
      // The agent's call times out after the room applied it, and the agent retries.
      if (fresh && this.rand() < 0.1) this.outbox.push(item);
    }
    if (answer.steps.length || answer.refused)
      for (const p of this.peers) if (p.online) p.inbox.push(answer);
  }

  checkpoint(): void {
    const md = this.codec.save(this.authority.doc.toJSON(), this.loaded.base);
    const again = this.codec.load(md);
    if (this.codec.save(again.doc, again.base) !== md)
      this.failures.push(`gate 2: checkpoint at v${this.authority.version} does not reload`);
    this.checkpoints++;
  }

  edit(p: Peer): void {
    if (!p.online) return;
    const doc = p.client.doc;
    const steps =
      p.kind === "person"
        ? personEdit(doc, this.rand, this.word)
        : this.rand() < 0.3
          ? agentEdit(doc, this.rand, this.word, this.options.agentSteps ?? "minimal")
          : [];
    if (steps.length) p.client.apply(steps);
  }

  tick(): void {
    const p = this.pick(this.peers);
    const r = this.rand();
    if (r < 0.35) this.edit(p);
    else if (r < 0.5) {
      const batch = p.online ? p.client.send() : undefined;
      if (batch) this.outbox.push({ peer: p, batch });
    } else if (r < 0.7) {
      // The room takes the oldest request of a random peer (order within a peer is kept).
      const peer = this.pick(this.peers);
      const i = this.outbox.findIndex((o) => o.peer === peer);
      if (i >= 0) this.process(i);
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
