/**
 * What the phase B swarm remembers while it runs, for `checks.ts` to judge at the end: every
 * write and how it landed, the blocks' current hashes (what an agent would read with `get_body`),
 * the order claims were queued in per scope, the grants people saw, and the notices agents got.
 */
import type { LiveActor, LiveLocator, LiveNotice } from "@cloudhal/core-contracts";
import type { LiveRun } from "../../../src/live/index.ts";

export type Landing = "applied" | "proposed" | "refused" | "uncertain" | "unanswered";

export interface OpRecord {
  requestId: string;
  actorId: string;
  runId: string | undefined;
  block: string;
  /** The paragraph the op writes (unique per op). */
  text: string;
  landing: Landing;
  /** The room's `seq` for an applied op (or the one a duplicate refusal named). */
  seq?: number;
  proposalId?: string;
  code?: string;
  /** When it was sent (ms, the driver's clock): orders ops on one block. */
  sentAt: number;
}

/** A grant people saw (`claimDelta` upserts, in the order frames arrived). */
export interface SeenGrant {
  claimId: string;
  block: string | undefined;
  /** Which connection of the observer saw it (a reconnect starts a new one). */
  segment: number;
  order: number;
}

export interface Seeded {
  siteId: string;
  entryId: string;
  rev: number;
  blocks: { id: string; hash: string }[];
}

export class Ledger {
  readonly ops: OpRecord[] = [];
  /** A block's hash as an agent last read it (seeded, then every applied write's). */
  readonly hashes = new Map<string, string>();
  readonly seedHashes = new Map<string, string>();
  /** Per hot block, the claim ids in the order the room queued (or granted) them. */
  readonly arrivals = new Map<string, string[]>();
  readonly grants: SeenGrant[] = [];
  readonly notices = new Map<string, number>();
  readonly agentCalls: number[] = [];
  readonly personOps: number[] = [];
  readonly events = new Map<string, number>();
  readonly agentIds = new Set<string>();
  readonly runsOf = new Map<string, Set<string>>();

  readonly seed: Seeded;

  constructor(seed: Seeded) {
    this.seed = seed;
    for (const b of seed.blocks) {
      this.hashes.set(b.id, b.hash);
      this.seedHashes.set(b.id, b.hash);
    }
  }

  count(event: string, n = 1): void {
    this.events.set(event, (this.events.get(event) ?? 0) + n);
  }

  notice(n: LiveNotice): void {
    this.notices.set(n.code, (this.notices.get(n.code) ?? 0) + 1);
  }

  agent(actor: LiveActor, run: LiveRun): void {
    this.agentIds.add(actor.id);
    const runs = this.runsOf.get(actor.id) ?? new Set<string>();
    runs.add(run.runId);
    this.runsOf.set(actor.id, runs);
  }

  queued(block: string, claimId: string): void {
    const list = this.arrivals.get(block) ?? [];
    list.push(claimId);
    this.arrivals.set(block, list);
  }

  /** The article's locator for a block (or the whole article). */
  at(block?: string): LiveLocator {
    return {
      siteId: this.seed.siteId,
      node: { kind: "entry", id: this.seed.entryId },
      ...(block ? { block } : {}),
    };
  }
}

/** A swarm agent: its actor, run and pacing. */
export interface AgentCtx {
  n: number;
  actor: LiveActor;
  run: LiveRun;
  via: number;
  rand: () => number;
  /** Notices that matter to the agent's next move. */
  granted: Set<string>;
  takenOver: Set<string>;
  pauseUntil: number;
  stopped: boolean;
  calls: number;
}

const pad = (n: number, width: number) => String(n).padStart(width, "0");

/** The swarm's agents act for 20 people at most (`live.maxAgents` is 50 per principal). */
export function agentActor(n: number, run: LiveRun, principals: number): LiveActor {
  const owner = n % principals;
  return {
    kind: "agent",
    id: `key_swarm${pad(n, 4)}`,
    name: `Swarm agent ${n}`,
    color: "#8a3ffc",
    principal: { kind: "human", id: `user_swarm${pad(owner, 3)}`, name: `Owner ${owner}` },
    mode: "auto",
    runId: run.runId,
    client: "mcp swarm",
  };
}

export function personActor(n: number): LiveActor {
  return {
    kind: "human",
    id: `user_person${pad(n, 3)}`,
    name: `Person ${n}`,
    color: "#2f6fdb",
    client: "studio",
  };
}

export const runFor = (n: number, label: string, parentRunId?: string): LiveRun => ({
  runId: `run_swarm${pad(n, 4)}x${Date.now().toString(36)}`,
  label,
  ...(parentRunId ? { parentRunId } : {}),
});
