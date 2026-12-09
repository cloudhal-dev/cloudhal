/**
 * RFC-0058 phase C's gate (#614): two people and an agent on one page. Ada and Bob, each a Studio
 * tab on the page's room, move between sections and send `patch` and `fieldSet` frames
 * (`people.ts`); an agent calls `patch_draft` through the MCP server (`agent.ts`) — for `seconds`.
 * Then every answer is awaited, the room's checkpoint is awaited, a third tab joins, and
 * `checks.ts` judges what everyone saw against the store. The seed fixes every choice (who does
 * what, where, with which value); the interleaving is the runtime's.
 *
 * Run on Node rooms (`packages/api/test/live-gate-c.test.ts`) and on workerd
 * (`packages/cloudflare/test/live-gate-c-workerd.test.ts`), both in `pnpm check`.
 */
import type { LiveActor } from "@cloudhal/core-contracts";
import { prng } from "../../../src/body-doc/gates/edits.ts";
import { canonicalJson } from "../../../src/hash.ts";
import { runAgent } from "./agent.ts";
import { checkGate } from "./checks.ts";
import { Ledger } from "./ledger.ts";
import { gateView } from "./page.ts";
import { Person } from "./people.ts";
import { type GateTarget, quantiles, type StoredState, sleep } from "./target.ts";

export interface PhaseCOptions {
  seed: number;
  /** How long people and the agent keep writing (default 4 s). */
  seconds?: number;
  /** How long to wait for answers and the checkpoint afterwards (default 15 s). */
  drainMs?: number;
}

const person = (id: string, name: string, color: string): LiveActor => ({
  kind: "human",
  id,
  name,
  color,
  client: "studio",
});
export const GATE_ADA = person("user_gatec00001", "Ada", "#2f6fdb");
export const GATE_BOB = person("user_gatec00002", "Bob", "#d9480f");
export const GATE_CY = person("user_gatec00003", "Cy", "#2b8a3e");

export interface PhaseCReport {
  seed: number;
  seconds: number;
  failures: string[];
  patches: { sent: number; applied: number; rejected: number };
  sets: { sent: number; applied: number; moved: number; rejected: number };
  agent: { calls: number; applied: number; proposed: number; errors: number };
  /** Refusals of the 409 kind (a conflict, a stale base, a structure change) anywhere. */
  conflicts: number;
  notices: Record<string, number>;
  /** The tabs' last version (a page commit's op-log `seq`), the last `seq` of all, and the store's `rev` moves (checkpoints). */
  version: number;
  lastSeq: number;
  checkpoints: number;
  converged: string;
  personAckMs: ReturnType<typeof quantiles>;
  agentCallMs: ReturnType<typeof quantiles>;
  wallMs: number;
}

const CONFLICT_CODES = new Set(["conflict", "resync", "structure_changed", "rev_unknown"]);

export async function phaseCGate(t: GateTarget, options: PhaseCOptions): Promise<PhaseCReport> {
  const began = Date.now();
  const seconds = options.seconds ?? 4;
  const ledger = new Ledger();
  const session = `g${options.seed}`;
  // Each writer draws its choices and its pauses from streams of its own, so one's timing never
  // changes another's choices.
  const people = [GATE_ADA, GATE_BOB].map(
    (actor, i) => new Person({ actor, rand: prng(options.seed * 101 + i + 1), ledger, t, session }),
  );
  for (const p of people) await p.join();
  const until = Date.now() + seconds * 1_000;
  const streams = people.map((_, i) => prng(options.seed * 31 + i + 1));
  const agentRand = prng(options.seed * 31 + 97);
  const loops = people.map(async (p, i) => {
    const r = streams[i] as () => number;
    while (Date.now() < until) {
      await sleep(60 + Math.floor(r() * 120));
      await p.step();
    }
  });
  await Promise.all([...loops, runAgent(t, { rand: agentRand, ledger, until })]);
  const stored = await drain(t, people, options.drainMs ?? 15_000);
  const lateVersion = await lateJoin(t);
  for (const p of people) p.close();
  const failures = checkGate({ ledger, people, agentId: t.agentId, stored, lateVersion });
  return report({ options, seconds, ledger, people, stored, failures, began, seedRev: t.page.rev });
}

/** Waits for every answer, then for the stored page to be what the copies hold. */
async function drain(t: GateTarget, people: Person[], ms: number): Promise<StoredState> {
  const end = Date.now() + ms;
  while (people.some((p) => p.busy) && Date.now() < end) await sleep(50);
  const want = people.map((p) => canonicalJson(gateView(p.replica.page)));
  let stored = await t.stored();
  while (Date.now() < end) {
    if (want.every((w) => w === canonicalJson(gateView(stored.page)))) break;
    await sleep(250);
    stored = await t.stored();
  }
  return stored;
}

async function lateJoin(t: GateTarget): Promise<number> {
  let version: number | undefined;
  const link = await t.join(GATE_CY, (f) => {
    if (f.kind === "welcome" && version === undefined) version = Number(f.version ?? -1);
  });
  for (let i = 0; i < 250 && version === undefined; i++) await sleep(20);
  link.close();
  return version ?? -1;
}

function report(r: {
  options: PhaseCOptions;
  seconds: number;
  ledger: Ledger;
  people: Person[];
  stored: StoredState;
  failures: string[];
  began: number;
  seedRev: number;
}): PhaseCReport {
  const { ledger, people, stored } = r;
  const n = <T>(list: readonly T[], test: (x: T) => boolean) => list.filter(test).length;
  const status = (s: string) => (x: { answer?: { status: string } }) => x.answer?.status === s;
  const outcome = (s: string) => (c: { outcome: { status: string } }) => c.outcome.status === s;
  const conflicts =
    n(ledger.rejected, (x) => CONFLICT_CODES.has(x.code)) +
    n(ledger.calls, (c) => c.outcome.status === "error" && CONFLICT_CODES.has(c.outcome.code));
  const acks = [...ledger.patches, ...ledger.sets].flatMap((x) =>
    x.answer && "ms" in x.answer ? [x.answer.ms] : [],
  );
  const same = people.filter(
    (p) => canonicalJson(gateView(p.replica.page)) === canonicalJson(gateView(stored.page)),
  ).length;
  return {
    seed: r.options.seed,
    seconds: r.seconds,
    failures: r.failures,
    patches: {
      sent: ledger.patches.length,
      applied: n(ledger.patches, status("applied")),
      rejected: n(ledger.patches, status("rejected")),
    },
    sets: {
      sent: ledger.sets.length,
      applied: n(ledger.sets, status("applied")),
      moved: n(ledger.sets, status("moved")),
      rejected: n(ledger.sets, status("rejected")),
    },
    agent: {
      calls: ledger.calls.length,
      applied: n(ledger.calls, outcome("applied")),
      proposed: n(ledger.calls, outcome("proposed")),
      errors: n(ledger.calls, outcome("error")),
    },
    conflicts,
    notices: ledger.notices,
    version: people[0]?.replica.version ?? 0,
    lastSeq: Math.max(0, ...stored.audit.map((a) => a.seq)),
    checkpoints: stored.page.rev - r.seedRev,
    converged: `${same}/${people.length}`,
    personAckMs: quantiles(acks),
    agentCallMs: quantiles(ledger.calls.map((c) => c.ms)),
    wallMs: Date.now() - r.began,
  };
}
