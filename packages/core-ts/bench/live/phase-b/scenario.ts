/**
 * RFC-0058 §6a.9's phase B swarm gate on the real `WorkspaceRoom` (through `worker.ts`): agents
 * write through the room (direct writes, queued claims, orchestrated plans; `agents.ts`) while
 * people move, claim, drop and rejoin, and one person takes over an agent's work item
 * (`people.ts`); optionally a handoff moves the room to another instance mid-run (the cluster's
 * SIGTERM). Then the room's checkpoints are awaited and `checks.ts` judges the ledger against the
 * store. Run by `../miniflare.ts` and `../cluster.ts` (CI-only) and, tiny, by a unit test.
 */
import { sha256Hex } from "../../../src/hash.ts";
import { quantiles } from "../driver.ts";
import {
  type Agents,
  directWriter,
  openAgent,
  orchestrate,
  type Plan,
  queuer,
  subAgent,
  watchBoard,
} from "./agents.ts";
import { checkSwarm, type StoredEntry } from "./checks.ts";
import { Ledger, type Seeded } from "./ledger.ts";
import { behave, crowd, leave } from "./people.ts";
import { getJson, type SwarmTarget, sleep } from "./target.ts";
import { LATENCY_FAILURE } from "./verdict.ts";

export interface PhaseBOptions {
  agents: number;
  people: number;
  seconds: number;
  /** Mean gap between one agent's calls (default 3 s). */
  callEveryMs?: number;
  seed?: number;
  /** The share of writes whose answer is lost and sent again (default 5 %). */
  loseAnswers?: number;
  /** One handoff at 40 % of the run: the caller moves the room to another instance. */
  handoff?: () => Promise<Record<string, unknown>>;
  /** People's p95 op latency must stay under this (ms; §6a.9: 150). */
  personP95Ms?: number;
}

/** How the agents split: a fifth orchestrated (4 plans), 30 % queuing, the rest direct. */
export function roles(agents: number) {
  const orchestrators = Math.max(1, Math.round(agents / 50));
  const subAgents = Math.max(orchestrators, Math.round(agents * 0.2));
  const queuers = Math.max(1, Math.round(agents * 0.3));
  const direct = Math.max(0, agents - orchestrators - subAgents - queuers);
  const hot = Math.max(1, Math.round(queuers / 6));
  const itemsPerPlan = Math.max(2, Math.round((subAgents / orchestrators) * 1.5));
  return { orchestrators, subAgents, queuers, direct, hot, itemsPerPlan };
}

/** Paragraphs the article needs: one per direct writer, the hot ones, every plan's. */
export function blocksFor(agents: number): number {
  const r = roles(agents);
  return r.direct + r.hot + r.orchestrators * r.itemsPerPlan + 4;
}

async function startAgents(a: Agents, seed: Seeded, agents: number): Promise<Promise<unknown>[]> {
  const r = roles(agents);
  const ids = seed.blocks.map((b) => b.id);
  const direct = ids.slice(0, r.direct);
  const hot = ids.slice(r.direct, r.direct + r.hot);
  let planFrom = r.direct + r.hot;
  let n = 0;
  const loops: Promise<unknown>[] = [];
  const plans: Plan[] = [];
  for (let o = 0; o < r.orchestrators; o++) {
    const ctx = await openAgent(a, n++, { label: `Swarm plan ${o}` });
    const plan = await orchestrate(a, ctx, ids.slice(planFrom, planFrom + r.itemsPerPlan));
    planFrom += r.itemsPerPlan;
    plans.push(plan);
    loops.push(watchBoard(a, plan));
  }
  for (let k = 0; k < r.subAgents; k++) {
    const plan = plans[k % plans.length] as Plan;
    const ctx = await openAgent(a, n++, {
      label: "Swarm sub-agent",
      parentRunId: plan.orchestrator.run.runId,
    });
    // Two sub-agents disconnect holding an item (its claim lapses; the item goes back).
    loops.push(subAgent(a, ctx, plan, k === 1 || k === 3));
  }
  for (let k = 0; k < r.queuers; k++) {
    const ctx = await openAgent(a, n++, { label: "Swarm queuer" });
    loops.push(queuer(a, ctx, hot[k % hot.length] as string, 0.1));
  }
  for (const block of direct) {
    const ctx = await openAgent(a, n++, { label: "Swarm writer" });
    loops.push(directWriter(a, ctx, block));
  }
  return loops;
}

/** Waits until every applied op is in the store (the room's checkpoints), at most a minute. */
async function drained(t: SwarmTarget, ledger: Ledger): Promise<StoredEntry> {
  const path = `/entry?entry=${ledger.seed.entryId}`;
  const want = new Set<number>();
  for (const o of ledger.ops) if (o.landing === "applied" && o.seq !== undefined) want.add(o.seq);
  const began = performance.now();
  for (;;) {
    const stored = await getJson<StoredEntry>(t, path).catch(() => undefined);
    const have = new Set(stored?.audit.map((r) => r.seq));
    const missing = [...want].filter((s) => !have.has(s)).length;
    if (stored && (missing === 0 || performance.now() - began > 60_000)) return stored;
    await sleep(1_000);
  }
}

async function hashes(ledger: Ledger): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const op of ledger.ops) out.set(op.text, await sha256Hex(op.text));
  return out;
}

const fromEvents = (ledger: Ledger) => Object.fromEntries([...ledger.events].sort());

export async function phaseBSwarm(t: SwarmTarget, o: PhaseBOptions) {
  const seed = (await (
    await t.fetch(t.up()[0] ?? 0, `/seed?blocks=${blocksFor(o.agents)}`, { method: "POST" })
  ).json()) as Seeded;
  const ledger = new Ledger(seed);
  const s = { t, ledger, loseAnswers: o.loseAnswers ?? 0.05 };
  const people = await crowd(t, ledger, o.people);
  const until = performance.now() + o.seconds * 1_000;
  const a: Agents = { s, until, callEveryMs: o.callEveryMs ?? 3_000, principals: 20 };
  const began = performance.now();
  const cpu = process.cpuUsage();
  const loops = await startAgents(a, seed, o.agents);
  const behaving = behave(people, { until, seconds: o.seconds, seed: o.seed ?? 7 });
  let handoff: Record<string, unknown> | undefined;
  if (o.handoff) {
    await sleep(began + o.seconds * 400 - performance.now());
    handoff = await o.handoff().catch((e) => ({ error: String(e) }));
  }
  await Promise.all([behaving, ...loops]);
  const elapsed = (performance.now() - began) / 1_000;
  const used = process.cpuUsage(cpu);
  leave(people);
  const stored = await drained(t, ledger);
  const byText = await hashes(ledger);
  const failures = checkSwarm(ledger, stored, (text) => byText.get(text) ?? "");
  if (!ledger.events.get("takeover_held"))
    failures.push("no person took over an agent's work item");
  const personOp = quantiles(ledger.personOps);
  const limit = o.personP95Ms ?? 150;
  if (!(personOp.p95 < limit)) failures.push(`${LATENCY_FAILURE} ${personOp.p95} ms ≥ ${limit} ms`);
  const landings: Record<string, number> = {};
  for (const op of ledger.ops) landings[op.landing] = (landings[op.landing] ?? 0) + 1;
  const refusals: Record<string, number> = {};
  for (const op of ledger.ops) if (op.code) refusals[op.code] = (refusals[op.code] ?? 0) + 1;
  return {
    agents: o.agents,
    people: o.people,
    roles: roles(o.agents),
    seconds: o.seconds,
    /** From the first agent to the last call answered (the tail lets plans finish). */
    elapsedSeconds: Math.round(elapsed),
    writes: ledger.ops.length,
    writesPerSecond: Math.round(ledger.ops.filter((op) => op.sentAt < until).length / o.seconds),
    landings,
    refusals,
    auditRows: stored.audit.length,
    agentCall: quantiles(ledger.agentCalls),
    personOp,
    notices: Object.fromEntries(ledger.notices),
    events: fromEvents(ledger),
    grantsSeen: ledger.grants.length,
    /** This driver's CPU over the load, in cores: near 1 means the load generator was the limit. */
    driverCores:
      Math.round(((used.user + used.system) / 1e6 / Math.max(elapsed, 0.001)) * 100) / 100,
    ...(handoff ? { handoff } : {}),
    failures: failures.slice(0, 20),
    failureCount: failures.length,
  };
}
