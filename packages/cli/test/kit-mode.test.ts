/**
 * RFC-0050 phase D1: kit mode renders a thin project (`fixtures/kit-thin`: no route, layout or
 * endpoint files) as the starter renders itself. One project from `cloudhal init`, one seed, one
 * published snapshot, three Astro builds one after the other:
 * - the static build of the thin fixture and of the starter: every file the same once asset
 *   hashes are set aside, except the page that opens on a theme block (below);
 * - the Site Worker of the thin fixture on workerd (wrangler's test harness, as
 *   `cloudflare.test.ts`): each page's `<main>` and each endpoint as in the static build, the
 *   origin aside (the Worker answers `/search` and draws its form, a static build does not).
 * The custom hero (RFC-0050 §7): `/promo` opens on `promo-hero`, whose type declares
 * `overlaysHeader: "inverse"`, and the site asks for a transparent header over heroes. The kit
 * route passes the theme's block types, so its header goes transparent with no route file of the
 * theme's own; the starter's route (an old copy) does not, so it keeps a solid header.
 */
import { spawn } from "node:child_process";
import { cp, mkdtemp, readdir, readFile, rename, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { copySite } from "@cloudhal/core-ts";
import { createBlockRegistry } from "@cloudhal/core-ts/blocks";
import { openLocalStore } from "@cloudhal/core-ts/local";
import { migrate, migrations } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { R2BlobStore } from "@cloudhal/storage/r2";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestHarness } from "wrangler";
import { buildSiteWorker } from "../src/cloudflare/build.ts";
import { siteConfigPath, siteWorkerConfig, writeWranglerConfig } from "../src/cloudflare/config.ts";
import { init, readProjectConfig, snapshot } from "../src/index.ts";
import { blockTypes } from "./fixtures/kit-thin/src/blocks.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const STARTER_NODE_MODULES = path.resolve(here, "../../../starters/blog/node_modules");
const FIXTURE = path.join(here, "fixtures/kit-thin");
const BIN = path.resolve(here, "../bin/cloudhal.ts");
const ORIGIN = "https://edge.example";
/** The pages compared with the Worker: `dist` file and path. */
const PAGES = [
  ["index.html", "/"],
  ["about/index.html", "/about"],
  ["posts/hello-world/index.html", "/posts/hello-world"],
  ["category/news/index.html", "/category/news"],
  ["tag/cloudhal/index.html", "/tag/cloudhal"],
  ["menu/index.html", "/menu"],
] as const;
const ENDPOINTS = ["rss.xml", "llms.txt", "sitemap.xml", "robots.txt"] as const;

/** Runs `cloudhal build` in its own process (Astro disables parts of itself under Vitest). */
async function runBuild(projectDir: string): Promise<void> {
  const { VITEST: _v, NODE_ENV: _n, ...env } = process.env;
  const child = spawn(process.execPath, [BIN, "build"], {
    cwd: projectDir,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout?.on("data", (c: Buffer) => (output += c.toString()));
  child.stderr?.on("data", (c: Buffer) => (output += c.toString()));
  const code = await new Promise<number | null>((resolve) => child.once("exit", resolve));
  if (code !== 0) throw new Error(`cloudhal build failed (${code}):\n${output.slice(-4000)}`);
}

/** Puts `from`'s `src/` and `astro.config.mjs` in the project, in place of its own. */
async function useTheme(projectDir: string, from: string): Promise<void> {
  await rm(path.join(projectDir, "src"), { recursive: true, force: true });
  await cp(path.join(from, "src"), path.join(projectDir, "src"), { recursive: true });
  await cp(path.join(from, "astro.config.mjs"), path.join(projectDir, "astro.config.mjs"));
}

/**
 * A build's files, its bundled assets aside. The platform's runtime scripts (`_cloudhal/`) are
 * written only when a page loads one: the thin build's `/promo` does (the transparent header's
 * chrome module), the starter's solid one does not, so they are left out too.
 */
async function files(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join("/"))
    .filter((f) => !f.startsWith("_astro/") && !f.startsWith("_cloudhal/"))
    .sort();
}

/** Asset names carry a content hash: the theme's CSS differs, so its hash does. */
const unhashed = (s: string) => s.replaceAll(/\/_astro\/[\w.-]+\.(css|js)/g, "/_astro/ASSET.$1");
/**
 * The static build's site URL and the Worker's origin are the same site. The feeds' item links
 * come out as `http://` on the Worker, as with the starter's own endpoints (same code).
 */
const originless = (s: string) =>
  s
    .replaceAll("http://localhost:4321", "ORIGIN")
    .replaceAll(ORIGIN, "ORIGIN")
    .replaceAll("http://edge.example", "ORIGIN");
const mainOf = (html: string) => {
  const start = html.indexOf("<main");
  return html.slice(start, html.indexOf("</main>", start) + "</main>".length);
};
/** The `/menu` page's search form: the Worker answers `/search`, a static build does not. */
const withoutMenuSearch = (html: string) => {
  const start = html.indexOf('<form class="ch-menu__search"');
  if (start < 0) return html;
  const end = html.indexOf("</form>", start) + "</form>".length;
  return html.slice(0, start) + html.slice(end);
};
const headerTag = (html: string) => {
  const start = html.indexOf("<header");
  return html.slice(start, html.indexOf(">", start) + 1);
};

describe("kit mode (RFC-0050 phase D1)", () => {
  let tmp: string;
  let projectDir: string;
  let siteId: string;
  let starterDist: string;
  let thinDist: string;
  let harness: ReturnType<typeof createTestHarness>;

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "cloudhal-kit-"));
    projectDir = path.join(tmp, "site");
    siteId = (await init({ dir: projectDir, name: "Kit Site" })).siteId;
    await symlink(STARTER_NODE_MODULES, path.join(projectDir, "node_modules"), "dir");
    const starter = path.join(tmp, "starter");
    await cp(path.join(projectDir, "src"), path.join(starter, "src"), { recursive: true });
    await cp(path.join(projectDir, "astro.config.mjs"), path.join(starter, "astro.config.mjs"));

    // The custom hero: a page that opens on the theme's `promo-hero`, transparent header asked for
    const cfg = await readProjectConfig(projectDir);
    const local = await openLocalStore(path.join(projectDir, cfg.dataDir), {
      blocks: createBlockRegistry(blockTypes),
    });
    try {
      const site = await local.store.getSite(siteId);
      if (!site) throw new Error("no site");
      const header = { ...site.chrome?.header, overHero: "transparent" as const };
      const updated = await local.store.updateSite({
        ...site,
        chrome: { ...site.chrome, header },
      });
      await local.store.createPage(updated, {
        siteId,
        path: "/promo",
        title: "Promo",
        locale: site.defaultLocale,
        status: "published",
        sections: [
          {
            id: "sec_promo00hero",
            kind: "component",
            type: "promo-hero",
            props: { heading: "Spring promo", text: "Under a transparent header." },
          },
          { id: "sec_promo00text", kind: "richText", format: "markdown", body: "Body text." },
        ],
      });
    } finally {
      await local.close();
    }
    await snapshot({ projectDir, label: "kit v1", publish: true });

    thinDist = path.join(tmp, "dist-thin");
    await useTheme(projectDir, FIXTURE);
    await runBuild(projectDir);
    await rename(path.join(projectDir, "dist"), thinDist);

    starterDist = path.join(tmp, "dist-starter");
    await useTheme(projectDir, starter);
    await runBuild(projectDir);
    await rename(path.join(projectDir, "dist"), starterDist);

    // The thin project's Site Worker, with the same snapshot pushed to its D1 and R2
    await useTheme(projectDir, FIXTURE);
    await writeWranglerConfig(
      siteConfigPath(projectDir),
      siteWorkerConfig({
        name: "kit-test",
        siteId,
        databaseId: "00000000-0000-0000-0000-0000000c0de1",
      }),
      "test",
    );
    harness = createTestHarness({
      root: projectDir,
      workers: [{ configPath: await buildSiteWorker(projectDir) }],
    });
    await harness.listen();
    const env = (await harness.getWorker().getEnv()) as { DB: D1Database; BLOBS: R2Bucket };
    const target = { sql: new D1Driver(env.DB), blobs: new R2BlobStore(env.BLOBS) };
    await migrate(target.sql, migrations);
    const source = await openLocalStore(path.join(projectDir, cfg.dataDir));
    await copySite(source, target, siteId);
    await source.close();
  }, 900_000);

  afterAll(async () => {
    await harness?.close();
    if (tmp) await rm(tmp, { recursive: true, force: true });
  });

  const get = (p: string) => harness.fetch(`${ORIGIN}${p}`);
  const read = (dist: string, file: string) => readFile(path.join(dist, file), "utf8");

  it("builds the same static site as the starter, with no route file of its own", async () => {
    const thin = await files(thinDist);
    expect(thin).toEqual(await files(starterDist));
    for (const f of ENDPOINTS) expect(thin).toContain(f);
    const different: string[] = [];
    for (const f of thin) {
      if (f === "promo/index.html") continue;
      const [a, b] = [await read(thinDist, f), await read(starterDist, f)];
      if (unhashed(a) !== unhashed(b)) different.push(f);
    }
    expect(different).toEqual([]);
  });

  it("lays the header over a theme block that declares overlaysHeader; old copies keep it solid", async () => {
    const thin = await read(thinDist, "promo/index.html");
    expect(thin).toContain('<section class="ch-band promo-hero" data-surface="inverse">');
    expect(headerTag(thin)).toContain("data-transparent");
    expect(headerTag(thin)).toContain('data-over="inverse"');
    expect(thin).toContain("/_cloudhal/chrome.2.js");
    // a page that opens on prose stays solid
    expect(headerTag(await read(thinDist, "about/index.html"))).not.toContain("data-transparent");
    // the starter's route gives loadView no block types: the old behaviour, a solid header
    const starter = await read(starterDist, "promo/index.html");
    expect(headerTag(starter)).not.toContain("data-transparent");
  });

  it("serves the same pages and endpoints from the Site Worker", async () => {
    for (const [file, route] of [...PAGES, ["promo/index.html", "/promo"] as const]) {
      const res = await get(route);
      const html = await res.text();
      expect(res.status, `${route}: ${html.slice(0, 300)}`).toBe(200);
      expect(res.headers.get("content-security-policy")).toContain("script-src 'self'");
      expect(html).not.toMatch(/<script(?![^>]*\b(?:src=|type="application\/ld\+json"))[^>]*>/);
      const built = await read(thinDist, file);
      expect(originless(withoutMenuSearch(mainOf(html))), route).toBe(originless(mainOf(built)));
    }
    expect(headerTag(await (await get("/promo")).text())).toContain('data-over="inverse"');
    for (const f of ENDPOINTS) {
      const res = await get(`/${f}`);
      expect(res.status, f).toBe(200);
      expect(originless(await res.text()), f).toBe(originless(await read(thinDist, f)));
    }
    expect((await get("/search.json?q=hello")).status).toBe(200);
    expect((await get("/nope")).status).toBe(404);
  });
});
