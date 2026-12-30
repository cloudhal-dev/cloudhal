/**
 * #1000: a deploy from a copy of the project without `secrets.json` never replaces the secrets the
 * live Workers have. A Wrangler stand-in answers `secret list`; the deploy stops before it builds
 * or creates anything, so nothing here runs a build.
 */
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { WranglerRunner } from "../src/cloudflare/wrangler.ts";
import type { DeployContext } from "../src/commands/deploy/context.ts";
import { deploySecrets } from "../src/commands/deploy/finish.ts";
import { secretsGuard } from "../src/commands/deploy/secrets-guard.ts";
import { SECRET_KEYS, SITE_SECRET_KEYS } from "../src/commands/deploy/state.ts";
import { deploy, init, loadOrCreateSecrets } from "../src/index.ts";

const LIVE = { "my-blog-site": SITE_SECRET_KEYS, "my-blog-admin": SECRET_KEYS };
const roots: string[] = [];
const tempDir = async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "cloudhal-secrets-"));
  roots.push(dir);
  return dir;
};
afterAll(() => Promise.all(roots.map((dir) => rm(dir, { recursive: true, force: true }))));

let calls: string[];
beforeEach(() => {
  calls = [];
});

/** `secret list` of these Workers; one that is not named does not exist. */
function wranglerWith(workers: Readonly<Record<string, readonly string[]>>): WranglerRunner {
  return async (args) => {
    calls.push(args.join(" "));
    const held = args[0] === "secret" ? workers[args[3] as string] : [];
    return held
      ? { code: 0, stdout: JSON.stringify(held.map((name) => ({ name }))), stderr: "", records: [] }
      : { code: 1, stdout: "", stderr: "This Worker does not exist [10007]", records: [] };
  };
}

async function context(
  workers: Readonly<Record<string, readonly string[]>>,
  options: { dir?: string; keepSecrets?: boolean; dryRun?: boolean } = {},
): Promise<DeployContext> {
  const { dir = await tempDir(), ...flags } = options;
  return {
    options: { projectDir: dir, ...flags },
    log: () => {},
    dir,
    run: wranglerWith(workers),
    names: { site: "my-blog-site", admin: "my-blog-admin", database: "db", bucket: "blobs" },
    workersBuilds: false,
  } as unknown as DeployContext;
}

const secretsOf = async (dir: string) =>
  JSON.parse(await readFile(path.join(dir, "secrets.json"), "utf8")) as Record<string, string>;
const LISTS = [
  "secret list --name my-blog-site --format json",
  "secret list --name my-blog-admin --format json",
];

describe("cloudhal deploy and the live Workers' secrets", () => {
  it("stops a second copy of a deployed project before anything is created", async () => {
    const projectDir = path.join(await tempDir(), "site");
    await init({ dir: projectDir, name: "My Blog" });
    const run = deploy({ projectDir, wrangler: wranglerWith(LIVE) });
    await expect(run).rejects.toThrow(/would replace 9 secret\(s\) .*my-blog-admin.*Nothing was/s);
    await expect(run).rejects.toThrow(/--keep-secrets/);
    expect(calls).toEqual(LISTS);
    expect(existsSync(path.join(projectDir, ".cloudhal/deploy/secrets.json"))).toBe(false);
  });

  it("lets a first deploy make its secrets, and asks nothing once the file is complete", async () => {
    const ctx = await context({});
    expect(await secretsGuard(ctx)).toEqual([]);
    expect(calls).toEqual(LISTS);
    const { site, admin } = await deploySecrets(ctx, []);
    expect(Object.keys(admin).sort()).toEqual([...SECRET_KEYS].sort());
    expect(Object.keys(site).sort()).toEqual([...SITE_SECRET_KEYS].sort());

    calls = [];
    const again = await context(LIVE, { dir: ctx.dir });
    expect(await secretsGuard(again)).toEqual([]);
    expect(calls).toEqual([]);
    expect((await deploySecrets(again, [])).admin).toEqual(admin);
  });

  it("adds a secret a newer version brings, unless a Worker has it already", async () => {
    const dir = await tempDir();
    const { CLOUDHAL_FORMS_KEY: _, ...older } = await loadOrCreateSecrets(dir);
    await writeFile(path.join(dir, "secrets.json"), JSON.stringify(older));
    const without = (keys: readonly string[]) => keys.filter((k) => k !== "CLOUDHAL_FORMS_KEY");
    const live = {
      "my-blog-site": without(SITE_SECRET_KEYS),
      "my-blog-admin": without(SECRET_KEYS),
    };
    expect(await secretsGuard(await context(live, { dir }))).toEqual([]);
    await expect(secretsGuard(await context(LIVE, { dir }))).rejects.toThrow(
      /would replace 1 secret\(s\) .*: CLOUDHAL_FORMS_KEY\./,
    );
  });

  it("does not take a dry run's secrets for the deployment's", async () => {
    const trial = await context(LIVE, { dryRun: true });
    expect(await secretsGuard(trial)).toEqual([]);
    await deploySecrets(trial, []);
    expect(calls).toEqual([]);
    const { dir } = trial;
    const made = await secretsOf(dir);
    await expect(secretsGuard(await context(LIVE, { dir }))).rejects.toThrow(/9 secret\(s\)/);

    // the right file copied over it is the deployment's, marker or not
    const real = Object.fromEntries(SECRET_KEYS.map((k) => [k, `real-${k}`.padEnd(40, "x")]));
    await writeFile(path.join(dir, "secrets.json"), JSON.stringify(real));
    expect(await secretsGuard(await context(LIVE, { dir }))).toEqual([]);

    // a first deploy uses the values of the dry run before it
    await writeFile(path.join(dir, "secrets.json"), JSON.stringify(made));
    const first = await context({}, { dir });
    expect((await deploySecrets(first, await secretsGuard(first))).admin).toEqual(made);
    expect(existsSync(path.join(dir, "trial-secrets.json"))).toBe(false);
  });

  it("--keep-secrets sends only a new deployment token, and leaves no made-up value behind", async () => {
    const dir = await tempDir();
    await deploySecrets(await context(LIVE, { dir, dryRun: true }), []);
    const ctx = await context(LIVE, { dir, keepSecrets: true });
    const { site, admin, known } = await deploySecrets(ctx, await secretsGuard(ctx));
    expect(site).toEqual({});
    expect(Object.keys(admin)).toEqual(["CLOUDHAL_DEPLOY_TOKEN"]);
    expect(known).toEqual(admin);
    expect(await secretsOf(dir)).toEqual(admin);
    // the next deploy from here still does not know the others
    await expect(secretsGuard(await context(LIVE, { dir }))).rejects.toThrow(/8 secret\(s\)/);
  });

  it("--keep-secrets refuses a shared secret only one Worker has", async () => {
    const ctx = await context({ "my-blog-admin": SECRET_KEYS }, { keepSecrets: true });
    await expect(secretsGuard(ctx)).rejects.toThrow(/cannot keep .*CLOUDHAL_COMMENTS_KEY/);
  });

  it("stops when the Workers' secrets cannot be listed", async () => {
    const ctx = await context({});
    const run: WranglerRunner = async () => ({
      code: 1,
      stdout: "",
      stderr: "Authentication error [code: 10000]",
      records: [],
    });
    await expect(secretsGuard({ ...ctx, run })).rejects.toThrow(/could not list the secrets/);
  });

  it("treats a damaged file as a missing one", async () => {
    const dir = await tempDir();
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "secrets.json"), "{ broken");
    await expect(secretsGuard(await context(LIVE, { dir }))).rejects.toThrow(/9 secret\(s\)/);
  });
});
