/**
 * RFC-0050 §4: until the thin starter ships (phase D), the starter keeps its own copies of the
 * platform CSS, and they stay byte-equal to the package sources in `src/styles/platform/`:
 * - the 16 `features/*.css` files that style package markup (RFC-0049's `PACKAGE_CSS` zone list)
 *   are whole copies;
 * - `theme-<file>.css` holds the package-markup rules of the theme file `features/<file>.css`
 *   (`.ch-hero*`, `.ch-summary`, `.ch-richtext`, footnotes; `.ch-cover`, `.ch-nav-menu`;
 *   `.ch-header-search`, `.ch-search-note`): each of its blank-line-separated runs is a verbatim
 *   run of the theme file, in order;
 * - `remap.css` is the head of `features/tokens.css`: its `@theme inline` block.
 * A fix lands in both places, or this test fails.
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ORDER, REMAP } from "../../../scripts/platform-css/compile.ts";
import { PLATFORM_HOOKS } from "../../cli/src/project-guide/zones.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const SOURCES = path.resolve(here, "../src/styles/platform");
const FEATURES = path.resolve(here, "../../../starters/blog/src/styles/features");

const read = (dir: string, file: string) => readFile(path.join(dir, file), "utf8");
const sources = (await readdir(SOURCES)).filter((f) => f.endsWith(".css")).sort();
const whole = sources.filter((f) => !f.startsWith("theme-") && f !== REMAP);

describe("the starter's copies of the platform CSS", () => {
  it("are the 16 files RFC-0049 lists as styling package markup, plus the theme extracts", () => {
    // the platform zone's feature stylesheets, but tokens.css (its remap is `remap.css`)
    const DIR = "src/styles/features/";
    const names = Object.keys(PLATFORM_HOOKS)
      .filter((p) => p.startsWith(DIR) && p !== `${DIR}tokens.css`)
      .map((p) => p.slice(DIR.length));
    expect(names).toHaveLength(16);
    expect(whole).toEqual(names.sort());
    expect(sources.filter((f) => f.startsWith("theme-"))).toEqual([
      "theme-article.css",
      "theme-prose.css",
      "theme-search.css",
    ]);
    // every source but the remap is compiled, once
    expect([...ORDER].sort()).toEqual(sources.filter((f) => f !== REMAP));
  });

  it.each(whole)("features/%s is byte-equal to the package source", async (file) => {
    expect(await read(FEATURES, file)).toBe(await read(SOURCES, file));
  });

  it.each(["theme-article.css", "theme-prose.css", "theme-search.css"])(
    "%s is runs of the theme file, verbatim and in order",
    async (file) => {
      const theme = await read(FEATURES, file.slice("theme-".length));
      const runs = (await read(SOURCES, file)).split("\n\n");
      let from = 0;
      for (const run of runs) {
        const at = theme.indexOf(run, from);
        expect(at, run.slice(0, 80)).toBeGreaterThanOrEqual(0);
        from = at + run.length;
      }
    },
  );

  it("remap.css is the @theme block that starts features/tokens.css", async () => {
    const remap = await read(SOURCES, REMAP);
    expect(remap).toContain("@theme inline {");
    expect(remap).toContain("--color-zinc-200: var(--ch-color-border);");
    expect((await read(FEATURES, "tokens.css")).startsWith(remap)).toBe(true);
  });
});
