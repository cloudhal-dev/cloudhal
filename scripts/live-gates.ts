/**
 * RFC-0058 §11a's invariant gates on the live-body room core, many seeds: 3 people and 1 agent
 * (with and without the policy hook refusing one person's steps in a block; then with a size cap
 * and an outside writer too, phase D2), people editing lists, quotes and tables, and a crowd of 10
 * people and 3 agents in three paragraphs. Then §6a.9's "queued claims granted in order" on the claim book: 12 agents
 * queueing on a 10-block body while people preempt and an editor takes over. Nightly in
 * .github/workflows/live-spike.yml, where a failure opens an issue; a failing seed replays with
 * `--from <seed> --seeds 1`. Gate 5 (every agent op lands exactly once: an apply, a proposal or a
 * run branch) runs on the landing desk: agents in runs beside people who sit in blocks, claim and
 * save, budgets, `maxAgents` and replayed checkpoints. Gates 1 and 4 also run on phase C's live
 * fields (the field register, with checkpoints and outside writes) and sequenced page patches (the
 * page sequencer's rebase by component id): 3 people and 1 agent each.
 *
 *   node scripts/live-gates.ts [--seeds 300] [--from 1] [--out gates.json]
 */
import { writeFileSync } from "node:fs";
import { type GateReport, runConvergence } from "../packages/core-ts/src/body-doc/gates/run.ts";
import { runClaimQueue } from "../packages/core-ts/src/live/gates/claim-queue.ts";
import { runFieldGate } from "../packages/core-ts/src/live/gates/fields.ts";
import { runLandings } from "../packages/core-ts/src/live/gates/landings.ts";
import { runPageGate } from "../packages/core-ts/src/live/gates/pages.ts";

const arg = (name: string, fallback: number) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : Number(process.argv[i + 1]);
};
const seeds = arg("seeds", 300);
const from = arg("from", 1);
const outIndex = process.argv.indexOf("--out");
const out = outIndex === -1 ? undefined : process.argv[outIndex + 1];

const scenarios: { name: string; run: (seed: number) => GateReport }[] = [
  { name: "3 people + 1 agent", run: (seed) => runConvergence({ seed }) },
  {
    name: "3 people + 1 agent, refusals",
    run: (seed) => runConvergence({ seed, lockFirstBlockFor: "p1" }),
  },
  {
    name: "3 people + 1 agent, policy and size refusals, outside writes",
    run: (seed) => runConvergence({ seed, lockFirstBlockFor: "p1", maxChars: 80, outside: true }),
  },
  {
    name: "structure: lists, quotes and tables, refusals",
    run: (seed) => runConvergence({ seed, structure: true, lockFirstBlockFor: "p1" }),
  },
  {
    name: "crowd: 10 people + 3 agents, 3 paragraphs",
    run: (seed) => runConvergence({ seed, people: 10, agents: 3, blocks: 3, ticks: 3000 }),
  },
];

const began = performance.now();
const failed: { scenario: string; seed: number; failures: string[] }[] = [];
const totals: Record<
  string,
  { runs: number; versions: number; rebased: number; refused: number; dropped: number }
> = {};
for (const s of scenarios) {
  const t = { runs: 0, versions: 0, rebased: 0, refused: 0, dropped: 0 };
  // The crowd is ten times the work of the others: a tenth of the seeds.
  const count = s.name.startsWith("crowd") ? Math.max(1, Math.round(seeds / 10)) : seeds;
  for (let seed = from; seed < from + count; seed++) {
    const r = s.run(seed);
    t.runs++;
    t.versions += r.stats.version;
    t.rebased += r.stats.rebased;
    t.refused += r.stats.refused;
    t.dropped += r.stats.dropped;
    if (r.failures.length)
      failed.push({ scenario: s.name, seed, failures: r.failures.slice(0, 5) });
  }
  totals[s.name] = t;
  console.log(
    `${failed.some((f) => f.scenario === s.name) ? "✗" : "✓"} ${s.name}: ${JSON.stringify(t)}`,
  );
}
// §6a.9: queued claims granted in order. Cheap (about 4 ms a seed), so every seed runs it.
const claimsName = "claims: 12 agents queueing on 10 blocks";
const claimTotals = { runs: 0, granted: 0, queued: 0, grantedFromQueue: 0, expired: 0 };
for (let seed = from; seed < from + seeds; seed++) {
  const r = runClaimQueue({ seed });
  claimTotals.runs++;
  claimTotals.granted += r.stats.granted;
  claimTotals.queued += r.stats.queued;
  claimTotals.grantedFromQueue += r.stats.grantedFromQueue;
  claimTotals.expired += r.stats.expired;
  if (r.failures.length)
    failed.push({ scenario: claimsName, seed, failures: r.failures.slice(0, 5) });
}
console.log(
  `${failed.some((f) => f.scenario === claimsName) ? "✗" : "✓"} ${claimsName}: ${JSON.stringify(claimTotals)}`,
);

// §11a gate 5: every agent op lands exactly once. Cheap too (about 3 ms a seed).
const landingsName = "gate 5: agent ops land once (8 agents, 2 people, 40 blocks)";
const landingTotals: Record<string, number> = { runs: 0 };
for (let seed = from; seed < from + seeds; seed++) {
  const r = runLandings({ seed });
  landingTotals.runs = (landingTotals.runs ?? 0) + 1;
  for (const [k, v] of Object.entries(r.stats)) landingTotals[k] = (landingTotals[k] ?? 0) + v;
  if (r.failures.length)
    failed.push({ scenario: landingsName, seed, failures: r.failures.slice(0, 5) });
}
console.log(
  `${failed.some((f) => f.scenario === landingsName) ? "✗" : "✓"} ${landingsName}: ${JSON.stringify(landingTotals)}`,
);

// Phase C: gates 1 and 4 on live fields and page patches (about 2 ms and 7 ms a seed).
const editTotals: Record<string, Record<string, number>> = {};
const editGates: {
  name: string;
  run: (seed: number) => Promise<{ failures: string[]; stats: Record<string, number> }>;
}[] = [
  {
    name: "fields: 3 people + 1 agent, checkpoints, outside writes",
    run: (seed) => runFieldGate({ seed }),
  },
  { name: "pages: 3 people + 1 agent, stale patches", run: async (seed) => runPageGate({ seed }) },
];
for (const g of editGates) {
  const t: Record<string, number> = { runs: 0 };
  for (let seed = from; seed < from + seeds; seed++) {
    const r = await g.run(seed);
    t.runs = (t.runs ?? 0) + 1;
    for (const [k, v] of Object.entries(r.stats)) t[k] = (t[k] ?? 0) + v;
    if (r.failures.length)
      failed.push({ scenario: g.name, seed, failures: r.failures.slice(0, 5) });
  }
  editTotals[g.name] = t;
  console.log(
    `${failed.some((f) => f.scenario === g.name) ? "✗" : "✓"} ${g.name}: ${JSON.stringify(t)}`,
  );
}

const report = {
  seeds,
  from,
  ms: Math.round(performance.now() - began),
  totals: { ...totals, [claimsName]: claimTotals, [landingsName]: landingTotals, ...editTotals },
  failed,
};
if (out) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
for (const f of failed.slice(0, 20))
  console.log(`✗ ${f.scenario}, seed ${f.seed}: ${f.failures.join("; ")}`);
if (failed.length) {
  console.log(`${failed.length} failing runs`);
  process.exit(1);
}
