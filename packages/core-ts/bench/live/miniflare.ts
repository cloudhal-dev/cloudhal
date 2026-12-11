/**
 * RFC-0058 phase 0 on Miniflare: parse time, commit latency, one large write, a socket hop and the
 * swarm runs, against the probe Worker. Phase B (B7, §6a.9): the crowd on the probe's room core,
 * and the 200-agent swarm on the real `WorkspaceRoom` through the swarm Worker
 * (`phase-b/worker.ts`, over D1). Phase D (#680): the crowd and body presence on a live body in
 * that same room (`phase-d/crowd.ts`, `phase-d/presence.ts`; the crowd's latency reported, body
 * presence's judged, #634; `LIVE_PRESENCE_40=1` adds the nightly `bodyPresence40`, reported).
 * CI-only by default (`.github/workflows/live-spike.yml`); `--quick` runs small sizes for a local
 * check, and `--only <prefix>` only the steps whose names start with it.
 *
 *   node packages/core-ts/bench/live/miniflare.ts [--quick] [--only body] [--out report.json]
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { Miniflare } from "miniflare";
import { bundleSizes, probeDir } from "./build.ts";
import { bigWrite, commits, notes, parse, problems, swarm, wsHop } from "./driver.ts";
import { phaseBSwarm } from "./phase-b/scenario.ts";
import { HttpTarget } from "./phase-b/target.ts";
import { latencyNotes, phaseBProblems } from "./phase-b/verdict.ts";
import { phaseDSteps } from "./phase-d/steps.ts";
import { phaseDNotes, phaseDProblems } from "./phase-d/verdict.ts";

const quick = process.argv.includes("--quick");
const outIndex = process.argv.indexOf("--out");
const out = outIndex === -1 ? undefined : process.argv[outIndex + 1];
const onlyIndex = process.argv.indexOf("--only");
const only = onlyIndex === -1 ? "" : (process.argv[onlyIndex + 1] ?? "");

const probe = await probeDir();
const mf = new Miniflare({
  modules: true,
  scriptPath: probe.file,
  modulesRoot: probe.dir,
  compatibilityDate: "2026-07-01",
  durableObjects: { ROOMS: { className: "SpikeRoom", useSQLite: true } },
  port: 0,
});
try {
  const url = (await mf.ready).toString().replace(/\/$/, "");
  const t = { a: url, b: url };
  const report: Record<string, unknown> = { runtime: "miniflare", bundle: await bundleSizes() };
  const step = async (name: string, run: () => Promise<unknown>) => {
    if (!name.startsWith(only)) return;
    const began = performance.now();
    try {
      report[name] = await run();
    } catch (error) {
      report[name] = { error: String(error) };
    }
    console.log(
      `✓ ${name} (${Math.round(performance.now() - began)} ms)`,
      JSON.stringify(report[name]),
    );
  };
  await step("parse", () => parse(t, quick ? [500] : [500, 2000, 5000]));
  await step("commits", () => commits(t, "commit", quick ? 10 : 40));
  await step("write1MB", () => bigWrite(t, 1_048_576));
  await step("write2MB", () => bigWrite(t, 2_097_152));
  await step("wsHop", () => wsHop(t, quick ? 10 : 60));
  const sizes = quick ? [20] : [50, 200, 500];
  for (const agents of sizes)
    await step(`swarm${agents}`, () => swarm(t, { agents, seconds: quick ? 4 : 20 }));
  // A rebase window of 3 steps: people fall out of it and must reload (resync).
  await step("swarmResync", () => swarm(t, { agents: 20, seconds: 4, keep: 3 }));
  if (!quick)
    await step("swarm200Unconfirmed", () => swarm(t, { agents: 200, log: "unconfirmed" }));
  // §6a.9's crowd: people typing in the last four paragraphs, agents rewriting the others.
  await step(quick ? "crowd10" : "crowd40", () =>
    swarm(t, {
      agents: quick ? 10 : 100,
      people: quick ? 10 : 40,
      hot: 4,
      seconds: quick ? 4 : 20,
    }),
  );
  await step(quick ? "phaseB12" : "phaseB200", () =>
    withSwarm(probe.swarm, (url) =>
      phaseBSwarm(new HttpTarget([url]), {
        agents: quick ? 12 : 200,
        people: quick ? 3 : 10,
        seconds: quick ? 4 : 30,
        callEveryMs: quick ? 400 : 4_000,
      }),
    ),
  );
  for (const [name, run] of phaseDSteps(quick))
    await step(name, () => withSwarm(probe.swarm, (url) => run(new HttpTarget([url]))));
  if (out) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
  // People's latency is reported here, not judged: the crowd's and the swarm's (verdict.ts, #605);
  // body presence's too: its p95 is judged on the workerd cluster (phase-d/verdict.ts, #634, #694).
  const verdict = { swarmLatency: "report" } as const;
  const presence = { presenceLatency: "report" } as const;
  for (const n of [
    ...notes(report),
    ...latencyNotes(report, verdict),
    ...phaseDNotes(report, presence),
  ])
    console.log(`! ${n}`);
  const failed = [
    ...problems(report),
    ...phaseBProblems(report, verdict),
    ...phaseDProblems(report, presence),
  ];
  for (const p of failed) console.log(`✗ ${p}`);
  if (failed.length) process.exitCode = 1;
} finally {
  await mf.dispose();
  probe.dispose();
}

/** The real room (the swarm Worker): its own Miniflare, with D1 and a generated session secret. */
async function withSwarm<T>(script: string, run: (url: string) => Promise<T>): Promise<T> {
  const secret = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
  const swarmMf = new Miniflare({
    modules: true,
    scriptPath: script,
    modulesRoot: path.dirname(script),
    compatibilityDate: "2026-07-01",
    compatibilityFlags: ["nodejs_compat"],
    durableObjects: { ROOMS: { className: "WorkspaceRoom", useSQLite: true } },
    d1Databases: ["DB"],
    bindings: { BETTER_AUTH_SECRET: secret },
    port: 0,
  });
  try {
    return await run((await swarmMf.ready).toString().replace(/\/$/, ""));
  } finally {
    await swarmMf.dispose();
  }
}
