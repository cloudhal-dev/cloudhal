/**
 * RFC-0058 phase 0 on a 2-instance workerd cluster over SeaweedFS (the self-host store, RFC-0047):
 * commit and output-gate latency with the bucket behind it, a 2 MB write (workerd#8275), the
 * socket hop across instances, the SIGTERM handoff smoke and the swarm runs. Phase B (B7, §6a.9):
 * the crowd on the probe's room core, and the 200-agent swarm on the real `WorkspaceRoom` (the
 * swarm Worker, `phase-b/worker.ts`, a second service over workerd's own D1) with a SIGTERM
 * handoff of the instance holding the room halfway through, three times: people's p95 is judged
 * on the median of the three (#605). Phase D (#680): the crowd and body presence on a live body
 * in that room across both instances (`phase-d/steps.ts`; the crowd's latency reported, body
 * presence's judged, #634). Nightly, `LIVE_REPEAT_CROWD=3` repeats crowd40 and bodyCrowd40 after
 * an idle-room canary (`bistability.ts`) and `LIVE_PRESENCE_40=1` adds `bodyPresence40`; their
 * latency is reported only. CI-only
 * (`.github/workflows/live-spike.yml`): it needs Docker and the image's workerd
 * (`npm ci --prefix deploy/docker/workerd`).
 *
 *   node packages/core-ts/bench/live/cluster.ts --workerd <path> [--out report.json] [--quick]
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ensureBucket } from "../../../cli/src/selfhost/s3.ts";
import { bistabilityNotes, crowdRepeats, repeatCrowd } from "./bistability.ts";
import { probeDir } from "./build.ts";
import { bigWrite, commits, notes, problems, swarm, wsHop } from "./driver.ts";
import { handoff } from "./handoff.ts";
import { phaseBSwarm } from "./phase-b/scenario.ts";
import { HttpTarget } from "./phase-b/target.ts";
import { latencyNotes, phaseBProblems, withRepeats } from "./phase-b/verdict.ts";
import { phaseDSteps } from "./phase-d/steps.ts";
import { phaseDNotes, phaseDProblems } from "./phase-d/verdict.ts";

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
};
const quick = process.argv.includes("--quick");
const workerd = arg("workerd") ?? "workerd";
const out = arg("out");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const STORE_IMAGE = /image: (chrislusf\/seaweedfs:\S+)/.exec(
  readFileSync(path.join(root, "deploy/docker/compose.yml"), "utf8"),
)?.[1];
if (!STORE_IMAGE) throw new Error("compose.yml names no SeaweedFS image");

const store = `cloudhal-live-${process.pid}`;
/** Random hex (WebCrypto: core-ts types node:crypto for Workers). */
const hex = (bytes: number) =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString("hex");
const creds = { key: hex(12), secret: hex(24) };
const S3 = "http://127.0.0.1:18333";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const docker = (args: string[]) => execFileSync("docker", args, { encoding: "utf8" }).trim();

function startStore(): void {
  const config = JSON.stringify({
    identities: [
      {
        name: "live",
        credentials: [{ accessKey: creds.key, secretKey: creds.secret }],
        actions: ["Admin", "Read", "Write", "List", "Tagging"],
      },
    ],
  });
  docker([
    "run",
    "-d",
    "--name",
    store,
    "-p",
    "127.0.0.1:18333:8333",
    "-e",
    `S3_CONFIG=${config}`,
    "--entrypoint",
    "/bin/sh",
    STORE_IMAGE as string,
    "-c",
    'printf "%s" "$S3_CONFIG" > /tmp/s3.json && exec weed server -dir=/data -s3 -s3.config=/tmp/s3.json -master.volumeSizeLimitMB=256',
  ]);
}

async function bucket(): Promise<void> {
  const target = {
    endpoint: S3,
    bucket: "live",
    region: "us-east-1",
    key: creds.key,
    secret: creds.secret,
  };
  for (let i = 0; ; i++) {
    try {
      await ensureBucket(target);
      return;
    } catch (error) {
      if (i > 60) throw error;
      await sleep(1000);
    }
  }
}

const q = (s: string) => JSON.stringify(s);

/** The swarm Worker's session secret: generated per run, never a fixed one. */
const swarmSecret = hex(32);
const D1 = `(name = "DB", wrapped = (moduleName = "cloudflare-internal:d1-api", innerBindings = [(name = "fetcher", service = (name = "swarm-d1", props = (json = ${q(JSON.stringify({ database: "swarm" }))})))]))`;

/** The real `WorkspaceRoom` over workerd's own D1, as the self-host config wires it (RFC-0047). */
const swarmServices = () => `
    (name = "swarm", worker = (
      compatibilityDate = "2026-07-01",
      compatibilityFlags = ["nodejs_compat"],
      modules = [(name = "swarm.js", esModule = embed "swarm.js")],
      durableObjectNamespaces = [(className = "WorkspaceRoom", uniqueKey = "cloudhal-live-swarm-room", enableSql = true)],
      durableObjectStorage = (localDisk = "do-storage"),
      bindings = [
        (name = "ROOMS", durableObjectNamespace = "WorkspaceRoom"),
        (name = "BETTER_AUTH_SECRET", text = ${q(swarmSecret)}),
        ${D1},
      ],
    )),
    (name = "swarm-d1", worker = (
      compatibilityDate = "2026-11-01",
      modules = [(name = "d1", bundled = "/workerd/d1.js")],
      durableObjectNamespaces = [(className = "D1Database", uniqueKey = "cloudhal-live-swarm-d1", enableSql = true)],
      durableObjectStorage = (localDisk = "do-storage"),
      bindings = [(name = "DATABASE", durableObjectNamespace = "D1Database")],
    )),`;

function config(n: 1 | 2, dir: string, key: string): string {
  return `using Workerd = import "/workerd/workerd.capnp";

const config :Workerd.Config = (
  cluster = (
    bucket = ${q("s3://live/cluster")},
    bucketOptions = [${q(`aws_endpoint=${S3}`)}, ${q("aws_region=us-east-1")}],
    address = ${q(`127.0.0.1:1700${n}`)},
    advertise = ${q(`127.0.0.1:1700${n}`)},
    key = ${q(key)},
  ),
  services = [
    (name = "do-storage", disk = (path = ${q(path.join(dir, `do-${n}`))}, writable = true)),
    (name = "probe", worker = (
      compatibilityDate = "2026-07-01",
      modules = [(name = "probe.js", esModule = embed "probe.js")],
      durableObjectNamespaces = [(className = "SpikeRoom", uniqueKey = "cloudhal-live-spike-room", enableSql = true)],
      durableObjectStorage = (localDisk = "do-storage"),
      bindings = [(name = "ROOMS", durableObjectNamespace = "SpikeRoom")],
    )),${swarmServices()}
  ],
  sockets = [
    (name = "http", address = ${q(`127.0.0.1:1880${n}`)}, http = (), service = "probe"),
    (name = "swarm-http", address = ${q(`127.0.0.1:1890${n}`)}, http = (), service = "swarm"),
  ],
);
`;
}

class Instance {
  child: ChildProcess | undefined;
  readonly n: 1 | 2;
  readonly file: string;
  readonly url: string;
  readonly log: string[] = [];

  constructor(n: 1 | 2, file: string) {
    this.n = n;
    this.file = file;
    this.url = `http://127.0.0.1:1880${n}`;
  }

  async start(): Promise<void> {
    const child = spawn(workerd, ["serve", "--experimental", this.file], {
      env: { ...process.env, AWS_ACCESS_KEY_ID: creds.key, AWS_SECRET_ACCESS_KEY: creds.secret },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const keep = (b: Buffer) => this.log.push(...String(b).split("\n").filter(Boolean).slice(-50));
    child.stdout?.on("data", keep);
    child.stderr?.on("data", keep);
    this.child = child;
    for (let i = 0; i < 120; i++) {
      if (child.exitCode !== null)
        throw new Error(`instance ${this.n} exited: ${this.log.slice(-10).join("\n")}`);
      const ok = await fetch(`${this.url}/noop`).then(
        (r) => r.ok,
        () => false,
      );
      if (ok) return;
      await sleep(500);
    }
    throw new Error(`instance ${this.n} did not answer`);
  }

  stop(): Promise<number> {
    const child = this.child;
    if (!child || child.exitCode !== null) return Promise.resolve(0);
    const began = performance.now();
    return new Promise((resolve) => {
      child.once("exit", () => resolve(Math.round(performance.now() - began)));
      child.kill("SIGTERM");
    });
  }
}

const probe = await probeDir();
const key = hex(32);
const instances = ([1, 2] as const).map((n) => {
  const file = path.join(probe.dir, `config-${n}.capnp`);
  mkdirSync(path.join(probe.dir, `do-${n}`), { recursive: true });
  writeFileSync(file, config(n, probe.dir, key));
  return new Instance(n, file);
});
const [a, b] = instances as [Instance, Instance];
const report: Record<string, unknown> = {
  runtime: "workerd-cluster",
  workerd: execFileSync(workerd, ["--version"], { encoding: "utf8" }).trim(),
  store: STORE_IMAGE,
};
const step = async (name: string, run: () => Promise<unknown>) => {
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

/**
 * §6a.9's swarm on the real room across both instances, with one handoff: at 40 % of the run the
 * instance holding the room (the first, which seeded it) gets SIGTERM; everyone goes on through
 * the other, then it comes back.
 */
async function phaseB() {
  const target = new HttpTarget([1, 2].map((n) => `http://127.0.0.1:1890${n}`));
  return phaseBSwarm(target, {
    agents: quick ? 12 : 200,
    people: quick ? 3 : 10,
    seconds: quick ? 6 : 30,
    callEveryMs: quick ? 400 : 4_000,
    handoff: async () => {
      target.down(0);
      const exitMs = await a.stop();
      const began = performance.now();
      await a.start();
      target.back(0);
      return { exitMs, restartMs: Math.round(performance.now() - began) };
    },
  });
}

startStore();
try {
  await bucket();
  await a.start();
  await b.start();
  const t = { a: a.url, b: b.url };
  await step("commits", () => commits(t, "commit", quick ? 10 : 40));
  await step("write1MB", () => bigWrite(t, 1_048_576));
  await step("write2MB", () => bigWrite(t, 2_097_152));
  await step("wsHop", () => wsHop(t, quick ? 10 : 60));
  await step("handoff", () => handoff(t, a));
  for (const agents of quick ? [20] : [50, 200, 500])
    await step(`swarm${agents}`, () => swarm(t, { agents, seconds: quick ? 4 : 20 }));
  // A rebase window of 3 steps: people fall out of it and must reload (resync).
  await step("swarmResync", () => swarm(t, { agents: 20, seconds: 4, keep: 3 }));
  if (!quick)
    await step("swarm200Unconfirmed", () => swarm(t, { agents: 200, log: "unconfirmed" }));
  // §6a.9's crowd: people typing in the last four paragraphs, agents rewriting the others; nightly
  // it runs again after an idle-room canary (bistability.ts, #605).
  const times = crowdRepeats();
  const canary = () => wsHop(t, 20);
  await repeatCrowd({
    name: quick ? "crowd10" : "crowd40",
    times,
    report,
    step,
    canary,
    run: () =>
      swarm(t, {
        agents: quick ? 10 : 100,
        people: quick ? 10 : 40,
        hot: 4,
        seconds: quick ? 4 : 20,
      }),
  });
  // Three runs in one job: people's p95 is judged on their median (phase-b/verdict.ts, #605).
  const swarmRuns = await withRepeats(quick ? "phaseB12" : "phaseB200", 3, step, {
    run: () => phaseB(),
    report,
  });
  console.log(`✓ people's p95 over the swarm's runs`, JSON.stringify(swarmRuns));
  const swarmTarget = () => new HttpTarget([1, 2].map((n) => `http://127.0.0.1:1890${n}`));
  for (const [name, run] of phaseDSteps(quick)) {
    const once = () => run(swarmTarget());
    if (name.startsWith("bodyCrowd"))
      await repeatCrowd({ name, times, report, step, canary, run: once });
    else await step(name, once);
  }
  // The crowds' latency is reported, the swarm's median and body presence's p95 judged (#605).
  const verdict = { swarmLatency: "median" } as const;
  for (const n of [
    ...notes(report),
    ...latencyNotes(report, verdict),
    ...phaseDNotes(report),
    ...bistabilityNotes(report),
  ])
    console.log(`! ${n}`);
  const failed = [
    ...problems(report),
    ...phaseBProblems(report, verdict),
    ...phaseDProblems(report),
  ];
  for (const p of failed) console.log(`✗ ${p}`);
  if (failed.length) process.exitCode = 1;
} finally {
  report.logs = { a: a.log.slice(-20), b: b.log.slice(-20) };
  if (out) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
  await Promise.all(instances.map((i) => i.stop()));
  try {
    docker(["rm", "-f", store]);
  } catch {
    // already gone
  }
  probe.dispose();
}
