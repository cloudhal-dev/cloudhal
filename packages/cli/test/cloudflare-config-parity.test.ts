/**
 * RFC-0062 §2: what `cloudhal deploy` sends to Cloudflare for the site Worker is the same with
 * `@astrojs/cloudflare` 14 and 15. The starter is built for real with every binding
 * `siteWorkerConfig` can generate, and the config Wrangler then deploys, as Wrangler itself reads
 * it, is compared field by field with `fixtures/site-config-adapter-14.json`:
 *
 * - with adapter 14 installed (every CI run) it must equal the fixture, so the fixture is true;
 * - with adapter 15 (the job "Cloudflare tests (adapter 15)", `scripts/adapter-15.ts`) it must equal
 *   the fixture but for `DIFFERENCES_IN_15`, the complete list of intended differences.
 *
 * After a wanted change of the generated config, edit the fixture until adapter 14 passes.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, symlink } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { unstable_defaultWranglerConfig, unstable_readConfig } from "wrangler";
import { buildSiteWorker } from "../src/cloudflare/build.ts";
import type { SiteBuild } from "../src/cloudflare/build-output.ts";
import {
  COMPATIBILITY_DATE,
  siteConfigPath,
  siteWorkerConfig,
  writeWranglerConfig,
} from "../src/cloudflare/config.ts";
import { init } from "../src/index.ts";

const STARTER_NODE_MODULES = path.join(import.meta.dirname, "../../../starters/blog/node_modules");
const adapterPackage = path.join(STARTER_NODE_MODULES, "@astrojs/cloudflare/package.json");
const ADAPTER = Number(JSON.parse(await readFile(adapterPackage, "utf8")).version.split(".")[0]);

/** Every option of `siteWorkerConfig` that adds a binding, a var, a route or a setting. */
const EVERYTHING: Parameters<typeof siteWorkerConfig>[0] = {
  name: "parity",
  siteId: "site_parity0001",
  databaseId: "00000000-0000-0000-0000-0000000da717",
  domain: "www.parity.example",
  domains: ["blog.parity.example"],
  redirects: ["parity.example"],
  siteHosts: ["www.parity.example"],
  search: { instance: "parity-search", bucket: "parity-search", monthlyLimit: 1000 },
  analytics: {
    dataset: "parity_events",
    defaults: { enabled: true, uniqueVisitors: false },
    budget: 100,
    rateLimit: { namespaceId: "1001", limit: 60 },
  },
  comments: { available: true, rateLimit: { namespaceId: "1002", limit: 10 } },
  forms: {
    mail: { from: "forms@parity.example", to: ["owner@parity.example"] },
    newsletter: true,
    rateLimit: { namespaceId: "1003", limit: 10 },
  },
  agents: { webmcp: true, originTrialToken: "parity-token" },
  observability: { logs: 0.5, traces: 0.1 },
};

/** Where Wrangler read the config, not what it deploys. */
const NOT_DEPLOYED = ["configPath", "userConfigPath", "topLevelName", "definedEnvironments", "dev"];

/** Wrangler fills in a default for everything it knows; an unset field is not part of the config. */
const isDefault = ([key, value]: [string, unknown]) =>
  isDeepStrictEqual(
    value,
    (unstable_defaultWranglerConfig as unknown as Record<string, unknown>)[key],
  );

/** Without what is empty: 14 writes out some defaults, 15's config leaves them out. */
function prune(value: unknown): unknown {
  if (Array.isArray(value)) return value.length > 0 ? value.map(prune) : undefined;
  if (typeof value !== "object" || value === null) return value ?? undefined;
  const entries = Object.entries(value).flatMap(([k, v]) => {
    const p = prune(v);
    return p === undefined ? [] : [[k, p] as const];
  });
  return entries.length > 0 ? Object.fromEntries(entries.sort()) : undefined;
}

describe(`the site Worker's deployed config with adapter ${ADAPTER} (RFC-0062 §2)`, () => {
  let tmp: string;
  let projectDir: string;
  let build: SiteBuild;
  let config: Record<string, unknown>;

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "cloudhal-parity-"));
    projectDir = path.join(tmp, "site");
    await init({ dir: projectDir, name: "Parity" });
    await symlink(STARTER_NODE_MODULES, path.join(projectDir, "node_modules"), "dir");
    await writeWranglerConfig(siteConfigPath(projectDir), siteWorkerConfig(EVERYTHING), "test");
    build = await buildSiteWorker(projectDir);
    const rel = (p: unknown) => path.relative(path.dirname(build.configPath), String(p));
    const read = unstable_readConfig({ config: build.configPath }) as unknown as Record<
      string,
      unknown
    >;
    const kept = Object.entries(read).filter((e) => !NOT_DEPLOYED.includes(e[0]) && !isDefault(e));
    config = prune(Object.fromEntries(kept)) as Record<string, unknown>;
    // Wrangler makes these absolute
    config.main = rel(config.main);
    if (config.base_dir) config.base_dir = rel(config.base_dir);
    expect(config.compatibility_date).toBe(COMPATIBILITY_DATE);
    config.compatibility_date = "COMPATIBILITY_DATE";
  }, 300_000);

  afterAll(() => rm(tmp, { recursive: true, force: true }));

  it("runs with the adapter the job installed", () => {
    // the adapter 15 job sets it, so that job cannot pass on 14
    if (process.env.CLOUDHAL_TEST_ADAPTER)
      expect(String(ADAPTER)).toBe(process.env.CLOUDHAL_TEST_ADAPTER);
    expect(build.layout).toBe(ADAPTER < 15 ? "wrangler" : "build-output-v1");
  });

  it("is the adapter 14 config, but for the listed differences", async () => {
    const file = path.join(import.meta.dirname, "fixtures/site-config-adapter-14.json");
    const adapter14 = JSON.parse(await readFile(file, "utf8"));
    if (ADAPTER < 15) {
      expect(config).toEqual(adapter14);
      return;
    }
    const all = await readdir(build.moduleDir, { recursive: true });
    const modules = all.map((f) => f.split(path.sep).join("/")).filter((f) => f.endsWith(".mjs"));
    expect(modules.length).toBeGreaterThan(10);
    /** Only how Wrangler finds the modules and files; it uploads them under the same names. */
    const DIFFERENCES_IN_15 = {
      // the files are in `bundle/` and `assets/` beside the config
      main: "bundle/entry.mjs",
      base_dir: "bundle",
      assets: { binding: "ASSETS", directory: "assets" },
      // exactly the built modules, by name; 14 has `**/*.js` and `**/*.mjs`
      rules: [{ fallthrough: false, globs: modules.sort(), type: "ESModule" }],
      find_additional_modules: true,
      preserve_file_names: true,
      // only `wrangler d1 migrations` reads this directory, which no Cloudhal project has
      d1_databases: adapter14.d1_databases.map((db: object) => ({
        ...db,
        migrations_dir: undefined,
      })),
    };
    expect(config).toEqual({ ...adapter14, ...DIFFERENCES_IN_15 });
  });

  it("has source maps for the modules, and none among the public files", async () => {
    expect(existsSync(path.join(build.moduleDir, `${build.mainModule}.map`))).toBe(true);
    const assets = await readdir(build.assetsDir as string, { recursive: true });
    expect(assets).toContain("_headers");
    expect(assets.filter((f) => f.endsWith(".map"))).toEqual([]);
  });

  it("wrangler deploy takes the build (a dry run skips some of its checks)", async () => {
    // A stand-in API that refuses everything: Wrangler asks it only after its local checks, one of
    // which stops a deploy while adapter 15's own output directory is in the project.
    const asked: string[] = [];
    const api = createServer((req, res) => {
      asked.push(req.url ?? "");
      res.writeHead(403, { "content-type": "application/json" });
      res.end('{"success":false,"errors":[{"code":10000,"message":"stand-in"}],"result":null}');
    });
    await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
    const { port } = api.address() as AddressInfo;
    const bin = path.join(STARTER_NODE_MODULES, "wrangler/bin/wrangler.js");
    const { CLOUDFLARE_API_KEY: _k, CLOUDFLARE_EMAIL: _e, ...env } = process.env;
    let output = "";
    try {
      const child = spawn(process.execPath, [bin, "deploy"], {
        cwd: projectDir,
        env: {
          ...env,
          CLOUDFLARE_API_BASE_URL: `http://127.0.0.1:${port}`,
          CLOUDFLARE_API_TOKEN: "stand-in",
          CLOUDFLARE_ACCOUNT_ID: "0".repeat(32),
          WRANGLER_SEND_METRICS: "false",
          WRANGLER_LOG_PATH: path.join(projectDir, ".wrangler/logs"),
        },
      });
      child.stdout.on("data", (b) => (output += b));
      child.stderr.on("data", (b) => (output += b));
      expect(await new Promise((resolve) => child.on("exit", resolve))).toBe(1);
    } finally {
      api.close();
    }
    expect(output).toContain(path.relative(projectDir, build.configPath));
    expect(asked[0], output).toMatch(/^\/accounts\/0{32}\/workers\//);
  }, 60_000);
});
