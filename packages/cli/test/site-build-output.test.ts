/**
 * RFC-0062 phase 1: `buildSiteWorker` describes what this build wrote, for both layouts of
 * `@astrojs/cloudflare`. A stand-in `astro build` writes small fixtures; the real builds
 * run in the `cloudflare*.test.ts` files, and what happens around an adapter 15 build in
 * `site-build-config.test.ts`: here no adapter is installed, so only the reading is tested. The adapter 15 files follow `writeWorkerConfig` and
 * `writeRootConfig` of `@cloudflare/build-output-utils` 1.0.5.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildSiteWorker } from "../src/cloudflare/build.ts";
import { SiteBuildError } from "../src/cloudflare/build-output.ts";

type Files = Record<string, unknown>;

const POINTER = ".wrangler/deploy/config.json";
const WORKER = ".cloudflare/output/v1/workers/default";

/** What adapter 14 (plugin 1) writes. */
const adapter14 = (extra: Files = {}): Files => ({
  [POINTER]: {
    configPath: "../../dist/server/wrangler.json",
    auxiliaryWorkers: [],
    prerenderWorkerConfigPath: "../../dist/server/.prerender/wrangler.json",
  },
  "dist/server/wrangler.json": {
    name: "my-site",
    main: "entry.mjs",
    no_bundle: true,
    assets: { binding: "ASSETS", directory: "../client" },
  },
  "dist/server/entry.mjs": "export default {};",
  "dist/client/favicon.svg": "<svg/>",
  ...extra,
});

const manifest = { type: "partial", mainModule: "index.mjs", modules: {} };

/** What adapter 15 (plugin 2) writes. */
const adapter15 = (extra: Files = {}): Files => ({
  ".cloudflare/output/v1/config.json": {
    producer: { name: "@cloudflare/vite-plugin", version: "2.2.3" },
    buildContext: { isPreview: false, mode: "production" },
  },
  [`${WORKER}/worker.config.json`]: {
    name: "my-site",
    compatibilityDate: "2026-10-01",
    compatibilityFlags: ["nodejs_compat"],
    manifest,
  },
  [`${WORKER}/bundle/index.mjs`]: "export default {};",
  [`${WORKER}/assets/favicon.svg`]: "<svg/>",
  ...extra,
});

const without = (files: Files, ...gone: string[]): Files =>
  Object.fromEntries(Object.entries(files).filter(([f]) => !gone.includes(f)));

/** Reads `build.json`: files to write, after emptying what the real plugins empty. */
const FAKE_ASTRO = `
import fs from "node:fs";
import path from "node:path";
const files = JSON.parse(fs.readFileSync("build.json", "utf8"));
const names = Object.keys(files);
if (names.some((f) => f.startsWith("dist/"))) fs.rmSync("dist", { recursive: true, force: true });
if (names.some((f) => f.startsWith(".cloudflare/")))
  fs.rmSync(".cloudflare/output", { recursive: true, force: true });
for (const [file, content] of Object.entries(files)) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));
}
`;

describe("buildSiteWorker's description of the build (RFC-0062 phase 1)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "cloudhal-build-output-"));
    const astro = path.join(dir, "node_modules/astro");
    await mkdir(path.join(astro, "bin"), { recursive: true });
    await writeFile(path.join(dir, "package.json"), "{}");
    await writeFile(path.join(astro, "package.json"), '{"name":"astro","version":"7.5.0"}');
    await writeFile(path.join(astro, "bin/astro.mjs"), FAKE_ASTRO);
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  const build = async (files: Files) => {
    await writeFile(path.join(dir, "build.json"), JSON.stringify(files));
    return buildSiteWorker(dir);
  };
  const refusal = async (files: Files): Promise<string> => {
    const error = await build(files).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(SiteBuildError);
    return (error as Error).message;
  };

  it("adapter 14: the Wrangler config the pointer names, and what it holds", async () => {
    const b = await build(adapter14());
    expect(b).toEqual({
      layout: "wrangler",
      configPath: path.join(dir, "dist/server/wrangler.json"),
      moduleDir: path.join(dir, "dist/server"),
      mainModule: "entry.mjs",
      assetsDir: path.join(dir, "dist/client"),
    });
  });

  it("adapter 14: other names and places come from the files, not from constants", async () => {
    const b = await build({
      [POINTER]: { configPath: "../../out/worker/built.json" },
      "out/worker/built.json": { main: "main-9f.mjs" },
      "out/worker/main-9f.mjs": "export default {};",
    });
    expect(b.configPath).toBe(path.join(dir, "out/worker/built.json"));
    expect(b.mainModule).toBe("main-9f.mjs");
    // the plugin drops `assets` when the build made no client files
    expect(b.assetsDir).toBeUndefined();
  });

  it("adapter 15: the default Worker's config, bundle and assets", async () => {
    const b = await build(adapter15());
    expect(b).toEqual({
      layout: "build-output-v1",
      configPath: path.join(dir, WORKER, "worker.config.json"),
      moduleDir: path.join(dir, WORKER, "bundle"),
      mainModule: "index.mjs",
      assetsDir: path.join(dir, WORKER, "assets"),
      modulesByType: { esm: ["index.mjs"] },
    });
    const bare = await build(without(adapter15(), `${WORKER}/assets/favicon.svg`));
    expect(bare.assetsDir).toBeUndefined();
  });

  it("adapter 15: the modules come from bundle/, the manifest adds the ones with another type", async () => {
    const modules = { "x/font.bin": { type: "data" }, "x/y.wasm": { type: "wasm" } };
    const extra = {
      [`${WORKER}/worker.config.json`]: { manifest: { ...manifest, modules } },
      [`${WORKER}/bundle/index.mjs.map`]: "{}",
      [`${WORKER}/bundle/chunks/a_1.mjs`]: "",
      [`${WORKER}/bundle/chunks/b.js`]: "",
      [`${WORKER}/bundle/x/font.bin`]: "f",
      [`${WORKER}/bundle/x/y.wasm`]: "w",
      [`${WORKER}/bundle/LICENSE.txt`]: "not a module: nothing lists it",
    };
    expect((await build(adapter15(extra))).modulesByType).toEqual({
      esm: ["chunks/a_1.mjs", "chunks/b.js", "index.mjs"],
      data: ["x/font.bin"],
      wasm: ["x/y.wasm"],
    });
    // a complete manifest is the whole list
    const complete = { type: "complete", mainModule: "index.mjs" };
    const all = { "index.mjs": { type: "esm" }, "index.mjs.map": { type: "sourcemap" } };
    const config = { manifest: { ...complete, modules: all } };
    const b = await build(adapter15({ ...extra, [`${WORKER}/worker.config.json`]: config }));
    expect(b.modulesByType).toEqual({ esm: ["index.mjs"] });
  });

  describe("leftovers of the other adapter", () => {
    it("14 then 15, and back: the build that just ran is described", async () => {
      expect((await build(adapter14())).layout).toBe("wrangler");
      expect((await build(adapter15())).layout).toBe("build-output-v1");
      expect((await build(adapter14())).layout).toBe("wrangler");
    });

    it("the same build twice is still this build's", async () => {
      await build(adapter14());
      expect((await build(adapter14())).layout).toBe("wrangler");
      await build(adapter15());
      expect((await build(adapter15())).layout).toBe("build-output-v1");
    });

    it("a build that wrote neither is refused, and names what is old", async () => {
      expect(await refusal({ "dist/index.html": "<p>" })).toMatch(
        /wrote no Worker build.*CLOUDHAL_TARGET.*cloudhal upgrade/,
      );
      await build(adapter14());
      await build(adapter15());
      expect(await refusal({ "public/x": "x" })).toContain(
        `Left by an earlier build and not used: ${POINTER}, .cloudflare/output/v1.`,
      );
    });

    it("a build that wrote both is refused", async () => {
      expect(await refusal({ ...adapter14(), ...adapter15() })).toMatch(
        /more than one Worker build \(\.wrangler\/deploy\/config\.json, \.cloudflare\/output\/v1\)/,
      );
    });
  });

  it("refuses an unknown version and an unknown manifest type", async () => {
    await build(adapter14());
    expect(await refusal({ ".cloudflare/output/v2/config.json": {} })).toMatch(
      /wrote \.cloudflare\/output\/v2, a format this CLI does not know \(it reads v1\).*cloudhal upgrade/,
    );
    const config = { manifest: { ...manifest, type: "split" } };
    expect(await refusal(adapter15({ [`${WORKER}/worker.config.json`]: config }))).toMatch(
      /manifest of type "split"/,
    );
  });

  const built = "dist/server/wrangler.json";
  const worker = `${WORKER}/worker.config.json`;
  it.each<[string, Files, RegExp]>([
    ["14: no configPath", adapter14({ [POINTER]: {} }), /"configPath", found nothing/],
    ["14: no built config", without(adapter14(), built), /wrangler\.json does not exist/],
    ["14: broken JSON", adapter14({ [built]: "{" }), /is not valid JSON/],
    ["14: not an object", adapter14({ [built]: [] }), /is not a JSON object/],
    ["14: no main", adapter14({ [built]: { assets: {} } }), /"main", found nothing/],
    [
      "14: no assets.directory",
      adapter14({ [built]: { main: "entry.mjs", assets: { binding: "ASSETS" } } }),
      /"assets\.directory", found nothing/,
    ],
    [
      "14: no assets on disk",
      without(adapter14(), "dist/client/favicon.svg"),
      /assets directory .*client, which does not exist/,
    ],
    [
      "14: no main module on disk",
      without(adapter14(), "dist/server/entry.mjs"),
      /module "entry\.mjs", which is not a file/,
    ],
    ["15: no worker.config.json", without(adapter15(), worker), /config\.json does not exist/],
    ["15: no manifest", adapter15({ [worker]: { name: "s" } }), /"manifest", found nothing/],
    [
      "15: no mainModule",
      adapter15({ [worker]: { manifest: { type: "partial", modules: {} } } }),
      /"manifest\.mainModule", found nothing/,
    ],
    [
      "15: a main module outside the bundle",
      adapter15({ [worker]: { manifest: { ...manifest, mainModule: "../worker.config.json" } } }),
      /which is not a file in .*bundle/,
    ],
    [
      "15: a module type Wrangler has no rule for",
      adapter15({
        [worker]: { manifest: { ...manifest, modules: { "index.mjs": { type: "python" } } } },
      }),
      /"index\.mjs" with the type "python", which this CLI cannot deploy \(it knows esm, cjs, wasm/,
    ],
    [
      "15: a listed module that is not there",
      adapter15({
        [worker]: { manifest: { ...manifest, modules: { "a.wasm": { type: "wasm" } } } },
      }),
      /module "a\.wasm", which is not a file/,
    ],
    [
      "15: a main module that is not an ES module",
      adapter15({
        [worker]: { manifest: { ...manifest, modules: { "index.mjs": { type: "text" } } } },
      }),
      /"index\.mjs", which is not an ES module/,
    ],
    [
      "15: a module name that is a glob",
      adapter15({ [`${WORKER}/bundle/chunks/[slug].mjs`]: "" }),
      /"chunks\/\[slug\]\.mjs", whose name Wrangler would read as a pattern/,
    ],
  ])("refuses a missing or wrong field: %s", async (_name, files, message) => {
    expect(await refusal(files)).toMatch(message);
  });
});
