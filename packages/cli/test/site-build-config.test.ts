/**
 * RFC-0062 phase 2: what `buildSiteWorker` does around an `@astrojs/cloudflare` 15 build. The
 * generated `cloudflare.config.ts` is there while Astro runs and gone after a success, a failure
 * and a signal; the build is handed to Wrangler; a project on adapter 14 sees none of it. Astro is
 * a stand-in that records the file it finds; the real adapters run in `cloudflare*.test.ts`.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildSiteWorker } from "../src/cloudflare/build.ts";
import {
  BUILD_CONFIG_FILE,
  BUILD_CONFIG_FIRST_LINE,
  buildConfigSource,
} from "../src/cloudflare/build-config.ts";
import { SiteBuildError } from "../src/cloudflare/build-output.ts";
import {
  COMPATIBILITY_DATE,
  parseWranglerConfig,
  siteConfigPath,
  siteWorkerConfig,
  writeWranglerConfig,
} from "../src/cloudflare/config.ts";

const POINTER = ".wrangler/deploy/config.json";
const V1 = ".cloudflare/output/v1";

/** Copies the config it finds to `seen.ts`, waits while `hold` exists, then builds or fails. */
const FAKE_ASTRO = `
import fs from "node:fs";
const put = (file, text) => {
  fs.mkdirSync(file.slice(0, file.lastIndexOf("/")), { recursive: true });
  fs.writeFileSync(file, text);
};
if (fs.existsSync("${BUILD_CONFIG_FILE}")) fs.copyFileSync("${BUILD_CONFIG_FILE}", "seen.ts");
fs.writeFileSync("started", String(process.pid));
while (fs.existsSync("hold")) await new Promise((r) => setTimeout(r, 20));
if (fs.existsSync("fail")) {
  put("${V1}/config.json", "{}");
  console.error("theme is broken");
  process.exit(1);
}
if (process.env.CLOUDHAL_TARGET !== "cloudflare") process.exit(2);
const { version } = JSON.parse(fs.readFileSync("node_modules/@astrojs/cloudflare/package.json"));
if (version.startsWith("14.")) {
  put("${POINTER}", '{"configPath":"../../dist/server/wrangler.json"}');
  put("dist/server/wrangler.json", '{"main":"entry.mjs"}');
  put("dist/server/entry.mjs", "");
} else {
  fs.rmSync(".cloudflare/output", { recursive: true, force: true });
  const manifest = { type: "partial", mainModule: "entry.mjs", modules: {} };
  put("${V1}/workers/default/worker.config.json", JSON.stringify({ manifest }));
  put("${V1}/workers/default/bundle/entry.mjs", "export default {};");
  put("${V1}/workers/default/bundle/chunks/a.mjs", "");
  if (fs.existsSync("maps")) put("${V1}/workers/default/bundle/entry.mjs.map", "{}");
  put("${V1}/workers/default/assets/favicon.svg", "<svg/>");
}
`;

describe("the site Worker's build with adapter 15 (RFC-0062 phase 2)", () => {
  let dir: string;
  const file = (rel: string) => path.join(dir, rel);
  const text = (rel: string) => readFile(file(rel), "utf8");
  const put = async (rel: string, content = "") => {
    await mkdir(path.dirname(file(rel)), { recursive: true });
    await writeFile(file(rel), content);
  };
  const adapter = (version: string) =>
    put(
      "node_modules/@astrojs/cloudflare/package.json",
      JSON.stringify({ name: "@astrojs/cloudflare", version }),
    );

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "cloudhal-build-config-"));
    await put("package.json", "{}");
    await put("node_modules/astro/package.json", '{"name":"astro","version":"7.5.0"}');
    await put("node_modules/astro/bin/astro.mjs", FAKE_ASTRO);
    await adapter("15.0.0");
    const config = siteWorkerConfig({
      name: "my",
      siteId: "site_unit00001",
      databaseId: "00000000-0000-0000-0000-0000000000aa",
      domain: "www.example.com",
    });
    await writeWranglerConfig(siteConfigPath(dir), config, "test");
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  const refusal = async (): Promise<string> => {
    const error = await buildSiteWorker(dir).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(SiteBuildError);
    return (error as Error).message;
  };

  describe("the generated cloudflare.config.ts", () => {
    it("has four literal fields, imports nothing, and carries no binding, var or domain", async () => {
      await buildSiteWorker(dir);
      const seen = await text("seen.ts");
      const [first, second, ...rest] = seen.split("\n");
      expect(first).toBe(BUILD_CONFIG_FIRST_LINE);
      expect(second).toMatch(/^\/\/ Run \d+ [0-9a-f-]{36}$/);
      const body = rest.join("\n").trim();
      const value = JSON.parse(body.replace(/^export default /, "").replace(/;$/, ""));
      expect(value).toEqual({
        worker: {
          name: "my-site",
          entrypoint: "@cloudhal/astro-renderer/cloudflare-entry",
          compatibilityDate: COMPATIBILITY_DATE,
          compatibilityFlags: ["nodejs_compat"],
        },
      });
      expect(seen).not.toMatch(/import|require|process\.env|site_unit00001|example\.com|0000aa/);
    });

    it("is gone after a success and after a failure, with nothing left to deploy", async () => {
      await buildSiteWorker(dir);
      expect(existsSync(file(BUILD_CONFIG_FILE))).toBe(false);
      expect(existsSync(file(POINTER))).toBe(true);
      await put("fail");
      await expect(buildSiteWorker(dir)).rejects.toThrow(/astro build failed \(1\).*theme is/s);
      expect(existsSync(file(BUILD_CONFIG_FILE))).toBe(false);
      // `wrangler deploy` must not ship the build before the failed one
      expect(existsSync(file(POINTER))).toBe(false);
      expect(existsSync(file(".cloudflare/output"))).toBe(false);
    });

    it("leaves no listener behind", async () => {
      const count = () =>
        ["SIGINT", "SIGTERM", "SIGHUP", "exit"].map((s) => process.listenerCount(s));
      const before = count();
      await buildSiteWorker(dir);
      expect(count()).toEqual(before);
    });

    it("a project's own file stops the build and is not touched", async () => {
      const own = 'import { defineConfig } from "cloudflare/config";\nexport default {};\n';
      await put(BUILD_CONFIG_FILE, own);
      await put(POINTER, "{}");
      expect(await refusal()).toMatch(/cloudflare\.config\.ts is the project's own.*unchanged/);
      expect(await text(BUILD_CONFIG_FILE)).toBe(own);
      expect(existsSync(file("started"))).toBe(false);
      expect(await text(POINTER)).toBe("{}");
    });

    it("needs the wrangler.jsonc `cloudhal deploy` writes", async () => {
      await rm(siteConfigPath(dir));
      expect(await refusal()).toMatch(/Could not read .*wrangler\.jsonc/);
      await put("wrangler.jsonc", '{ "name": "x" }');
      expect(await refusal()).toMatch(/needs name, main, compatibility_date/);
      expect(existsSync(file("started"))).toBe(false);
    });
  });

  describe("runs that end early, and two at once", () => {
    let child: ChildProcess | undefined;
    /** `buildSiteWorker` in a process of its own, held inside Astro. */
    const start = async () => {
      await put("hold");
      const module = pathToFileURL(path.join(import.meta.dirname, "../src/cloudflare/build.ts"));
      const code = `import { buildSiteWorker } from ${JSON.stringify(module.href)};
await buildSiteWorker(${JSON.stringify(dir)});`;
      const { NODE_OPTIONS: _n, ...env } = process.env;
      child = spawn(process.execPath, ["--input-type=module", "-e", code], {
        env,
        stdio: ["ignore", "ignore", "inherit"],
      });
      await vi.waitFor(() => expect(existsSync(file("started"))).toBe(true), 30_000);
      return child;
    };
    const alive = (pid: number) => {
      try {
        return process.kill(pid, 0);
      } catch {
        return false;
      }
    };
    afterEach(async () => {
      await rm(file("hold"), { force: true });
      if (child?.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
        await once(child, "exit");
      }
      child = undefined;
    });

    it.each(["SIGINT", "SIGTERM", "SIGHUP"] as const)(
      "%s removes the file and stops Astro",
      async (signal) => {
        const run = await start();
        expect(existsSync(file(BUILD_CONFIG_FILE))).toBe(true);
        run.kill(signal);
        const [code, by] = await once(run, "exit");
        expect({ code, by }).toEqual({ code: null, by: signal });
        expect(existsSync(file(BUILD_CONFIG_FILE))).toBe(false);
        const astro = Number(await text("started"));
        await vi.waitFor(() => expect(alive(astro)).toBe(false), 10_000);
      },
      60_000,
    );

    it("a second build is refused and leaves the first one's file; the first then succeeds", async () => {
      const run = await start();
      const theirs = await text(BUILD_CONFIG_FILE);
      expect(await refusal()).toContain(
        `Another build of this project is running (process ${run.pid})`,
      );
      expect(await text(BUILD_CONFIG_FILE)).toBe(theirs);
      await rm(file("hold"));
      expect((await once(run, "exit"))[0]).toBe(0);
      expect(existsSync(file(BUILD_CONFIG_FILE))).toBe(false);
      expect(existsSync(file(POINTER))).toBe(true);
    }, 60_000);

    it("two builds started together in one process: one builds, the other is refused", async () => {
      const results = await Promise.allSettled([buildSiteWorker(dir), buildSiteWorker(dir)]);
      expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
      expect(existsSync(file(BUILD_CONFIG_FILE))).toBe(false);
      expect(existsSync(file(POINTER))).toBe(true);
    });

    it("a killed run's file is replaced", async () => {
      const run = await start();
      const astro = Number(await text("started"));
      run.kill("SIGKILL");
      await once(run, "exit");
      process.kill(astro, "SIGKILL");
      const left = await text(BUILD_CONFIG_FILE);
      expect(left.startsWith(`${BUILD_CONFIG_FIRST_LINE}\n`)).toBe(true);
      await rm(file("hold"));
      expect((await buildSiteWorker(dir)).layout).toBe("build-output-v1");
      expect(await text("seen.ts")).not.toBe(left);
      expect(existsSync(file(BUILD_CONFIG_FILE))).toBe(false);
      expect((await readdir(file(".cloudflare"))).filter((f) => f !== ".gitignore")).toEqual([]);
    }, 60_000);

    it("a killed run's file is replaced even if its process id is in use again", async () => {
      const c = { name: "x", entrypoint: "x", compatibilityDate: "x", compatibilityFlags: [] };
      const old = buildConfigSource(c, "gone").replace(`Run ${process.pid}`, `Run ${process.ppid}`);
      await put(BUILD_CONFIG_FILE, old);
      expect(await refusal()).toContain(`(process ${process.ppid})`);
      const twoHoursAgo = new Date(Date.now() - 2 * 3_600_000);
      await utimes(file(BUILD_CONFIG_FILE), twoHoursAgo, twoHoursAgo);
      await buildSiteWorker(dir);
      expect(existsSync(file(BUILD_CONFIG_FILE))).toBe(false);
    });
  });

  describe("the hand-over to Wrangler", () => {
    it("points wrangler deploy at this build's own config and files", async () => {
      const b = await buildSiteWorker(dir);
      const site = file(".cloudhal/deploy/site");
      expect(b).toMatchObject({
        layout: "build-output-v1",
        configPath: path.join(site, "wrangler.jsonc"),
        moduleDir: path.join(site, "bundle"),
        assetsDir: path.join(site, "assets"),
      });
      const pointer = JSON.parse(await text(POINTER));
      expect(path.resolve(dir, path.dirname(POINTER), pointer.configPath)).toBe(b.configPath);
      expect(pointer.auxiliaryWorkers).toEqual([]);
      const project = parseWranglerConfig(await readFile(siteConfigPath(dir), "utf8"));
      const { $schema: _s, ...rest } = project;
      expect(parseWranglerConfig(await readFile(b.configPath, "utf8"))).toEqual({
        ...rest,
        main: "bundle/entry.mjs",
        base_dir: "bundle",
        no_bundle: true,
        find_additional_modules: true,
        preserve_file_names: true,
        rules: [{ type: "ESModule", globs: ["chunks/a.mjs", "entry.mjs"], fallthrough: false }],
        assets: { binding: "ASSETS", directory: "assets" },
      });
      for (const f of ["bundle/entry.mjs", "bundle/chunks/a.mjs", "assets/favicon.svg"])
        expect(existsSync(path.join(site, f)), f).toBe(true);
      // `wrangler deploy` refuses to run while a version directory is in `.cloudflare/output`
      expect(existsSync(file(".cloudflare/output"))).toBe(false);
      expect(await text(".cloudflare/.gitignore")).toBe("*\n");
    });

    it("uploads source maps when the build made them", async () => {
      await put("maps");
      const b = await buildSiteWorker(dir);
      const config = parseWranglerConfig(await readFile(b.configPath, "utf8"));
      expect(config.upload_source_maps).toBe(true);
      expect(config.rules).toEqual([
        { type: "ESModule", globs: ["chunks/a.mjs", "entry.mjs"], fallthrough: false },
      ]);
    });

    it("goes to the deploy's own directory, and replaces the build before it", async () => {
      const deployDir = file("data/deploy");
      await put("data/deploy/site/bundle/old.mjs");
      const b = await buildSiteWorker(dir, undefined, { deployDir });
      expect(b.configPath).toBe(path.join(deployDir, "site/wrangler.jsonc"));
      expect((await readdir(b.moduleDir)).sort()).toEqual(["chunks", "entry.mjs"]);
      expect(JSON.parse(await text(POINTER)).configPath).toBe(
        "../../data/deploy/site/wrangler.jsonc",
      );
    });

    it("an adapter 14 build before it is not what ships, and the other way round", async () => {
      await adapter("14.4.11");
      const old = await buildSiteWorker(dir);
      expect(old.configPath).toBe(file("dist/server/wrangler.json"));
      await adapter("15.0.0");
      await buildSiteWorker(dir);
      expect(JSON.parse(await text(POINTER)).configPath).toBe(
        "../../.cloudhal/deploy/site/wrangler.jsonc",
      );
      await adapter("14.4.11");
      expect((await buildSiteWorker(dir)).configPath).toBe(old.configPath);
    });
  });

  it("a project on adapter 14 gets no file of this, and may have a cloudflare.config.ts", async () => {
    await adapter("14.4.11");
    await put(BUILD_CONFIG_FILE, "export default {};\n");
    const wrangler = await text("wrangler.jsonc");
    expect(await buildSiteWorker(dir)).toEqual({
      layout: "wrangler",
      configPath: file("dist/server/wrangler.json"),
      moduleDir: file("dist/server"),
      mainModule: "entry.mjs",
      assetsDir: undefined,
    });
    expect(await text(BUILD_CONFIG_FILE)).toBe("export default {};\n");
    expect(await text("wrangler.jsonc")).toBe(wrangler);
    expect(existsSync(file(".cloudflare"))).toBe(false);
    expect(existsSync(file(".cloudhal"))).toBe(false);
  });
});
