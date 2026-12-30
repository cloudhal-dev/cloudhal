/**
 * RFC-0050 phase D: the starter is a thin project (no route, layout, middleware or endpoint files,
 * no copies of the platform CSS), and kit mode renders it the same way in all three places. One
 * project from `cloudhal init`, one seed, one published snapshot, one step after the other:
 * - the static build of the starter, and of the thin fixture (`fixtures/kit-thin`, phase D1's
 *   hand-made thin theme): every file the same once asset hashes are set aside, except the page
 *   that opens on the fixture's theme block (below);
 * - `cloudhal dev` on the starter: each page's `<main>` and each endpoint as in its static build;
 * - the starter's Site Worker on workerd (wrangler's test harness, as `cloudflare.test.ts`): the
 *   same, the origin aside (the Worker and dev answer `/search` and draw its form on `/menu`, a
 *   static build does not).
 * The custom hero (RFC-0050 §7): `/promo` opens on `promo-hero`, whose type declares
 * `overlaysHeader: "inverse"`, and the site asks for a transparent header over heroes. The kit
 * route passes the theme's block types, so the fixture's header goes transparent with no route
 * file of its own; the starter declares no such type, so its header stays solid.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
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

/** Starts `cloudhal dev` in its own process (Astro disables its dev middleware under Vitest). */
async function spawnDev(projectDir: string): Promise<{ child: ChildProcess; url: string }> {
  const { VITEST: _v, NODE_ENV: _n, ...env } = process.env;
  const port = 40000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, [BIN, "dev", "--port", String(port)], {
    cwd: projectDir,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  const url = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`cloudhal dev did not start:\n${output}`)),
      60_000,
    );
    const onData = (chunk: Buffer) => {
      output += chunk.toString();
      const at = output.indexOf("cloudhal dev → http://");
      const end = at < 0 ? -1 : output.indexOf("\n", at);
      if (end > 0) {
        clearTimeout(timer);
        resolve(output.slice(at + "cloudhal dev → ".length, end).trim());
      }
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`cloudhal dev exited with ${code}:\n${output}`));
    });
  });
  return { child, url };
}

/** Each page and endpoint as the started `cloudhal dev` serves it (`<status> <body>`), by route; stops it. */
async function devResponses({ child, url }: { child: ChildProcess; url: string }) {
  const out = new Map<string, string>();
  try {
    for (const route of [...PAGES.map(([, r]) => r), ...ENDPOINTS.map((f) => `/${f}`)]) {
      // the first request waits for Vite to optimise and render
      let res: Response | undefined;
      for (let i = 0; i < 40 && res?.status !== 200; i++) {
        if (i > 0) await new Promise((r) => setTimeout(r, 250));
        res = await fetch(new URL(route, url));
      }
      out.set(route, `${res?.status} ${await res?.text()}`);
    }
  } finally {
    const exited = new Promise((r) => child.once("exit", r));
    child.kill();
    await exited;
  }
  return out;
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
/** Dev's `<main>`, without the source annotations Astro's dev toolbar adds to elements. */
const devMain = (res: string) => {
  let html = mainOf(res);
  for (const attr of [' data-astro-source-file="', ' data-astro-source-loc="'])
    for (let at = html.indexOf(attr); at >= 0; at = html.indexOf(attr, at))
      html = html.slice(0, at) + html.slice(html.indexOf('"', at + attr.length) + 1);
  return html;
};
/** The bundled stylesheets a built page links. */
const stylesheets = (html: string) =>
  [...html.matchAll(/href="(\/_astro\/[^"]+\.css)"/g)].map((m) => m[1] as string);
const headerTag = (html: string) => {
  const start = html.indexOf("<header");
  return html.slice(start, html.indexOf(">", start) + 1);
};

describe("kit mode: the thin starter (RFC-0050 phase D)", () => {
  let tmp: string;
  let projectDir: string;
  let siteId: string;
  let starterDist: string;
  let thinDist: string;
  let dev: Map<string, string>;
  let devOrigin: string;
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

    // The starter as `cloudhal init` copied it
    starterDist = path.join(tmp, "dist-starter");
    await runBuild(projectDir);
    await rename(path.join(projectDir, "dist"), starterDist);

    thinDist = path.join(tmp, "dist-thin");
    await useTheme(projectDir, FIXTURE);
    await runBuild(projectDir);
    await rename(path.join(projectDir, "dist"), thinDist);

    await useTheme(projectDir, starter);
    const started = await spawnDev(projectDir);
    devOrigin = new URL(started.url).origin;
    dev = await devResponses(started);

    // The starter's Site Worker, with the same snapshot pushed to its D1 and R2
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
      workers: [{ configPath: (await buildSiteWorker(projectDir)).configPath }],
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

  it("ships no route, layout, middleware or platform stylesheet of its own", async () => {
    const starter = path.resolve(here, "../../../starters/blog");
    for (const p of [
      "src/pages",
      "src/layouts",
      "src/middleware.ts",
      "src/styles/features/chrome.css",
    ])
      expect(existsSync(path.join(starter, p)), p).toBe(false);
  });

  it("builds kit pages without an inline style, the design settings as a file (#826)", async () => {
    for (const [file] of PAGES)
      expect(await read(starterDist, file), file).not.toMatch(/<style[\s>]/);
    const href = /href="(\/_cloudhal\/theme\.[0-9a-f]{16}\.css)"/.exec(
      await read(starterDist, "index.html"),
    )?.[1];
    expect(href).toBeDefined();
    expect(await read(starterDist, (href as string).slice(1))).toMatch(/^:root\{--ch-/);
  });

  it("gives every page platform.css, once and before the theme's CSS (#1009)", async () => {
    const RULE = ".ch-header__inner";
    // the static build
    for (const [file] of PAGES) {
      const links = stylesheets(await read(starterDist, file));
      const css = await Promise.all(links.map((href) => read(starterDist, href.slice(1))));
      expect(css.filter((c) => c.includes(RULE)).length, file).toBe(1);
    }
    // cloudhal dev inlines each stylesheet under its file's name
    for (const [, route] of PAGES) {
      const names = (dev.get(route) ?? "")
        .split('<style data-vite-dev-id="')
        .slice(1)
        .map((s) => s.slice(0, s.indexOf('"')));
      const at = names.findIndex((n) => n.endsWith("/styles/platform.css"));
      expect(at, `${route}: ${names.join(", ")}`).toBeGreaterThanOrEqual(0);
      expect(names.filter((n) => n.endsWith("/styles/platform.css")).length, route).toBe(1);
      expect(at, route).toBeLessThan(names.findIndex((n) => n.endsWith("/styles/global.css")));
    }
    // the Site Worker
    const links = stylesheets(await (await get("/")).text());
    const css = await Promise.all(links.map(async (href) => (await get(href)).text()));
    expect(css.filter((c) => c.includes(RULE)).length).toBe(1);
  });

  it("builds the same static site as the thin fixture", async () => {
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

  it("lays the header over a theme block that declares overlaysHeader, and only then", async () => {
    const thin = await read(thinDist, "promo/index.html");
    expect(thin).toContain('<section class="ch-band promo-hero" data-surface="inverse">');
    expect(headerTag(thin)).toContain("data-transparent");
    expect(headerTag(thin)).toContain('data-over="inverse"');
    expect(thin).toContain("/_cloudhal/chrome.3.js");
    // a page that opens on prose stays solid
    expect(headerTag(await read(thinDist, "about/index.html"))).not.toContain("data-transparent");
    // the starter declares no promo-hero type: its header stays solid
    const starter = await read(starterDist, "promo/index.html");
    expect(headerTag(starter)).not.toContain("data-transparent");
  });

  it("serves the same pages and endpoints from cloudhal dev", async () => {
    const local = (s: string) => originless(s.replaceAll(devOrigin, "ORIGIN"));
    for (const [file, route] of PAGES) {
      const res = dev.get(route) ?? "";
      expect(res.slice(0, 4), `${route}: ${res.slice(0, 300)}`).toBe("200 ");
      const built = mainOf(await read(starterDist, file));
      expect(built.startsWith("<main") && built.endsWith("</main>"), file).toBe(true);
      expect(local(withoutMenuSearch(devMain(res))), route).toBe(local(built));
    }
    for (const f of ENDPOINTS) {
      const res = dev.get(`/${f}`) ?? "";
      expect(res.slice(0, 4), f).toBe("200 ");
      expect(local(res.slice(4)), f).toBe(local(await read(starterDist, f)));
    }
  });

  it("serves the same pages and endpoints from the Site Worker", async () => {
    for (const [file, route] of PAGES) {
      const res = await get(route);
      const html = await res.text();
      expect(res.status, `${route}: ${html.slice(0, 300)}`).toBe(200);
      expect(res.headers.get("content-security-policy")).toContain("script-src 'self'");
      expect(html).not.toMatch(/<script(?![^>]*\b(?:src=|type="application\/ld\+json"))[^>]*>/);
      // #826: no inline style at all under kit mode's style-src 'self'
      expect(res.headers.get("content-security-policy")).toContain(
        "style-src 'self'; style-src-attr 'unsafe-inline'",
      );
      expect(html, route).not.toMatch(/<style[\s>]/);
      const built = await read(starterDist, file);
      expect(originless(withoutMenuSearch(mainOf(html))), route).toBe(originless(mainOf(built)));
    }
    expect(headerTag(await (await get("/promo")).text())).not.toContain("data-transparent");
    // #826: the design settings' file the pages link, immutable under its own name
    const href = /href="(\/_cloudhal\/theme\.[0-9a-f]{16}\.css)"/.exec(
      await (await get("/")).text(),
    )?.[1];
    expect(href).toBeDefined();
    const theme = await get(href as string);
    expect(theme.status).toBe(200);
    expect(theme.headers.get("content-type")).toBe("text/css; charset=utf-8");
    expect(theme.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(await theme.text()).toMatch(/^:root\{--ch-/);
    for (const f of ENDPOINTS) {
      const res = await get(`/${f}`);
      expect(res.status, f).toBe(200);
      expect(originless(await res.text()), f).toBe(originless(await read(starterDist, f)));
    }
    expect((await get("/search.json?q=hello")).status).toBe(200);
    expect((await get("/nope")).status).toBe(404);
  });
});
