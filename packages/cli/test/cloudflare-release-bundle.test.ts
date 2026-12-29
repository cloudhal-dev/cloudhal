/**
 * RFC-0062 phase 3: a release bundle of the starter as the installed `@astrojs/cloudflare` builds
 * it, made the way `bundle-build.yml` makes one (`deploy --dry-run`, then
 * `scripts/release-bundle.ts build`). It passes the consumer's verifier and the self-host bundle
 * check, and its extracted site Worker serves the site.
 *
 * The CI job "Cloudflare tests (adapter 15)" runs this file with 14 and then with 15.
 * `CLOUDHAL_BUNDLE_RECORD` names a directory: the run on 14 leaves its project, bundle and
 * responses there, and the run on 15 builds the same project and compares the two.
 */
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { cp, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { copySite, SiteGraphStore } from "@cloudhal/core-ts";
import { openLocalStore } from "@cloudhal/core-ts/local";
import type { ReleaseManifest } from "@cloudhal/release-verify";
import { migrate, migrations } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { R2BlobStore } from "@cloudhal/storage/r2";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestHarness } from "wrangler";
import { main as releaseBundle } from "../../../scripts/release-bundle.ts";
import {
  COMPATIBILITY_DATE,
  siteWorkerConfig,
  writeWranglerConfig,
} from "../src/cloudflare/config.ts";
import { releaseConfig } from "../src/commands/deploy/release/configs.ts";
import { deploy } from "../src/commands/deploy.ts";
import { init, readProjectConfig, snapshot } from "../src/index.ts";
import { checkBundle, fetchBundle } from "../src/selfhost/bundle.ts";
import { cleanup, offlineDir, tmp, trustWorld, VERSION } from "./fixtures/release-deploy.ts";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const STARTER_NODE_MODULES = path.join(ROOT, "starters/blog/node_modules");
const adapterPackage = path.join(STARTER_NODE_MODULES, "@astrojs/cloudflare/package.json");
const ADAPTER = Number(JSON.parse(await readFile(adapterPackage, "utf8")).version.split(".")[0]);
const RECORD = process.env.CLOUDHAL_BUNDLE_RECORD;
const KEY_ID = "cloudhal-release-test";
const PURGE_TOKEN = "release-bundle-test-purge-token";

const ROUTES = [
  "/",
  "/posts/hello-world",
  "/rss.xml",
  "/sitemap.xml",
  "/robots.txt",
  "/llms.txt",
  "/search?q=hello",
  "/search.json?q=hello",
  "/no-such-page",
  "/favicon.svg",
  "/__cloudhal/features",
] as const;

interface Answer {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly body: string;
}

/** Every file under `dir` by path. */
async function filesOf(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const e of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const file = path.join(e.parentPath, e.name);
    out[path.relative(dir, file).split(path.sep).join("/")] = await readFile(file, "latin1");
  }
  return out;
}

/** Astro writes a new random key into the main module at every build. */
const ASTRO_KEY = /"key":"[A-Za-z0-9+/]{43}="/;
/** `text` without each of `patterns`; one that matches nothing would hide that Astro changed. */
function strip(text: string, ...patterns: RegExp[]): string {
  for (const p of patterns) expect(text).toMatch(p);
  return patterns.reduce((t, p) => t.replaceAll(new RegExp(p, "g"), ""), text);
}

/** A little of two different texts around the first place they differ. */
function firstDifference(one: string, two: string): string {
  let at = 0;
  while (at < one.length && one[at] === two[at]) at++;
  const near = (text: string) => JSON.stringify(text.slice(Math.max(0, at - 80), at + 120));
  return `${near(one)} is now ${near(two)}`;
}

/** The hash in a chunk's name follows its content. */
const unhashed = (text: string) => text.replace(/_[\w-]{8}(?=\.mjs)/g, "");

/**
 * The site's modules without what the adapter's version changes: its own directory in the package
 * store, the chunk names that follow from it, and the project's and the build's directories, which
 * Astro's manifest in `entry.mjs` names. Chunks whose names differ only in the hash are told apart
 * by their text.
 */
async function comparable(bundle: string): Promise<string[]> {
  const modules = Object.entries(await filesOf(path.join(bundle, "site/modules")));
  return modules
    .map(([name, text]) => {
      const own =
        name === "entry.mjs"
          ? strip(
              text,
              ASTRO_KEY,
              /"(?:(?:root|cache|out|src|public|buildClient|buildServer)Dir|absoluteServerDir)":"[^"]*"/,
            )
          : text;
      return unhashed(`${name}\n${own}`).replace(/@astrojs\+cloudflare@[^/"]+/g, "ADAPTER");
    })
    .sort();
}

/** Builds `project` and its bundle; the bundle's three files, signed with a throwaway key. */
async function makeBundle(project: string) {
  const studioDir = tmp("release-bundle-studio-");
  await writeFile(path.join(studioDir, "index.html"), "<!doctype html><title>Studio</title>");
  await deploy({ projectDir: project, studioDir, dryRun: true, log: () => {} });
  const out = tmp("release-bundle-out-");
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  const flags = {
    version: VERSION,
    project,
    studio: studioDir,
    "migrations-dir": path.join(ROOT, "packages/storage/migrations"),
    commit,
    "key-id": KEY_ID,
    out,
  };
  expect(
    await releaseBundle(["build", ...Object.entries(flags).flatMap(([k, v]) => [`--${k}`, v])]),
  ).toBe(0);
  const read = async (name: string) => new Uint8Array(await readFile(path.join(out, name)));
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const statement = await read("release-statement.json");
  const raw = (publicKey.export({ format: "jwk" }) as { x: string }).x;
  return {
    tarball: await read(`cloudhal-release-${VERSION}.tar.gz`),
    input: {
      statement,
      signature: new Uint8Array(sign(null, statement, privateKey)),
      manifest: await read("manifest.json"),
    },
    keys: {
      [KEY_ID]: {
        publicKey: Buffer.from(raw, "base64url").toString("base64"),
        status: "active" as const,
      },
    },
  };
}

/** The bundle as the self-host image gets it: `verifyRelease` over every byte, then extracted. */
async function verifiedBundle(project: string): Promise<string> {
  const b = await makeBundle(project);
  const world = await trustWorld();
  const out = path.join(tmp("release-bundle-extracted-"), "bundle");
  await fetchBundle({
    version: VERSION,
    out,
    from: offlineDir(b as unknown as Parameters<typeof offlineDir>[0], world),
    pinnedKeys: b.keys,
    trustRoots: world.roots,
  });
  return out;
}

/** The extracted site Worker's answers, deployed as `deploy --release` deploys it. */
async function serve(project: string, bundle: string): Promise<Record<string, Answer>> {
  const cfg = await readProjectConfig(project);
  const configDir = tmp("release-bundle-config-");
  const configPath = path.join(configDir, "wrangler.jsonc");
  const manifest = await checkBundle(bundle);
  const { mainModule, modules } = manifest.workers.site;
  const config = releaseConfig(
    siteWorkerConfig({
      name: "release",
      siteId: cfg.siteId,
      databaseId: "00000000-0000-0000-0000-000000000917",
    }),
    {
      role: "site",
      worker: {
        modulesDir: path.join(bundle, "site/modules"),
        assetsDir: path.join(bundle, "site/assets"),
        mainModule,
        modulesByType: { esm: modules.map((m) => m.path) },
      },
      manifest,
      configDir,
    },
  );
  await writeWranglerConfig(configPath, config, "test");
  const harness = createTestHarness({
    root: configDir,
    workers: [{ configPath, secrets: { CLOUDHAL_PURGE_TOKEN: PURGE_TOKEN } }],
  });
  try {
    await harness.listen();
    const env = (await harness.getWorker().getEnv()) as { DB: D1Database; BLOBS: R2Bucket };
    const target = { sql: new D1Driver(env.DB), blobs: new R2BlobStore(env.BLOBS) };
    await migrate(target.sql, migrations);
    const local = await openLocalStore(path.join(project, cfg.dataDir));
    await copySite(local, target, cfg.siteId);
    await local.close();
    // publishing the copied snapshot again writes the search index, which `copySite` leaves out
    const store = new SiteGraphStore(target);
    const site = await store.getSite(cfg.siteId);
    if (!site?.publishedSnapshotId) throw new Error("the copied site has no published snapshot");
    await store.publish(site, site.publishedSnapshotId);
    const answers: Record<string, Answer> = {};
    const files = manifest.workers.site.assets.files.map((f) => f.path);
    for (const route of [...ROUTES, ...files.filter((p) => p.endsWith(".css"))]) {
      const headers = route.startsWith("/__cloudhal/")
        ? { authorization: `Bearer ${PURGE_TOKEN}` }
        : { "cf-connecting-ip": "203.0.113.9" };
      const res = await harness.fetch(`https://release.example${route}`, { headers });
      const body = await res.text();
      // Miniflare makes a static file's ETag from its local path and time; the manifest has the hash
      if (files.includes(route)) res.headers.delete("etag");
      answers[route] = { status: res.status, headers: Object.fromEntries(res.headers), body };
    }
    return answers;
  } finally {
    await harness.close();
  }
}

describe(`a release bundle built with adapter ${ADAPTER} (RFC-0062 phase 3)`, () => {
  let project: string;
  let bundle: string;
  let manifest: ReleaseManifest;
  let answers: Record<string, Answer>;

  beforeAll(async () => {
    project = path.join(tmp("release-bundle-project-"), "site");
    if (RECORD && ADAPTER >= 15)
      await cp(path.join(RECORD, "project"), project, { recursive: true });
    else {
      await init({ dir: project, name: "Release Site" });
      await snapshot({ projectDir: project, label: "first", publish: true });
      if (RECORD) await cp(project, path.join(RECORD, "project"), { recursive: true });
    }
    await symlink(STARTER_NODE_MODULES, path.join(project, "node_modules"), "dir");
    bundle = await verifiedBundle(project);
    manifest = await checkBundle(bundle);
    answers = await serve(project, bundle);
    if (RECORD && ADAPTER < 15) {
      await cp(bundle, path.join(RECORD, "bundle"), { recursive: true });
      await writeFile(path.join(RECORD, "answers.json"), JSON.stringify(answers));
    }
  }, 300_000);

  afterAll(cleanup);

  it("runs with the adapter the job installed, and a record to compare with", () => {
    // the adapter 15 job sets it, so that job cannot pass on 14 or without the comparison
    const wanted = process.env.CLOUDHAL_TEST_ADAPTER;
    if (wanted) expect([String(ADAPTER), Boolean(RECORD)]).toEqual([wanted, true]);
  });

  it("lists every built module and file, and nothing a visitor or attacker should not get", async () => {
    const { site } = manifest.workers;
    expect(site.mainModule).toBe("entry.mjs");
    expect(site.modules.length).toBeGreaterThan(10);
    expect(new Set(site.modules.map((m) => m.type))).toEqual(new Set(["esm"]));
    expect(site.assets.headers).toContain("/_astro/*");
    const files = site.assets.files.map((f) => f.path);
    expect(files).toContain("/favicon.svg");
    const all = [...files, ...site.modules.map((m) => m.path)];
    expect(
      all.filter((p) => /\.map$|_headers$|wrangler|worker\.config|\.dev\.vars/.test(p)),
    ).toEqual([]);
    expect(manifest.runtime).toEqual({
      compatibilityDate: COMPATIBILITY_DATE,
      compatibilityFlags: ["nodejs_compat"],
    });
  });

  it("serves the site", () => {
    const status = Object.fromEntries(Object.entries(answers).map(([k, a]) => [k, a.status]));
    expect(status).toEqual(
      Object.fromEntries(Object.keys(answers).map((k) => [k, k === "/no-such-page" ? 404 : 200])),
    );
    expect(answers["/"]?.body).toMatch(/<h1[^>]*>Release Site<\/h1>/);
    expect(answers["/search.json?q=hello"]?.body).toContain("/posts/hello-world");
    const styles = [...(answers["/"]?.body ?? "").matchAll(/href="(\/_astro\/[^"]+\.css)"/g)];
    expect(styles.length).toBeGreaterThan(0);
    for (const [, href] of styles) expect(answers[href as string]?.status, href).toBe(200);
  });

  it.runIf(RECORD)("is the same bundle when built again, but for Astro's random key", async () => {
    const again = await verifiedBundle(project);
    const [a, b] = [await filesOf(bundle), await filesOf(again)];
    // it lists the main module's SHA-256
    delete a["manifest.json"];
    delete b["manifest.json"];
    const main = "site/modules/entry.mjs";
    for (const files of [a, b]) files[main] = strip(files[main] as string, ASTRO_KEY);
    expect(Object.keys(b)).toEqual(Object.keys(a));
    expect(Object.keys(a).filter((f) => a[f] !== b[f])).toEqual([]);
  });

  describe.runIf(RECORD && ADAPTER >= 15)("compared with the one adapter 14 built", () => {
    const recorded = path.join(RECORD ?? "", "bundle");

    it("has the same manifest, but for the modules' sizes and hashes", async () => {
      const shape = (m: ReleaseManifest) => {
        const modules = m.workers.site.modules.map((x) => `${x.type} ${unhashed(x.path)}`);
        return {
          ...m,
          workers: { ...m.workers, site: { ...m.workers.site, modules: modules.sort() } },
        };
      };
      // the public files too: paths, sizes, SHA-256, `_headers`
      expect(shape(manifest)).toEqual(shape(await checkBundle(recorded)));
    });

    it("has the same code", async () => {
      const [a, b] = [await comparable(recorded), await comparable(bundle)];
      const name = (text: string) => text.slice(0, text.indexOf("\n"));
      expect(b.map(name)).toEqual(a.map(name));
      // a diff of the texts would be megabytes: each name, with the first place they part
      // (an Astro package with two versions in the lockfile parts them too: 14 bundles both copies)
      const apart = b.flatMap((text, i) =>
        text === a[i] ? [] : [`${name(text)}: ${firstDifference(a[i] as string, text)}`],
      );
      expect(apart).toEqual([]);
    });

    it("answers every request the same: status, headers and body", async () => {
      expect(answers).toEqual(
        JSON.parse(await readFile(path.join(RECORD ?? "", "answers.json"), "utf8")),
      );
    });
  });
});
