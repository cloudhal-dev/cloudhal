/**
 * RFC-0058 §11a gate 5, "every agent op lands exactly once, as an apply, a proposal or a run
 * branch", on a room's landing desk: agents in a few runs write bodies, pages and fields while two
 * people come and go, sit in blocks, claim some and save from outside (preemption); agents go over
 * their budgets (slow_down, then a run branch), more agents than `maxAgents` try to join, and the
 * room's checkpoints sometimes lose a CAS and replay their log. Seeded, so a failure replays from
 * its seed. Run by `node scripts/live-gates.ts` and by core-ts's tests with a few seeds.
 *
 * The room is modelled as the runtimes run it: an applied op goes to the log (and only the log
 * is replayed after a lost CAS; a landing is never decided twice), a proposal is filed once, a
 * run branch is one per run per body or page with its ops appended, and a field write a person
 * is in the way of is held back (refused with the reason: fields take no proposals).
 *
 * Checked:
 * 1. every op ends in exactly one place: the log, a proposal, a run branch, held, or refused at
 *    admission (`too_many_agents`), and every answer says which;
 * 2. a replay applies the log's ops once each, in order (the node equals its log);
 * 3. one open branch per run per body or page, holding exactly the ops routed to it, in order;
 * 4. a direct apply never lands on a block a person occupies or claims; a run branch only while
 *    another person is present; `held` only for fields; every downgrade names holders;
 * 5. admitted agents of one principal never exceed `maxAgents`.
 */
import type { LiveActor, LiveClaim, LiveLocator, LivePresence } from "@cloudhal/core-contracts";
import { prng } from "../../body-doc/gates/edits.ts";
import { ClaimBook } from "../claims.ts";
import { LandingDesk, type LandingRoute, routeOf, type WriteKind } from "../landing-desk.ts";
import { blockLocator, overlaps, scopesOverlap } from "../scopes.ts";

export interface LandingGateOptions {
  seed: number;
  /** Agents writing (default 8, over two principals). */
  agents?: number;
  /** Blocks in the body (default 40). */
  blocks?: number;
  /** Random actions (default 800). */
  ticks?: number;
  /** `live.maxAgents` (default 3, so admission refuses some). */
  maxAgents?: number;
}

export interface LandingGateReport {
  seed: number;
  failures: string[];
  stats: Record<LandingRoute | "refused" | "replays" | "slowDowns" | "preempted", number>;
}

const HERE = {
  siteId: "site_01HZX8K3Q9",
  node: { kind: "entry", id: "entry_01J0CD34EF" },
} as const;
const PAGE = { siteId: HERE.siteId, node: { kind: "page", id: "page_01J0CD34EF" } } as const;

const person = (id: string): LiveActor => ({ kind: "human", id, name: id, color: "#2f6fdb" });

function agent(i: number, runs: number): LiveActor {
  const n = String(i).padStart(4, "0");
  return {
    kind: "agent",
    id: `key_gate${n}`,
    name: `Agent ${i}`,
    color: "#8a3ffc",
    mode: "auto",
    runId: `run_gate${String(i % runs).padStart(4, "0")}`,
    principal: { kind: "human", id: i % 2 === 0 ? "user_gateOWNA01" : "user_gateOWNB01" },
  };
}

type Where = { route: LandingRoute | "refused"; key?: string };

/** Which branch of its run a write joins: the body's or the page's (fields have none). */
const BRANCH_OF: Readonly<Record<WriteKind, string>> = { body: "entry", page: "page", fields: "" };

/** One landing as the gate saw it: what was asked, who was there and where it went. */
interface Seen {
  actor: LiveActor;
  claims: readonly LiveClaim[];
  presence: readonly LivePresence[];
  landing: ReturnType<LandingDesk["land"]>;
  route: LandingRoute;
  kind: WriteKind;
  targets: readonly LiveLocator[];
}

class LandingGate {
  readonly failures: string[] = [];
  readonly stats: LandingGateReport["stats"] = {
    apply: 0,
    proposal: 0,
    run_branch: 0,
    held: 0,
    refused: 0,
    replays: 0,
    slowDowns: 0,
    preempted: 0,
  };
  readonly rand: () => number;
  t = Date.parse("2026-12-08T09:00:00Z");
  readonly blocks: string[];
  readonly agents: LiveActor[];
  readonly people = [person("user_gatePPLA01"), person("user_gatePPLB01")];
  readonly maxAgents: number;
  readonly desk: LandingDesk;
  readonly book: ClaimBook;
  readonly presence = new Map<string, LivePresence>();
  /** Where each op went. */
  readonly where = new Map<number, Where>();
  /** The room's log of applied ops, and the node built from it. */
  log: number[] = [];
  node: number[] = [];
  readonly proposals: number[][] = [];
  /** Open branches by `run\nentry` (the body) or `run\npage`. */
  readonly branches = new Map<string, number[]>();
  ops = 0;
  claimIds = 0;

  constructor(options: LandingGateOptions) {
    this.rand = prng(options.seed);
    this.blocks = Array.from(
      { length: options.blocks ?? 40 },
      (_, i) => `blk_gate${String(i).padStart(4, "0")}`,
    );
    this.agents = Array.from({ length: options.agents ?? 8 }, (_, i) => agent(i, 3));
    this.maxAgents = options.maxAgents ?? 3;
    this.desk = new LandingDesk({ now: () => this.t });
    this.book = new ClaimBook({
      ...HERE,
      now: () => this.t,
      newId: () => `clm_gate${String(++this.claimIds).padStart(6, "0")}`,
    });
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.rand() * items.length)] as T;
  }

  fail(message: string): void {
    if (this.failures.length < 20) this.failures.push(`t=${this.t}: ${message}`);
  }

  span(max: number): string[] {
    const start = Math.floor(this.rand() * this.blocks.length);
    const length = 1 + Math.floor(this.rand() * max);
    return this.blocks.slice(start, start + length);
  }

  /** A person arrives at a block, goes idle, claims what they sit in, saves, or leaves. */
  personActs(): void {
    const who = this.pick(this.people);
    const roll = this.rand();
    if (roll < 0.15) {
      this.presence.delete(who.id);
      return;
    }
    if (roll < 0.3) {
      const blocks = this.span(2);
      const by = this.book.preempt(who, blocks);
      this.stats.preempted += by.length;
      return;
    }
    if (roll < 0.4) {
      const at = blockLocator(HERE, this.pick(this.blocks));
      this.book.claim({
        actor: who,
        role: "editor",
        scope: [at],
        intent: "x",
        mode: "soft",
        ttlSec: 60,
        fence: { rev: 1 },
      });
      return;
    }
    const at: LiveLocator = blockLocator(HERE, this.pick(this.blocks));
    this.presence.set(who.id, {
      actor: who,
      at,
      activity: roll < 0.5 ? "idle" : "editing",
      since: new Date(this.t).toISOString(),
    });
  }

  agentWrites(): void {
    const actor = this.pick(this.agents);
    if (this.rand() < 0.1) {
      // Agents claim what they are about to write; a person's save in it preempts them.
      const scope = this.span(3).map((b) => blockLocator(HERE, b));
      this.book.claim({ actor, scope, intent: "x", mode: "soft", ttlSec: 60, fence: { rev: 1 } });
      return;
    }
    const op = ++this.ops;
    const kind: WriteKind = this.rand() < 0.7 ? "body" : this.rand() < 0.5 ? "page" : "fields";
    const blocks = kind === "body" ? this.span(this.rand() < 0.1 ? 25 : 4) : [];
    const targets =
      kind === "body"
        ? blocks.map((b) => blockLocator(HERE, b))
        : kind === "page"
          ? [{ ...PAGE, pointer: `/sections/${Math.floor(this.rand() * 6)}` }]
          : [{ ...HERE, field: "title" }];
    const present = new Set([...this.presence.values()].map((p) => p.actor.id));
    for (const a of this.agents) if (this.rand() < 0.5) present.add(a.id);
    const admitted = this.desk.admit(actor, {
      ops: blocks.length || 1,
      maxAgents: this.maxAgents,
      present,
    });
    if (!admitted.ok) {
      this.settle(op, { route: "refused" });
      return;
    }
    this.stats.slowDowns += admitted.notices.length;
    const presence = [...this.presence.values()].filter((p) => p.actor.id !== actor.id);
    const write = {
      actor,
      kind,
      targets,
      presence:
        kind === "body"
          ? presence
          : presence.map((p) => ({ ...p, at: { ...p.at, node: PAGE.node } })),
      claims: this.book.claims(),
      ...(kind === "body" ? { body: { key: "entry", blocks } } : {}),
      ...(kind === "page"
        ? {
            page: {
              removedOrMoved: [],
              touchedByOthers: [],
              replaced: this.rand() < 0.2 ? 5 : 1,
              sections: 6,
            },
          }
        : {}),
    };
    const landing = this.desk.land(write);
    const route = routeOf(kind, landing);
    this.check({ actor, claims: write.claims, presence, landing, route, kind, targets });
    this.desk.landed(write, route);
    const runKey = `${actor.runId}\n${BRANCH_OF[kind]}`;
    if (route === "apply") this.log.push(op);
    if (route === "proposal") this.proposals.push([op]);
    if (route === "run_branch") {
      const branch = this.branches.get(runKey) ?? [];
      branch.push(op);
      this.branches.set(runKey, branch);
    }
    this.settle(op, { route, ...(route === "run_branch" ? { key: runKey } : {}) });
    if (route === "apply") this.node.push(op);
  }

  check(seen: Seen): void {
    const { actor, claims, presence, landing, route, kind, targets } = seen;
    const people = presence.filter((p) => p.actor.kind === "human");
    if (route === "held" && kind !== "fields") this.fail(`a ${kind} write was held back`);
    if (route !== "apply" && landing.mode !== "apply" && landing.notice.holders.length === 0)
      this.fail("a downgrade without holders");
    if (landing.mode === "run_branch" && people.length === 0)
      this.fail(`${actor.id}: a run branch with nobody else present`);
    if (landing.mode !== "apply") return;
    const occupied = people.some(
      (p) =>
        p.activity !== "idle" &&
        p.at.node.kind === targets[0]?.node.kind &&
        targets.some((t) => overlaps(p.at, t)),
    );
    if (occupied) this.fail(`${actor.id}: applied over a block a person occupies`);
    const claimed = claims.some((c) => c.actor.kind === "human" && scopesOverlap(c.scope, targets));
    if (claimed) this.fail(`${actor.id}: applied over a person's claim`);
  }

  settle(op: number, where: Where): void {
    if (this.where.has(op)) this.fail(`op ${op} landed twice`);
    this.where.set(op, where);
    this.stats[where.route]++;
  }

  /** A checkpoint lost its CAS: the room reloads and applies its log again. */
  replay(): void {
    this.stats.replays++;
    this.node = [];
    for (const op of this.log) this.node.push(op);
  }

  run(ticks: number): void {
    for (let i = 0; i < ticks; i++) {
      const roll = this.rand();
      if (roll < 0.25) this.personActs();
      else if (roll < 0.95) this.agentWrites();
      else if (roll < 0.98) this.replay();
      else this.desk.endSegment();
      this.t += Math.floor(this.rand() * 120);
      this.book.tick();
      this.admittedWithinCap();
    }
    this.finish();
  }

  admittedWithinCap(): void {
    // Admission is the desk's: retain only agents present, then admit; probe its bound.
    const extra = agent(99, 3);
    const probe = { ...extra, principal: { kind: "human" as const, id: "user_gatePROBE1" } };
    for (let i = 0; i < this.maxAgents; i++)
      if (!this.desk.buckets.admit({ ...probe, id: `key_probe${i}` }, this.maxAgents).ok)
        this.fail("an agent under maxAgents was refused");
    if (this.desk.buckets.admit({ ...probe, id: "key_probeover" }, this.maxAgents).ok)
      this.fail("an agent past maxAgents was admitted");
    this.desk.buckets.retain(new Set(this.agents.map((a) => a.id)));
  }

  finish(): void {
    for (let op = 1; op <= this.ops; op++)
      if (!this.where.has(op)) this.fail(`op ${op} never landed`);
    const inLog = new Set(this.log);
    if (inLog.size !== this.log.length) this.fail("an op is in the log twice");
    if (this.node.join() !== this.log.join()) this.fail("the node differs from its log");
    const placed = [
      ...this.log,
      ...this.proposals.flat(),
      ...[...this.branches.values()].flat(),
      ...[...this.where]
        .filter(([, w]) => w.route === "held" || w.route === "refused")
        .map(([op]) => op),
    ];
    if (placed.length !== this.ops || new Set(placed).size !== this.ops)
      this.fail(
        `ops placed ${placed.length} times, ${new Set(placed).size} distinct, of ${this.ops}`,
      );
    for (const [key, ops] of this.branches) {
      const routed = [...this.where].filter(([, w]) => w.key === key).map(([op]) => op);
      if (routed.join() !== ops.join())
        this.fail(`branch ${key} holds other ops than routed to it`);
    }
  }
}

export function runLandings(options: LandingGateOptions): LandingGateReport {
  const gate = new LandingGate(options);
  gate.run(options.ticks ?? 800);
  return { seed: options.seed, failures: gate.failures, stats: gate.stats };
}
