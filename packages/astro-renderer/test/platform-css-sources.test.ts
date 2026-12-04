/**
 * RFC-0050 §4 and phase D: the platform CSS lives in the package only. Its sources in
 * `src/styles/platform/` are
 * - the 16 stylesheets that style package markup (RFC-0049's `PACKAGE_CSS` zone list), which older
 *   starters shipped as `src/styles/features/<name>.css`;
 * - `theme-<file>.css`, the package-markup rules older starters kept in their theme file
 *   `features/<file>.css` (`.ch-hero*`, `.ch-summary`, `.ch-richtext`, footnotes; `.ch-cover`,
 *   `.ch-nav-menu`; `.ch-header-search`, `.ch-search-note`);
 * - `remap.css`, the package-owned colour remap, which `tokens.css` (the thin starter's
 *   `@cloudhal/astro-renderer/styles/tokens.css` import, RFC-0050 decision 2) imports too.
 * The thin starter keeps no copy of any of them: `platform.css` is its only platform CSS.
 */
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ORDER, REMAP } from "../../../scripts/platform-css/compile.ts";
import { PLATFORM_HOOKS } from "../../cli/src/project-guide/zones.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const SOURCES = path.resolve(here, "../src/styles/platform");
const TOKENS = path.resolve(here, "../src/styles/tokens.css");
const STARTER = path.resolve(here, "../../../starters/blog");
const FEATURES = path.join(STARTER, "src/styles/features");

const read = (dir: string, file: string) => readFile(path.join(dir, file), "utf8");
const sources = (await readdir(SOURCES)).filter((f) => f.endsWith(".css")).sort();
const whole = sources.filter((f) => !f.startsWith("theme-") && f !== REMAP);
const EXTRACTS = ["theme-article.css", "theme-prose.css", "theme-search.css"];

describe("the platform CSS sources", () => {
  it("are the 16 files RFC-0049 lists as styling package markup, plus the theme extracts", () => {
    // the platform zone's feature stylesheets, but tokens.css (its remap is `remap.css`)
    const DIR = "src/styles/features/";
    const names = Object.keys(PLATFORM_HOOKS)
      .filter((p) => p.startsWith(DIR) && p !== `${DIR}tokens.css`)
      .map((p) => p.slice(DIR.length));
    expect(names).toHaveLength(16);
    expect(whole).toEqual(names.sort());
    expect(sources.filter((f) => f.startsWith("theme-"))).toEqual(EXTRACTS);
    // every source but the remap is compiled, once
    expect([...ORDER].sort()).toEqual(sources.filter((f) => f !== REMAP));
  });

  it("tokens.css imports the remap, and is exported for themes", async () => {
    const tokens = await readFile(TOKENS, "utf8");
    expect(tokens).toContain(`@import "./platform/${REMAP}";`);
    expect(tokens).toContain(".ch-richtext a:not(.ch-button)");
    expect(await read(SOURCES, REMAP)).toContain("--color-zinc-200: var(--ch-color-border);");
    const pkg = JSON.parse(await readFile(path.resolve(here, "../package.json"), "utf8"));
    expect(pkg.exports["./styles/tokens.css"]).toBe("./src/styles/tokens.css");
  });
});

describe("the thin starter (RFC-0050 phase D)", () => {
  it("ships no copy of a platform stylesheet: only its theme files", async () => {
    expect((await readdir(FEATURES)).sort()).toEqual(["article.css", "prose.css", "search.css"]);
    for (const p of Object.keys(PLATFORM_HOOKS).filter((p) => p.startsWith("src/styles/features/")))
      expect(existsSync(path.join(STARTER, p)), p).toBe(false);
  });

  it.each(EXTRACTS)(
    "keeps none of the package-markup rules of %s in its theme file",
    async (file) => {
      const theme = await read(FEATURES, file.slice("theme-".length));
      for (const run of (await read(SOURCES, file)).split("\n\n")) {
        // each rule of the extract: its selector line
        for (const selector of run.split("\n").filter((l) => l.endsWith(" {")))
          expect(
            theme.includes(`\n${selector}\n`) || theme.startsWith(`${selector}\n`),
            selector,
          ).toBe(false);
      }
    },
  );

  it("takes the tokens from the package, its own CSS after them", async () => {
    const global = await read(path.join(STARTER, "src/styles"), "global.css");
    const imports = global
      .split("\n")
      .filter((l) => l.startsWith("@import"))
      .map((l) => l.slice("@import ".length, l.indexOf(";")));
    expect(imports).toEqual([
      '"tailwindcss" source("..")',
      '"./fonts.css"',
      '"./font-fallbacks.css"',
      '"@cloudhal/astro-renderer/styles/tokens.css"',
      '"./features/prose.css"',
      '"./features/article.css"',
      '"./features/search.css"',
      '"./site.css"',
    ]);
  });
});
