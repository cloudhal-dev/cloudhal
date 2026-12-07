/**
 * RFC-0058 §6a.9's swarm invariant "queued claims granted in order", on the claim book alone:
 * agents claim random spans of a body (most of them waiting on overlap), release, renew and let
 * claims lapse, while people step into agents' claims and an editor takes some over. Seeded, so a
 * failure replays from its seed. Run by `node scripts/live-gates.ts` (nightly) and by core-ts's
 * tests with a few seeds.
 *
 * Checked after every action:
 * 1. a queued claim is granted only when no earlier request of another actor on an overlapping
 *    scope is still waiting (FIFO per scope), and the position it was told counted exactly those;
 * 2. no request is left waiting once nothing stands before it;
 * 3. open claims of different actors never overlap;
 * 4. every request ends exactly once: granted, expired or withdrawn.
 * At the end every holder releases, and every request must have been granted or have expired.
 */
import type { LiveActor, LiveLocator } from "@cloudhal/core-contracts";
import { prng } from "../../body-doc/gates/edits.ts";
import { ClaimBook } from "../claims.ts";
import { blockLocator, scopesOverlap } from "../scopes.ts";

export interface ClaimGateOptions {
  seed: number;
  /** Agents claiming (default 12). */
  agents?: number;
  /** Blocks in the body (default 10). */
  blocks?: number;
  /** Random actions (default 600). */
  ticks?: number;
}

export interface ClaimGateReport {
  seed: number;
  failures: string[];
  stats: {
    granted: number;
    queued: number;
    grantedFromQueue: number;
    expired: number;
    preempted: number;
    takenOver: number;
  };
}

const HERE = {
  siteId: "site_01HZX8K3Q9",
  node: { kind: "entry", id: "entry_01J0CD34EF" },
} as const;

interface Pending {
  seq: number;
  id: string;
  actorId: string;
  scope: LiveLocator[];
}

const agentActor = (i: number): LiveActor => ({
  kind: "agent",
  id: `key_gate${String(i).padStart(4, "0")}`,
  name: `Agent ${i}`,
  color: "#8a3ffc",
  mode: "auto",
  runId: `run_gate${String(i).padStart(4, "0")}`,
});

const personActor = (id: string): LiveActor => ({
  kind: "human",
  id,
  name: "Editor",
  color: "#2f6fdb",
});

class ClaimGate {
  readonly failures: string[] = [];
  readonly stats = {
    granted: 0,
    queued: 0,
    grantedFromQueue: 0,
    expired: 0,
    preempted: 0,
    takenOver: 0,
  };
  readonly rand: () => number;
  readonly blocks: string[];
  readonly agents: LiveActor[];
  readonly editor = personActor("user_gateEDIT01");
  readonly writer = personActor("user_gateWRIT01");
  readonly book: ClaimBook;
  t = Date.parse("2026-12-07T14:00:00Z");
  ids = 0;
  seq = 0;
  /** Requests waiting, oldest first, as the gate understands them. */
  pending: Pending[] = [];
  readonly ended = new Set<string>();

  constructor(options: ClaimGateOptions) {
    this.rand = prng(options.seed);
    this.blocks = Array.from(
      { length: options.blocks ?? 10 },
      (_, i) => `blk_gate${String(i).padStart(4, "0")}`,
    );
    this.agents = Array.from({ length: options.agents ?? 12 }, (_, i) => agentActor(i));
    this.book = new ClaimBook({
      ...HERE,
      now: () => this.t,
      newId: () => `clm_gate${String(++this.ids).padStart(6, "0")}`,
    });
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.rand() * items.length)] as T;
  }

  span(): LiveLocator[] {
    const start = Math.floor(this.rand() * this.blocks.length);
    const length = 1 + Math.floor(this.rand() * 3);
    return this.blocks.slice(start, start + length).map((b) => blockLocator(HERE, b));
  }

  fail(message: string): void {
    if (this.failures.length < 20) this.failures.push(`t=${this.t}: ${message}`);
  }

  /** Requests of other actors, before `seq`, still waiting on an overlapping scope. */
  ahead(actorId: string, scope: readonly LiveLocator[], seq: number): Pending[] {
    return this.pending.filter(
      (p) => p.seq < seq && p.actorId !== actorId && scopesOverlap(p.scope, scope),
    );
  }

  claim(): void {
    const actor = this.pick(this.agents);
    const scope = this.span();
    const result = this.book.claim({
      actor,
      scope,
      intent: "Gate",
      mode: this.rand() < 0.2 ? "exclusive" : "soft",
      ttlSec: 30 + Math.floor(this.rand() * 270),
      fence: { rev: 1 },
      wait: this.rand() < 0.85,
    });
    if (result.status === "granted") this.stats.granted++;
    if (result.status !== "queued") return;
    this.stats.queued++;
    const seq = ++this.seq;
    const expected = this.ahead(actor.id, scope, seq).length + 1;
    if (result.position !== expected)
      this.fail(`${result.claimId} told position ${result.position}, ${expected} ahead of it`);
    this.pending.push({ seq, id: result.claimId, actorId: actor.id, scope });
  }

  release(): void {
    const actor = this.pick(this.agents);
    const mine = [
      ...this.book
        .claims()
        .filter((c) => c.actor.id === actor.id)
        .map((c) => c.id),
      ...this.pending.filter((p) => p.actorId === actor.id).map((p) => p.id),
    ];
    if (mine.length === 0) return;
    const id = this.pick(mine);
    if (this.book.release(id, actor.id) !== true) this.fail(`${actor.id} could not release ${id}`);
    this.settle(id, "withdrawn");
  }

  takeover(): void {
    const claims = this.book.claims();
    if (claims.length === 0) return;
    const target = this.pick(claims);
    const result = this.book.takeover(target.id, this.editor, "editor", 120);
    if (result.status === "taken") this.stats.takenOver++;
  }

  /** A request left the queue other than by a grant. */
  settle(id: string, how: string): void {
    const before = this.pending.length;
    this.pending = this.pending.filter((p) => p.id !== id);
    if (this.pending.length === before) return;
    if (this.ended.has(id)) this.fail(`${id} ${how} after it had ended`);
    this.ended.add(id);
  }

  /** Reads the book's notices and checks every grant against the gate's own queue. */
  read(): void {
    for (const { notice } of this.book.takeNotices()) {
      if (notice.code === "preempted") this.stats.preempted++;
      if (notice.code === "claim_expired") {
        this.stats.expired++;
        this.settle(notice.claimId, "expired");
      }
      if (notice.code !== "claim_granted") continue;
      const p = this.pending.find((x) => x.id === notice.claimId);
      if (!p) {
        this.fail(`${notice.claimId} granted but not waiting`);
        continue;
      }
      const jumped = this.ahead(p.actorId, p.scope, p.seq);
      if (jumped.length)
        this.fail(`${p.id} granted before ${jumped.map((j) => j.id).join(", ")} on its scope`);
      this.stats.grantedFromQueue++;
      this.pending = this.pending.filter((x) => x !== p);
      this.ended.add(p.id);
    }
  }

  /** Invariants 2 and 3 on the book's state now. */
  check(): void {
    const claims = this.book.claims();
    this.read();
    for (const [i, a] of claims.entries())
      for (const b of claims.slice(i + 1))
        if (a.actor.id !== b.actor.id && scopesOverlap(a.scope, b.scope))
          this.fail(`${a.id} and ${b.id} overlap`);
    for (const p of this.pending) {
      const held = claims.some((c) => c.actor.id !== p.actorId && scopesOverlap(c.scope, p.scope));
      if (!held && this.ahead(p.actorId, p.scope, p.seq).length === 0)
        this.fail(`${p.id} still waits with nothing before it`);
    }
  }

  step(): void {
    this.t += Math.floor(this.rand() * 20_000);
    this.read();
    const r = this.rand();
    if (r < 0.45) this.claim();
    else if (r < 0.68) this.release();
    else if (r < 0.83) this.book.touch(this.pick(this.agents).id);
    else if (r < 0.9) this.book.preempt(this.writer, [this.pick(this.blocks)]);
    else if (r < 0.95) this.takeover();
    this.check();
  }

  /** Everyone lets go; every request must end granted or expired. */
  drain(): void {
    for (
      let round = 0;
      round < 1_000 && (this.pending.length || this.book.claims().length);
      round++
    ) {
      for (const c of this.book.claims()) this.book.release(c.id, c.actor.id);
      this.t += 1_000;
      this.check();
    }
    if (this.pending.length) this.fail(`${this.pending.length} requests never ended`);
  }
}

/** One seeded run of the claim-queue gate. */
export function runClaimQueue(options: ClaimGateOptions): ClaimGateReport {
  const gate = new ClaimGate(options);
  const ticks = options.ticks ?? 600;
  for (let i = 0; i < ticks; i++) gate.step();
  gate.drain();
  return { seed: options.seed, failures: gate.failures, stats: gate.stats };
}
