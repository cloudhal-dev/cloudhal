/**
 * The upgrade test (#414, ADR-0047 addendum): an installation of the previous release keeps its
 * data on the candidate image. CI only: .github/workflows/docker.yml runs it after the other
 * smokes on the amd64 candidate, and it refuses to start outside GitHub Actions. It stays in the
 * gate for every later workerd bump, because the other gates all start from an empty bucket.
 *
 * 1. The previous release (`--previous`, default ghcr.io/cloudhal-dev/cloudhal:latest) on
 *    compose.yml's SeaweedFS: the entrypoint creates the site, the first owner signs up with the
 *    setup token and publishes. Then it stops (SIGTERM, a clean handoff), as in a full-stop upgrade.
 * 2. `migrate-bucket --dry-run` with the candidate says how many records the previous workerd
 *    wrote as `own.json`. When there are any (a previous release on workerd before 1.20261202.1),
 *    the candidate must refuse to start on the bucket and name `migrate-bucket`; with none (the
 *    previous release already writes `leader.json`) it must not refuse.
 * 3. `migrate-bucket` with the candidate moves them all; a second dry run finds nothing.
 * 4. The candidate starts on the same bucket and volume. The owner signs in with the same
 *    password, the published home page is served and the snapshot published in step 1 is listed:
 *    the database came through, not a fresh one the entrypoint created.
 *
 *   node scripts/upgrade-smoke.ts --image <candidate> [--previous <ref>] [--port <n>]
 */
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

if (process.env.GITHUB_ACTIONS !== "true") {
  console.error("upgrade-smoke runs in CI only (.github/workflows/docker.yml), never locally");
  process.exit(2);
}

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
};
const image = arg("image") ?? "cloudhal:ci";
const previous = arg("previous") ?? "ghcr.io/cloudhal-dev/cloudhal:latest";
const port = Number(arg("port") ?? 48787);
const id = `cloudhal-upgrade-${process.pid}`;
const net = id;
const store = `${id}-store`;
const instance = `${id}-instance`;
/** The candidate's first start, which must refuse the unmigrated bucket and exit. */
const refusedName = `${id}-refused`;
const volume = `${id}-data`;
// 127.0.0.1, never localhost (#306): on GitHub's runners localhost resolves to ::1 first.
const studio = `http://127.0.0.1:${port}`;
const site = `http://127.0.0.1:${port + 1}`;
const HOME_H1 = /<h1[^>]*>Upgrade Site<\/h1>/;
const OWNER = { name: "Upgrade Owner", email: "owner@example.com", password: "upgrade-password" };
const STORE_IMAGE = /image: (chrislusf\/seaweedfs:\S+)/.exec(
  readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../deploy/docker/compose.yml"),
    "utf8",
  ),
)?.[1];
if (!STORE_IMAGE) throw new Error("compose.yml names no SeaweedFS image");

const run = promisify(execFile);
/** A docker command, bounded (#306). */
async function docker(args: string[], timeout = 120_000): Promise<string> {
  const { stdout } = await run("docker", args, { encoding: "utf8", timeout, maxBuffer: 64 << 20 });
  return stdout.trim();
}
/** A container run to its end: its exit code and everything it printed, never a throw. */
async function dockerRun(
  args: string[],
  timeout = 180_000,
): Promise<{ code: number; out: string }> {
  try {
    const { stdout, stderr } = await run("docker", args, { encoding: "utf8", timeout });
    return { code: 0, out: `${stdout}${stderr}` };
  } catch (e) {
    const err = e as { code?: number | string; stdout?: string; stderr?: string };
    const code = typeof err.code === "number" ? err.code : -1;
    return { code, out: `${err.stdout ?? ""}${err.stderr ?? ""}` };
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const step = (text: string) => console.log(`✓ [${((Date.now() - t0) / 1000).toFixed(1)}s] ${text}`);
function expect(ok: boolean, what: string, detail?: unknown): void {
  if (!ok) throw new Error(`${what}${detail === undefined ? "" : `: ${JSON.stringify(detail)}`}`);
}

/** Secrets go to `docker run` in 0600 files, so a failed command never prints them. */
const envDir = mkdtempSync(path.join(os.tmpdir(), "cloudhal-upgrade-"));
function envFile(name: string, env: Record<string, string>): string {
  const file = path.join(envDir, `${name}.env`);
  const text = Object.entries(env)
    .map(([k, v]) => `${k}=${v}\n`)
    .join("");
  writeFileSync(file, text, { mode: 0o600 });
  return file;
}

async function secrets(): Promise<Record<string, string>> {
  const text = await docker(["run", "--rm", image, "secrets"]);
  return Object.fromEntries(
    text
      .split("\n")
      .filter((l) => l.includes("=") && !l.startsWith("#"))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
  );
}

async function startStore(env: Record<string, string>): Promise<void> {
  await docker(["network", "create", net]);
  const config = JSON.stringify({
    identities: [
      {
        name: "cloudhal",
        credentials: [{ accessKey: env.AWS_ACCESS_KEY_ID, secretKey: env.AWS_SECRET_ACCESS_KEY }],
        actions: ["Admin", "Read", "Write", "List", "Tagging"],
      },
    ],
  });
  await docker([
    ...["run", "-d", "--name", store, "--network", net, "--network-alias", "seaweedfs"],
    ...["--env-file", envFile("store", { S3_CONFIG: config }), "--entrypoint", "/bin/sh"],
    STORE_IMAGE as string,
    "-c",
    'printf "%s" "$S3_CONFIG" > /tmp/s3.json && exec weed server -dir=/data -s3 -s3.config=/tmp/s3.json -master.volumeSizeLimitMB=256',
  ]);
}

const env = await secrets();
const siteId = env.CLOUDHAL_SITE_ID as string;
const admin = { authorization: `Bearer ${env.CLOUDHAL_DEPLOY_TOKEN}` };
/** The installation's .env, as compose.yml passes it to every container of the stack. */
const instanceEnv = () =>
  envFile("instance", {
    ...env,
    CLOUDHAL_S3_ENDPOINT: "http://seaweedfs:8333",
    CLOUDHAL_S3_BUCKET: "cloudhal",
    CLOUDHAL_CLUSTER_ADVERTISE: `${instance}:7000`,
    CLOUDHAL_SITE_NAME: "Upgrade Site",
    CLOUDHAL_BASE_URL: studio,
  });
/** How compose.yml runs an instance, on the installation's one volume. */
const instanceArgs = (ref: string, detached: boolean) => [
  ...["run", ...(detached ? ["-d", "--name", instance] : ["--name", refusedName])],
  ...["--network", net],
  ...["--read-only", "--tmpfs", "/tmp", "--cap-drop", "ALL"],
  ...["--security-opt", "no-new-privileges:true", "--stop-timeout", "15"],
  ...["-v", `${volume}:/data`, "--env-file", instanceEnv()],
  ...["-p", `127.0.0.1:${port}:8787`, "-p", `127.0.0.1:${port + 1}:8788`],
  ref,
];

async function waitHealthy(seconds = 180): Promise<void> {
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    const [status, running] = (
      await docker(["inspect", "--format", "{{.State.Health.Status}} {{.State.Running}}", instance])
    ).split(" ");
    if (status === "healthy") return;
    if (running !== "true") throw new Error(`${instance} stopped while starting`);
    await sleep(2000);
  }
  throw new Error(`${instance} did not become healthy within ${seconds} s`);
}

interface Res {
  status: number;
  text: string;
  body: unknown;
  headers: Headers;
}
/** A request, bounded at 10 s; a network error answers status 0 with the error as text. */
async function req(url: string, init: RequestInit = {}): Promise<Res> {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
    const text = await res.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      // not JSON
    }
    return { status: res.status, text, body, headers: res.headers };
  } catch (e) {
    const err = e as { name?: string; cause?: { code?: string } };
    const text = err.cause?.code ?? err.name ?? String(e);
    return { status: 0, text, body: text, headers: new Headers() };
  }
}
const post = (p: string, body: unknown, headers: Record<string, string> = {}) =>
  req(`${studio}${p}`, {
    method: "POST",
    headers: { origin: studio, "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
const sessionOf = (r: Res) =>
  r.headers
    .getSetCookie()
    .map((c) => c.split(";")[0] as string)
    .find((c) => c.includes("better-auth.session_token=")) ?? "";

async function until<T>(
  what: string,
  seconds: number,
  check: () => Promise<T | undefined>,
): Promise<T> {
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    const v = await check().catch(() => undefined);
    if (v !== undefined) return v;
    await sleep(1000);
  }
  throw new Error(`${what} within ${seconds} s`);
}

const servesHome = async () => {
  const r = await req(`${site}/`);
  return r.status === 200 && HOME_H1.test(r.text) ? true : undefined;
};

/** Step 1 on the previous release: the site, the owner and a publish; the snapshot's id. */
async function previousInstallation(): Promise<string> {
  await docker(instanceArgs(previous, true));
  await waitHealthy();
  await until("the previous release did not create the site", 120, async () => {
    const r = await req(`${studio}/api/admin/sites`, { headers: admin });
    const sites = (r.body as { sites?: { id: string }[] }).sites ?? [];
    return sites.some((s) => s.id === siteId) ? true : undefined;
  });
  const signUp = await post("/api/auth/sign-up/email", OWNER, {
    "x-cloudhal-setup-token": env.CLOUDHAL_SETUP_TOKEN as string,
  });
  expect(signUp.status === 200, "sign-up of the first owner on the previous release", signUp.body);
  const cookie = sessionOf(signUp);
  expect(cookie !== "", "sign-up set a session cookie");
  const published = await post(
    `/api/sites/${siteId}/snapshots`,
    { publish: true, label: "before the upgrade" },
    { cookie },
  );
  expect(published.status === 201, "publish on the previous release", published.body);
  const snapshotId = (published.body as { snapshot?: { id?: string } }).snapshot?.id ?? "";
  expect(snapshotId !== "", "the publish named its snapshot", published.body);
  await until("the previous release did not serve the published site", 60, servesHome);
  return snapshotId;
}

/** `migrate-bucket` with the candidate, every instance stopped. */
async function migrate(dryRun: boolean): Promise<{ code: number; out: string; moved: number }> {
  const r = await dockerRun([
    ...["run", "--rm", "--network", net, "--env-file", instanceEnv()],
    image,
    "migrate-bucket",
    ...(dryRun ? ["--dry-run"] : []),
  ]);
  const verb = dryRun ? "would move " : "moved ";
  const at = r.out.indexOf(`migrate-bucket: ${verb}`);
  const moved = at === -1 ? Number.NaN : Number.parseInt(r.out.slice(at + 16 + verb.length), 10);
  return { ...r, moved };
}

/** An image's release, from its `org.opencontainers.image.version` label (`edge` or x.y.z). */
const versionOf = (ref: string) =>
  docker([
    "image",
    "inspect",
    "--format",
    '{{ index .Config.Labels "org.opencontainers.image.version" }}',
    ref,
  ]);
/** [major, minor, patch] of an x.y.z release; undefined for edge or an unlabelled image. */
function semver(v: string): number[] | undefined {
  const parts = v.split(".");
  if (parts.length !== 3) return undefined;
  const n = parts.map((p) => (/^[0-9]{1,6}$/.test(p) ? Number(p) : Number.NaN));
  return n.every(Number.isInteger) ? n : undefined;
}
/** A backfill or re-publish of a release no newer than `previous` has nothing to upgrade from. */
function olderOrSame(candidate: string, prev: string): boolean {
  const [c, p] = [semver(candidate), semver(prev)];
  if (!c || !p) return false;
  for (let i = 0; i < 3; i++) if (c[i] !== p[i]) return (c[i] as number) < (p[i] as number);
  return true;
}

async function main(): Promise<void> {
  await docker(["pull", previous], 600_000);
  const [from, to] = [await versionOf(previous), await versionOf(image)];
  if (olderOrSame(to, from)) {
    console.log(`upgrade-smoke: ${image} (${to}) is not newer than ${previous} (${from}); skipped`);
    return;
  }
  await startStore(env);
  await docker(["volume", "create", volume]);
  const snapshotId = await previousInstallation();
  step(`${previous} (${from}): the first owner signed up and published (snapshot ${snapshotId})`);
  await docker(["stop", instance], 60_000);
  await docker(["rm", instance], 30_000);
  step("the previous release stopped (full stop)");

  // A clean stop expires the instance's lease at once; a lease left behind runs out in about
  // 30 s (workerd's 20 s and migrate-bucket's clock margin), and migrate-bucket waits for none.
  let dry = await migrate(true);
  for (let i = 0; i < 12 && dry.code !== 0 && dry.out.includes("may still be running"); i++) {
    await sleep(5000);
    dry = await migrate(true);
  }
  expect(dry.code === 0 && Number.isInteger(dry.moved), "migrate-bucket --dry-run", dry.out);
  step(`migrate-bucket --dry-run: ${dry.moved} own.json records to move`);

  if (dry.moved > 0) {
    // The guard runs before workerd starts, so the container exits on its own.
    const refused = await dockerRun(instanceArgs(image, false), 120_000);
    expect(
      refused.code !== 0 &&
        refused.out.includes("written by workerd before 1.20261202.1") &&
        refused.out.includes("migrate-bucket"),
      "the candidate refuses the unmigrated bucket and names migrate-bucket",
      { code: refused.code, out: refused.out.slice(-1200) },
    );
    step("the candidate refuses to start on the unmigrated bucket and names migrate-bucket");
  }

  const done = await migrate(false);
  expect(done.code === 0 && done.moved === dry.moved, "migrate-bucket", done.out);
  const again = await migrate(true);
  expect(again.code === 0 && again.moved === 0, "a second migrate-bucket finds nothing", again.out);
  step(`migrate-bucket moved ${done.moved} records; a second run finds nothing`);

  await docker(instanceArgs(image, true));
  await waitHealthy();
  const signIn = await until("the owner could not sign in on the candidate", 60, async () => {
    const r = await post("/api/auth/sign-in/email", {
      email: OWNER.email,
      password: OWNER.password,
    });
    return r.status === 200 ? r : undefined;
  });
  const cookie = sessionOf(signIn);
  expect(cookie !== "", "sign-in set a session cookie");
  await until("the candidate did not serve the published site", 60, servesHome);
  const snapshots = await req(`${studio}/api/sites/${siteId}/snapshots`, {
    headers: { origin: studio, cookie },
  });
  expect(
    snapshots.status === 200 && snapshots.text.includes(snapshotId),
    "the snapshot published before the upgrade is listed",
    { status: snapshots.status, text: snapshots.text.slice(0, 400) },
  );
  step("the candidate serves the published site; the owner signs in; the snapshot is there");
  console.log("\nUpgrade test passed.");
}

try {
  await main();
} catch (e) {
  console.error(`\n✗ ${e instanceof Error ? e.message : String(e)}`);
  for (const name of [instance, refusedName, store]) {
    const logs = await dockerRun(["logs", "--tail", "200", "--timestamps", name], 30_000);
    console.error(`--- ${name} logs\n${logs.out}`);
  }
  process.exitCode = 1;
} finally {
  for (const name of [instance, refusedName, store])
    await docker(["rm", "-f", "-v", name], 60_000).catch(() => undefined);
  await docker(["volume", "rm", volume], 30_000).catch(() => undefined);
  await docker(["network", "rm", net], 30_000).catch(() => undefined);
  rmSync(envDir, { recursive: true, force: true });
}
