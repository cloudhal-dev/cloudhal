/**
 * RFC-0059's "before phase 4" measurement (#678): a site's history in D1, as today, against a
 * prototype `SiteHistory` Durable Object fed by a dirty set, and against the same dirty set with
 * the history left in D1. Everything runs on workerd through Miniflare, on one machine and one
 * thread: there is no network (`--rtt` adds a wait to every call), and two objects never run at
 * the same time, so throughput here compares the work done, not what separate machines would give.
 *
 * On demand only, never in `pnpm check`. From `packages/core-ts`:
 *
 *   pnpm bench:site-history                       # every scenario, a minute or so each
 *   pnpm bench:site-history saves --sizes=100,1000,5000 --rounds=40
 *   pnpm bench:site-history crowd --agents=1,5,20 --seconds=3 --rtt=10
 *   pnpm bench:site-history crowd-publish --agents=20 --arms=today   # a person publishes meanwhile
 *   pnpm bench:site-history sites hot             # 20 agents on 20 sites; 5 on one article
 *   pnpm bench:site-history late busy             # a slow call; the SQL time of a save, on Node
 *   pnpm bench:site-history bill                  # usage per save, priced (`bill.ts`)
 *   pnpm bench:site-history history --snapshots=10000
 *   pnpm bench:site-history commit --sizes=3000,10000 --body=16000   # RFC-0063 phase 4's one batch
 *   pnpm bench:site-history pace --rates=5,10,20,40 --seconds=15      # on a real D1 only
 *
 * **On a real D1** (costs money; a Free account's daily limit is shared with its live sites, so
 * never there). `bundle --out=<dir>` writes the Worker; deploy it with a D1 database bound as `DB`
 * and a random secret `TOKEN`, then run any scenario without the `object` arm with `BENCH_URL` and
 * `BENCH_TOKEN` set. It stops at `--max-written` rows (500,000). Delete both afterwards.
 *
 * It prints markdown tables. The databases go in a temporary directory (about 500 MB for
 * `history`), removed at the end. #638's own harness was never committed; it is in a comment there.
 */
import { writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { bill } from "./bill.ts";
import { busy } from "./busy.ts";
import { commits } from "./commit.ts";
import { pace } from "./pace.ts";
import { type Bench, bundleWorker, remoteBench, startBench } from "./runtime.ts";
import { ARMS, type Arm } from "./saves.ts";
import { crowd, history, hops, late, type Options, saves } from "./scenarios.ts";

const args = process.argv.slice(2);
const flag = (name: string, fallback: string) =>
  args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const list = (name: string, fallback: string) => flag(name, fallback).split(",").map(Number);

const options: Options = {
  sizes: list("sizes", "100,1000,5000"),
  agents: list("agents", "1,5,20"),
  bodyBytes: Number(flag("body", "4096")),
  rounds: Number(flag("rounds", "40")),
  seconds: Number(flag("seconds", "3")),
  rttMs: Number(flag("rtt", "10")),
  snapshots: Number(flag("snapshots", "10000")),
  arms: flag("arms", ARMS.join(",")).split(",") as Arm[],
};
const nodes = Number(flag("nodes", "1000"));

const remote = process.env.BENCH_URL
  ? {
      url: process.env.BENCH_URL.replace(/\/$/, ""),
      token: process.env.BENCH_TOKEN ?? "",
      maxWritten: Number(flag("max-written", "500000")),
    }
  : undefined;

const SCENARIOS: Readonly<Record<string, (bench: Bench) => Promise<string>>> = {
  hops,
  saves: (b) => saves(b, options),
  crowd: (b) =>
    crowd(
      b,
      options,
      options.agents.map((agents) => ({ agents, nodes, rttMs: 0 })),
    ),
  "crowd-rtt": (b) =>
    crowd(
      b,
      options,
      options.agents.map((agents) => ({ agents, nodes, rttMs: options.rttMs })),
    ),
  "crowd-publish": (b) =>
    crowd(
      b,
      options,
      options.agents.map((agents) => ({ agents, nodes, rttMs: options.rttMs, publish: true })),
    ),
  sites: (b) =>
    crowd(b, options, [
      { agents: 20, sites: 20, nodes: Math.min(nodes, 300), rttMs: options.rttMs },
    ]),
  hot: (b) => crowd(b, options, [{ agents: 5, nodes: 100, rttMs: options.rttMs, hot: true }]),
  late: (b) => late(b, options),
  busy: () => busy(options),
  bill: (b) => bill(b, options),
  commit: (b) => commits(b, options),
  pace: (b) =>
    pace(b, {
      ...options,
      agents: options.agents.at(-1) ?? 20,
      rates: list("rates", "5,10,20,40"),
      nodes,
    }),
  history: (b) => history(b, options, nodes),
};

const names = args.filter((a) => !a.startsWith("--"));
if (names[0] === "bundle") {
  const out = path.join(flag("out", "."), "worker.js");
  writeFileSync(out, await bundleWorker());
  console.log(out);
  process.exit(0);
}
for (const name of names.length > 0 ? names : Object.keys(SCENARIOS)) {
  const scenario = SCENARIOS[name];
  if (!scenario) throw new Error(`unknown scenario ${name}: ${Object.keys(SCENARIOS).join(", ")}`);
  const load = () => os.loadavg()[0]?.toFixed(1);
  const before = load();
  const t0 = performance.now();
  const bench = remote
    ? await remoteBench(remote)
    : await startBench({ freshConnections: name === "history" });
  try {
    const report = await scenario(bench);
    const s = ((performance.now() - t0) / 1000).toFixed(0);
    console.log(`\n### ${name} (${s} s, load ${before} → ${load()})\n\n${report}`);
  } finally {
    await bench.dispose();
  }
}
