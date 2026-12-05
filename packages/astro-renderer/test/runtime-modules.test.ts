/**
 * #413 P0: one table for every first-party module served under `/_cloudhal/` (after UI SDK's
 * size budgets and its html/url sink lint with a reasoned allowlist). Each module has a gzip
 * budget (its size plus about 10 %), and each place it writes HTML, a URL or navigates is listed
 * with the reason it is safe. A new module, a module that grows past its budget, or a new sink
 * fails here until the table says why.
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { AMBIENT_SCRIPT } from "../src/ambient-client.ts";
import { CAROUSEL_SCRIPT } from "../src/carousel-client.ts";
import { CHART_SCRIPT } from "../src/chart.ts";
import { CHROME_SCRIPT } from "../src/chrome-client.ts";
import { EMBED_SCRIPT } from "../src/embed-client.ts";
import { MOTION_SCRIPT } from "../src/motion-client.ts";
import { OVERLAY_SCRIPT } from "../src/overlay-client.ts";
import { PREFS_SCRIPT } from "../src/prefs-client.ts";
import { SEARCH_SCRIPT } from "../src/search-client.ts";
import { SURFACE_SCRIPT } from "../src/surface-client.ts";

/** What can write markup, load a URL or navigate; each hit needs a reason below. */
const SINKS: Record<string, RegExp> = {
  innerHTML: /\.(?:inner|outer)HTML\s*=|insertAdjacentHTML|document\.write/g,
  "eval or Function": /\beval\s*\(|new Function|setTimeout\(\s*["'`]/g,
  navigation: /location\.(?:assign|replace)\(|location\.href\s*=/g,
  "src or href": /(?<!location)\.(?:src|href)\s*=(?!=)|setAttribute\(\s*["'](?:src|href)["']/g,
};

interface Row {
  module: { path: string; code: string };
  /** gzip bytes the module may reach (about 10 % over its size when the row was written). */
  budget: number;
  /** Sink kind → how many uses and why each is safe. Absent kinds must not occur. */
  sinks?: Record<string, { count: number; why: string }>;
}

const MODULES: Record<string, Row> = {
  surface: {
    module: SURFACE_SCRIPT,
    budget: 4550,
    sinks: {
      innerHTML: {
        count: 1,
        why: "a live chart's body is redrawn by chart.js's chartInner, the server's own SVG builder, which escapes every text it writes",
      },
      navigation: {
        count: 1,
        why: "the navigate action goes only where safe() allows: a site path, a #fragment or https, with no spaces or quotes",
      },
    },
  },
  chart: { module: CHART_SCRIPT, budget: 2950 },
  motion: { module: MOTION_SCRIPT, budget: 3150 },
  ambient: { module: AMBIENT_SCRIPT, budget: 1980 },
  chrome: { module: CHROME_SCRIPT, budget: 1700 },
  prefs: { module: PREFS_SCRIPT, budget: 300 },
  overlay: { module: OVERLAY_SCRIPT, budget: 1750 },
  carousel: { module: CAROUSEL_SCRIPT, budget: 1700 },
  search: {
    module: SEARCH_SCRIPT,
    budget: 2900,
    sinks: {
      innerHTML: {
        count: 1,
        why: "a hit's snippet comes from the site's own search endpoint, which escapes the text and adds only <mark>",
      },
      navigation: {
        count: 1,
        why: "the search page of this site with the query encoded by encodeURIComponent",
      },
      "src or href": {
        count: 2,
        why: "result and note links are same-site paths from the site's own search endpoint",
      },
    },
  },
  embed: {
    module: EMBED_SCRIPT,
    budget: 600,
    sinks: {
      "src or href": {
        count: 1,
        why: "a youtube-nocookie or Vimeo player URL that passes the module's own allowlist pattern (ok), plus autoplay",
      },
    },
  },
};

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(here, "../src");
const nameOf = (p: string) => /^\/_cloudhal\/([a-z-]+)\.\d+\.js$/.exec(p)?.[1];

describe("first-party runtime modules (#413 P0)", () => {
  it("lists every module the package serves under /_cloudhal/", async () => {
    const files = (await readdir(SRC)).filter((f) => f.endsWith(".ts"));
    const served = new Set<string>();
    for (const f of files) {
      const text = await readFile(path.join(SRC, f), "utf8");
      for (const m of text.matchAll(/path: "(\/_cloudhal\/[a-z-]+\.\d+\.js)"/g))
        served.add(nameOf(m[1] as string) as string);
    }
    expect([...served].sort()).toEqual(Object.keys(MODULES).sort());
    for (const [name, row] of Object.entries(MODULES)) expect(nameOf(row.module.path)).toBe(name);
  });

  it.each(Object.entries(MODULES))("keeps %s within its gzip budget", (_, row) => {
    expect(gzipSync(row.module.code).length).toBeLessThanOrEqual(row.budget);
  });

  it.each(Object.entries(MODULES))("uses only the sinks %s's row explains", (_, row) => {
    for (const [kind, re] of Object.entries(SINKS)) {
      const hits = row.module.code.match(re)?.length ?? 0;
      const allowed = row.sinks?.[kind];
      expect({ kind, hits }).toEqual({ kind, hits: allowed?.count ?? 0 });
      if (allowed) expect(allowed.why.length).toBeGreaterThan(20);
    }
  });
});
