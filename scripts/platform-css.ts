/**
 * Writes packages/astro-renderer/src/styles/platform.css (RFC-0050 §4): the platform rules for
 * the markup and scripts of `@cloudhal/astro-renderer`, precompiled with Tailwind 4.3 into the
 * nested layer `components.cloudhal`, which `cloudhal()` injects into every page. The sources are
 * `packages/astro-renderer/src/styles/platform/*.css`; until the thin starter ships (phase D) the
 * starter keeps its copies, byte-equal (packages/astro-renderer/test/platform-css-sources.test.ts).
 * How it compiles: scripts/platform-css/compile.ts.
 *
 *   node scripts/platform-css.ts          # rewrite the file
 *   node scripts/platform-css.ts --check  # fail if it is stale (CI, pnpm check)
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { compilePlatformCss, OUT, ROOT } from "./platform-css/compile.ts";

if (import.meta.url === `file://${process.argv[1]}`) {
  const css = await compilePlatformCss();
  if (process.argv.includes("--check")) {
    const current = await readFile(OUT, "utf8").catch(() => "");
    if (current !== css) {
      console.error(`${path.relative(ROOT, OUT)} is stale: run node scripts/platform-css.ts`);
      process.exit(1);
    }
  } else {
    await writeFile(OUT, css);
    console.log(`wrote ${path.relative(ROOT, OUT)} (${Buffer.byteLength(css)} bytes)`);
  }
}
