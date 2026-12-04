/**
 * `cloudhal upgrade --files` (RFC-0050 §8, phase E) proven by two static builds of one site, its
 * theme copied at 0.8.0 (`fixtures/theme-v0.8.0`, frozen) with the released `astro.config.mjs`:
 * - a copy whose catch-all route the owner edited (a frontmatter comment, so its pages do not
 *   change): the unit stays and kit mode stays off, so it builds in the older layout, as before
 *   the move;
 * - the unedited copy, moved to kit mode outside git (backups beside the removed files) with its
 *   `theme.ts` untouched: kit mode finds the templates the older route imported (§8.4).
 * What every page's `<main>` holds, and every endpoint, are the same in both, asset names aside.
 */
import { spawn } from "node:child_process";
import { cp, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { doctor } from "../src/commands/doctor.ts";
import { upgradeFiles } from "../src/commands/upgrade-files.ts";
import { init, snapshot } from "../src/index.ts";
import { STARTER_NODE_MODULES, useRelease } from "./fixtures/old-layout.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.resolve(here, "../bin/cloudhal.ts");
const ROUTE = "src/pages/[...path].astro";
const ENDPOINTS = ["rss.xml", "llms.txt", "sitemap.xml", "robots.txt"];

/** Every file of a build but its bundled assets, `dist`-relative, sorted. */
async function built(dir: string): Promise<string[]> {
  const entries = await readdir(path.join(dir, "dist"), { recursive: true, withFileTypes: true });
  return entries
    .filter((e) => e.isFile())
    .map((e) => path.relative(path.join(dir, "dist"), path.join(e.parentPath, e.name)))
    .map((f) => f.split(path.sep).join("/"))
    .filter((f) => !f.startsWith("_astro/") && !f.startsWith("_cloudhal/"))
    .sort();
}

/** Runs `cloudhal build` in its own process (Astro disables parts of itself under Vitest). */
async function runBuild(projectDir: string): Promise<string> {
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
  return output;
}

/** Asset names carry a content hash: the theme's CSS differs, so its hash does. */
const unhashed = (s: string) => s.replaceAll(/\/_astro\/[\w.-]+\.(css|js)/g, "/_astro/ASSET.$1");
/**
 * What `<main>` holds. The tag itself differs by design: the older `Base.astro` sizes it with
 * Tailwind utilities, `KitLayout` with `.ch-main` (`--ch-measure`, RFC-0050 §3).
 */
const mainOf = (html: string) => {
  const start = html.indexOf(">", html.indexOf("<main")) + 1;
  return html.slice(start, html.indexOf("</main>", start));
};
const mainTag = (html: string) => {
  const start = html.indexOf("<main");
  return html.slice(start, html.indexOf(">", start) + 1);
};

describe("cloudhal upgrade --files: the moved site renders as before", () => {
  let tmp: string;
  afterAll(async () => {
    if (tmp) await rm(tmp, { recursive: true, force: true });
  });

  it("builds an edited-route copy (older layout) and a moved copy (kit mode) to the same pages", async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "cloudhal-files-build-"));
    const moved = path.join(tmp, "moved");
    await init({ dir: moved, name: "Moved Site" });
    await snapshot({ projectDir: moved, label: "site", publish: true });
    await useRelease(moved, "0.8.0");
    const edited = path.join(tmp, "edited");
    await cp(moved, edited, { recursive: true });
    for (const dir of [moved, edited]) {
      await symlink(STARTER_NODE_MODULES, path.join(dir, "node_modules"), "dir");
      await doctor({ projectDir: dir, fix: true });
    }
    const route = path.join(edited, ROUTE);
    await writeFile(route, (await readFile(route, "utf8")).replace("---\n", "---\n// mine\n"));

    const kept = await upgradeFiles({ projectDir: edited });
    expect(kept).toMatchObject({ unit: { state: "keep" }, kit: { state: "off" }, remove: [] });
    const theme = await readFile(path.join(moved, "src/theme.ts"), "utf8");
    const r = await upgradeFiles({ projectDir: moved });
    expect(r).toMatchObject({ unit: { state: "migrate" }, kit: { state: "add" }, css: "migrate" });
    expect(await readFile(path.join(moved, "src/theme.ts"), "utf8")).toBe(theme);

    await runBuild(edited);
    const output = await runBuild(moved);
    expect(output, "the build logged an error").not.toMatch(/\[ERROR\]|\bError:/);

    const read = (dir: string, f: string) => readFile(path.join(dir, "dist", f), "utf8");
    const files = await built(edited);
    expect(await built(moved)).toEqual(files);
    const pages = files.filter((f) => f.endsWith(".html"));
    expect(pages).toEqual(expect.arrayContaining(["index.html", "posts/hello-world/index.html"]));
    for (const page of pages) {
      const before = unhashed(await read(edited, page));
      const after = unhashed(await read(moved, page));
      expect(mainOf(after), page).toBe(mainOf(before));
      if (!before.includes('http-equiv="refresh"'))
        expect(mainOf(after).length, page).toBeGreaterThan(100);
    }
    expect(mainTag(await read(edited, "index.html"))).toContain('class="mx-auto max-w-3xl');
    expect(mainTag(await read(moved, "index.html"))).toBe(
      '<main id="main" tabindex="-1" class="ch-main">',
    );
    for (const f of ENDPOINTS) expect(await read(moved, f), f).toBe(await read(edited, f));
    // the article really is the theme's (Article.astro), drawn by the kit route
    expect(await read(moved, "posts/hello-world/index.html")).toContain("<title>Hello, world · ");
    // and the moved site loads the platform CSS in its layer
    expect(await read(moved, "index.html")).toMatch(/\/_astro\/[\w.-]+\.css/);
  });
});
