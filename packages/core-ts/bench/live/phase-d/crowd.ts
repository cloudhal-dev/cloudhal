/**
 * RFC-0058 §6a.9's crowd on the real room (phase D, #680): `people` Studio tabs type single CJK
 * characters into the last `hot` paragraphs of a live body through the editor's `CommitClient`
 * (the gate's `Typist`, one batch in flight each), while `agents` each rewrite a paragraph of their
 * own with `edit_body` and `ifHash` (phase B's direct writers, through the room's `/write`). An
 * observer tab follows the body's history.
 *
 * Reported, never judged: the rebase rate (batches the room answered at a version other than the
 * one they were made at), the refusal rate (steps refused, by code: `unmappable` is after mapping),
 * people's batch answers (`personOp` p50/p95, send to `accepted`), the agents' landings and call
 * latency, and the driver's CPU in cores. Judged by `verdict.ts`: every tab converged on the
 * observer's document, no word lost or duplicated in the stored body after the last checkpoint
 * (`wordFailures`), no client went 5 s without an answered batch (`maxBatchWaitMs`), the clients'
 * own accounts (sent = committed + refused, no mismatches), and no errors.
 */
import type { LiveActor } from "@cloudhal/core-contracts";
import { Transform } from "@tiptap/pm/transform";
import { prng, wordMaker } from "../../../src/body-doc/gates/edits.ts";
import { type Agents, directWriter, openAgent } from "../phase-b/agents.ts";
import { type Seeded, Ledger as SwarmLedger } from "../phase-b/ledger.ts";
import { type SwarmTarget, sleep } from "../phase-b/target.ts";
import { quantiles } from "../phase-c/target.ts";
import { wordFailures } from "./checks.ts";
import { Ledger } from "./ledger.ts";
import { Observer } from "./observer.ts";
import { drain, saved, until } from "./scenario.ts";
import { seedBodies, swarmBodyTarget } from "./swarm-target.ts";
import type { BodyGateTarget } from "./target.ts";
import { type PersonEdit, Typist } from "./typist.ts";

export interface BodyCrowdOptions {
  people: number;
  agents: number;
  /** The paragraphs people type in (the last ones; agents own the others). */
  hot: number;
  seconds: number;
  /** Mean gap between one person's keystrokes, and between one agent's writes (ms). */
  typeEveryMs: number;
  callEveryMs: number;
  seed?: number;
}

/** A person's tab in a measurement (`crowd.ts`, `presence.ts`). */
export function tabActor(prefix: string, n: number): LiveActor {
  return {
    kind: "human",
    id: `user_${prefix}${String(n).padStart(10 - prefix.length, "0")}`,
    // The tab's `clientId` is `tab-<name>`, whose pattern has no spaces.
    name: `${prefix}${n}`,
    color: "#2f6fdb",
    client: "studio",
  };
}

/** Typing in the hot paragraphs: one character at a random place, or (1 in 6) one deleted. */
export function hotEdit(hot: ReadonlySet<string>): PersonEdit {
  return (doc, rand, word) => {
    const places: { from: number; size: number }[] = [];
    doc.forEach((node, offset) => {
      if (node.isTextblock && hot.has(String(node.attrs.blockId)))
        places.push({ from: offset + 1, size: node.content.size });
    });
    const p = places[Math.floor(rand() * places.length)];
    if (!p) return [];
    const tr = new Transform(doc);
    if (p.size > 0 && rand() < 1 / 6) {
      const at = p.from + Math.floor(rand() * p.size);
      tr.delete(at, at + 1);
    } else tr.insert(p.from + Math.floor(rand() * (p.size + 1)), doc.type.schema.text(word()));
    return tr.steps;
  };
}

/** Phase B's agents, one paragraph each, until `until` (ms, the driver's clock). */
export async function startWriters(
  t: SwarmTarget,
  o: { seed: Seeded; blocks: string[]; until: number; callEveryMs: number },
) {
  const s = { t, ledger: new SwarmLedger(o.seed), loseAnswers: 0 };
  const a: Agents = { s, until: o.until, callEveryMs: o.callEveryMs, principals: 20 };
  const loops: Promise<void>[] = [];
  for (const [n, block] of o.blocks.entries()) {
    const ctx = await openAgent(a, n, { label: "Body writer" });
    loops.push(directWriter(a, ctx, block));
  }
  return { ledger: s.ledger, loops };
}

/** The agents' writes by landing, call latency and failures to answer (errors). */
export function writerNumbers(ledger: SwarmLedger) {
  const landings: Record<string, number> = {};
  for (const op of ledger.ops) landings[op.landing] = (landings[op.landing] ?? 0) + 1;
  const refusals: Record<string, number> = {};
  for (const op of ledger.ops) if (op.code) refusals[op.code] = (refusals[op.code] ?? 0) + 1;
  return {
    writes: ledger.ops.length,
    landings,
    refusals,
    agentCall: quantiles(ledger.agentCalls),
    unanswered: landings.unanswered ?? 0,
  };
}

/** The driver's CPU over a stretch, in cores: near 1 means the load generator was the limit. */
export function cores(used: NodeJS.CpuUsage, seconds: number): number {
  return Math.round(((used.user + used.system) / 1e6 / Math.max(seconds, 0.001)) * 100) / 100;
}

const rate = (n: number, of: number) => (of ? Math.round((n / of) * 1000) / 1000 : 0);

/** Waits as the gate does: a failure only when nothing moves for a minute. */
function waiter(t: BodyGateTarget, failures: string[], moving: () => string) {
  return async (label: string, done: () => boolean) => {
    if (!(await until(t, done, moving))) failures.push(`stalled: ${label}`);
  };
}

/** Each person's accounts: gate 4 (sent = committed + refused) and gate 7 (no mismatches). */
function accounts(people: readonly Typist[], failures: string[]): void {
  for (const p of people) {
    const s = p.stats;
    if (s.sent !== s.committed + s.refused)
      failures.push(
        `${p.actor.name}: sent ${s.sent}, committed ${s.committed} + refused ${s.refused}`,
      );
    if (s.mismatches) failures.push(`${p.actor.name}: ${s.mismatches} rebase mismatches`);
  }
}

export async function bodyCrowd(
  t: SwarmTarget,
  o: BodyCrowdOptions,
): Promise<Record<string, unknown>> {
  const runSeed = o.seed ?? 7;
  const seed = await seedBodies(t, o.agents + o.hot);
  const links = { errors: 0 };
  const gt = swarmBodyTarget(t, seed, links);
  const ledger = new Ledger();
  const failures: string[] = [];
  const observer = new Observer(gt, ledger, { sample: false });
  const ids = seed.blocks.map((b) => b.id);
  const edit = hotEdit(new Set(ids.slice(-o.hot)));
  const word = wordMaker();
  const entry = { siteId: seed.siteId, id: seed.entryId };
  const people = Array.from(
    { length: o.people },
    (_, i) =>
      new Typist({
        actor: tabActor("crowd", i + 1),
        rand: prng(runSeed * 101 + i + 1),
        word,
        ledger,
        t: gt,
        seed: runSeed,
        entry,
        edit,
        mix: { edit: 1, presence: 0, drop: 0 },
      }),
  );
  const wait = waiter(gt, failures, () =>
    [observer.history?.version, ledger.acks.length, ledger.savedVersions.length].join("|"),
  );
  await observer.join();
  await wait("the observer's welcome", () => observer.history !== undefined);
  for (const p of people) await p.join();
  await wait("people's welcomes", () => people.every((p) => p.welcomed));

  const until = performance.now() + o.seconds * 1_000;
  const writers = await startWriters(t, {
    seed,
    blocks: ids.slice(0, o.agents),
    until,
    callEveryMs: o.callEveryMs,
  });
  const began = performance.now();
  const cpu = process.cpuUsage();
  let longest = 0;
  let sampling = true;
  const sampler = (async () => {
    while (sampling) {
      const now = performance.now();
      for (const p of people) longest = Math.max(longest, p.waiting(now));
      await sleep(100);
    }
  })();
  const typing = people.map(async (p, i) => {
    const rand = prng(runSeed * 7 + i);
    while (performance.now() < until) {
      await sleep(o.typeEveryMs * (0.5 + rand()));
      await p.act();
    }
  });
  await Promise.all([...typing, ...writers.loops]);
  const elapsed = (performance.now() - began) / 1_000;
  const used = process.cpuUsage(cpu);
  await drain(people, wait);
  sampling = false;
  await sampler;
  for (const ms of ledger.acks) longest = Math.max(longest, ms);

  await wait("the observer caught up", () =>
    people.every((p) => p.client?.version === observer.history?.version),
  );
  const h = observer.history;
  const converged = people.filter((p) => h && p.doc?.eq(h.doc)).length;
  accounts(people, failures);
  for (const p of people) p.close();
  await wait("the last checkpoint", () => saved(ledger, observer));
  const stored = await gt.stored();
  observer.close();
  if (h) failures.push(...wordFailures(h, stored.entry.body.value));
  else failures.push("the observer never got the body");
  const agents = writerNumbers(writers.ledger);
  const { batches, rebased, steps, refused } = ledger.crowd;
  return {
    people: o.people,
    agents: o.agents,
    hot: o.hot,
    seconds: o.seconds,
    elapsedSeconds: Math.round(elapsed),
    batches,
    steps,
    rebaseRate: rate(rebased, batches),
    refusalRate: rate(refused, steps),
    refusedBy: ledger.refusedBy,
    maxBatchWaitMs: Math.round(longest),
    personOp: quantiles(ledger.acks),
    converged: `${converged}/${people.length}`,
    words: h ? [...h.net.values()].filter((n) => n > 0).length : 0,
    versions: h ? h.version - h.start : 0,
    checkpoints: ledger.savedVersions.length,
    reloads: ledger.reloads,
    rejected: ledger.rejected,
    notices: ledger.notices,
    agentWrites: agents,
    driverCores: cores(used, elapsed),
    errors: links.errors + agents.unanswered,
    failures: [...new Set(failures)].slice(0, 20),
    failureCount: failures.length,
  };
}
