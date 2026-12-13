/**
 * #413 P0: one table for every first-party module served under `/_cloudhal/` (after UI SDK's
 * size budgets and its html/url sink lint with a reasoned allowlist). Each module has a gzip
 * budget (its size plus about 10 %), and each place it writes HTML, a URL or navigates is listed
 * with the reason it is safe. A new module, a module that grows past its budget, or a new sink
 * fails here until the table says why.
 *
 * RFC-0052: the served names and aliases equal core-ts's `runtime-modules.ts`, which the compat
 * gate pins in the golden file (§4); and a module binds by `data-slot` or `data-ch-*`, never by a
 * new `ch-` class (§3 rule 9): each row lists the class selectors it keeps as fallbacks for pages
 * rendered before RFC-0052, removed in catalog major 2.
 *
 * RFC-0052 §7: `src/client-modules/lock.json` pins each module's version and code hash; every
 * lock entry has a row here and its hash is the served code's, and the registry the dev server
 * and builds serve (`src/client-modules/registry.ts`) lists the same names and aliases.
 */
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { CATALOG_VERSION, catalogMajor } from "@cloudhal/core-ts/surfaces";
import { describe, expect, it } from "vitest";
import { RUNTIME_MODULES } from "../../core-ts/src/surfaces/catalog/runtime-modules.ts";
import { AMBIENT_SCRIPT } from "../src/ambient-client.ts";
import { CAROUSEL_SCRIPT, CAROUSEL_SCRIPT_ALIASES } from "../src/carousel-client.ts";
import { CHART_SCRIPT } from "../src/chart.ts";
import { CHROME_SCRIPT, CHROME_SCRIPT_ALIASES } from "../src/chrome-client.ts";
import { CLIENT_MODULES, clientModule } from "../src/client-modules/registry.ts";
import { EMBED_SCRIPT } from "../src/embed-client.ts";
import { MOTION_SCRIPT, MOTION_SCRIPT_ALIASES } from "../src/motion-client.ts";
import { OVERLAY_SCRIPT, OVERLAY_SCRIPT_ALIASES } from "../src/overlay-client.ts";
import { PREFS_SCRIPT } from "../src/prefs-client.ts";
import { SEARCH_SCRIPT, SEARCH_SCRIPT_ALIASES } from "../src/search-client.ts";
import { SURFACE_SCRIPT, SURFACE_SCRIPT_ALIASES } from "../src/surface-client.ts";

/** What can write markup, load a URL or navigate; each hit needs a reason below. */
const SINKS: Record<string, RegExp> = {
  innerHTML: /\.(?:inner|outer)HTML\s*=|insertAdjacentHTML|document\.write/g,
  "eval or Function": /\beval\s*\(|new Function|setTimeout\(\s*["'`]/g,
  navigation: /location\.(?:assign|replace)\(|location\.href\s*=/g,
  "src or href": /(?<!location)\.(?:src|href)\s*=(?!=)|setAttribute\(\s*["'](?:src|href)["']/g,
};

/** A class selector (`.ch-x`, `dialog.ch-x`, `:not(.ch-x)`) or a class test in a module's code. */
const CLASS_SELECTOR =
  /\.(ch-[a-z0-9_-]+)|(?:classList\.contains|getElementsByClassName)\(\s*["'](ch-[a-z0-9_-]+)/g;
/** The catalog major in which the `ch-` class fallbacks go (RFC-0052 §3 rule 9). */
const FALLBACKS_REMOVED_IN_MAJOR = 2;

interface Row {
  module: { path: string; code: string };
  /** Earlier names served with the same code (`*_SCRIPT_ALIASES`). */
  aliases?: readonly string[];
  /** `ch-` classes the module still selects by, for HTML from before RFC-0052; gone in major 2. */
  fallbacks?: readonly string[];
  /** gzip bytes the module may reach (about 10 % over its size when the row was written). */
  budget: number;
  /** Sink kind → how many uses and why each is safe. Absent kinds must not occur. */
  sinks?: Record<string, { count: number; why: string }>;
}

const MODULES: Record<string, Row> = {
  surface: {
    module: SURFACE_SCRIPT,
    aliases: SURFACE_SCRIPT_ALIASES,
    // 4,550 until surface.14 (RFC-0053 §1: the linear email scanner and the date functions,
    // 4,590 bytes then); 4,800 until surface.16 (#826: the navigate check is safeHref's, 4,782
    // bytes then, 4,806 with CI's zlib).
    budget: 5100,
    fallbacks: ["ch-chart__body"],
    sinks: {
      innerHTML: {
        count: 1,
        why: "a live chart's body is redrawn by chart.js's chartInner, the server's own SVG builder, which escapes every text it writes",
      },
      navigation: {
        count: 1,
        why: "the navigate action goes only where safe() allows, which is safeHref (#826, safe-href-parity.test.ts): web, mail, phone or a site-relative URL as a browser parses it, never another scheme or a protocol-relative one",
      },
    },
  },
  chart: { module: CHART_SCRIPT, budget: 2950 },
  motion: {
    module: MOTION_SCRIPT,
    aliases: MOTION_SCRIPT_ALIASES,
    budget: 3250,
    fallbacks: [
      "ch-ambient",
      "ch-marquee",
      "ch-marquee__track",
      "ch-progress",
      "ch-scrolly",
      "ch-split",
      "ch-step",
      "ch-surface",
      "ch-w",
    ],
  },
  ambient: { module: AMBIENT_SCRIPT, budget: 1980, fallbacks: ["ch-ambient"] },
  chrome: {
    module: CHROME_SCRIPT,
    aliases: CHROME_SCRIPT_ALIASES,
    // RFC-0055 §11 (chrome.3): submenus close on focus-out and Escape, data-open, the bar's
    // active-item variables; RFC-0055's cap is 1.9 KB.
    budget: 1900,
    fallbacks: [
      "ch-header",
      "ch-header__current",
      "ch-header__nav",
      "ch-menu",
      "ch-nav-menu__pop",
      "ch-nav-menu__pop--mega",
    ],
  },
  prefs: { module: PREFS_SCRIPT, budget: 300 },
  overlay: {
    module: OVERLAY_SCRIPT,
    aliases: OVERLAY_SCRIPT_ALIASES,
    budget: 1750,
    fallbacks: [
      "ch-dialog",
      "ch-lightbox__count",
      "ch-lightbox__dialog",
      "ch-lightbox__item",
      "ch-popover",
    ],
  },
  carousel: {
    module: CAROUSEL_SCRIPT,
    aliases: CAROUSEL_SCRIPT_ALIASES,
    budget: 1700,
    fallbacks: ["ch-carousel", "ch-carousel__markers", "ch-carousel__slide", "ch-carousel__track"],
  },
  search: {
    module: SEARCH_SCRIPT,
    aliases: SEARCH_SCRIPT_ALIASES,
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
  // RFC-0052 §6: Tabs in markup 2, built from runtime-src/tabs.ts; binds by data-slot only.
  tabs: { module: clientModule("tabs"), budget: 1500 },
  // Catalog 1.1: a static Slider's shown value and its aria-valuetext, built from
  // runtime-src/slider.ts; binds by data-slot only.
  slider: { module: clientModule("slider"), budget: 330 },
  // Catalog 1.2 (RFC-0055 §10): sort buttons on a Table's sortable headers and the live redraw of
  // its bound rows (table.2, with table-cells.ts bundled in), built from runtime-src/table.ts;
  // binds by data-slot only. RFC-0055's cap is 1.8 KB.
  table: { module: clientModule("table"), aliases: clientModule("table").aliases, budget: 1800 },
  // RFC-0055 §11: the kit's toast region, built from runtime-src/toast.ts and imported by
  // surface.13; binds by data-slot only. RFC-0055's cap is 0.7 KB.
  toast: { module: clientModule("toast"), budget: 700 },
  // RFC-0053 §3 (P7e): a Form's JSON posts, built from runtime-src/form.ts with the comments
  // solver bundled in (the module is its own proof-of-work worker); binds by data-slot only.
  // RFC-0053's cap is 4 KB. form.2 (RFC-0056 §2–§3): the trap, consent and agent answers; the
  // Turnstile widget (#514). 3,089 bytes with both.
  form: {
    module: clientModule("form"),
    aliases: clientModule("form").aliases,
    budget: 3300,
    sinks: {
      navigation: {
        count: 1,
        why: "the Form's data-ch-redirect, drawn from a checked site path and checked again as a same-site path before location.assign",
      },
      "src or href": {
        count: 1,
        why: "a script element's src set to the constant Turnstile URL (challenges.cloudflare.com, render=explicit), only on a Form whose site proves posts with Turnstile, whose route's CSP allows that origin (#514)",
      },
    },
  },
  // RFC-0053 §1 stage C (P8d): a Form's steps, built from runtime-src/stepper.ts; binds by
  // data-slot only (and the root's data-ch-stepper).
  stepper: { module: clientModule("stepper"), budget: 1000 },
  // RFC-0056 §4 (phase C): the read-only WebMCP tool search_site, built from
  // runtime-src/agent-tools.ts; loaded where agents.webmcp is on and search answers; binds by
  // data-ch-agent-tools only and writes nothing into the page. RFC-0056's cap is 1.5 KB.
  "agent-tools": { module: clientModule("agent-tools"), budget: 1500 },
  embed: {
    module: EMBED_SCRIPT,
    budget: 600,
    fallbacks: ["ch-embed__link"],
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
const LOCK = path.resolve(here, "../src/client-modules/lock.json");
/**
 * `chart.1.js` is `chartInner.toString()`, whose text follows the loader: `lock.json` holds its
 * hash under Node's type stripping (`scripts/runtime-modules.ts --check` compares it), vitest's
 * transform prints it differently (`chart.test.ts` pins that one).
 */
const LOADER_DEPENDENT = new Set(["chart"]);
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const nameOf = (p: string) => /^\/_cloudhal\/([a-z-]+)\.\d+\.js$/.exec(p)?.[1];

describe("first-party runtime modules (#413 P0)", () => {
  it("lists every module the package serves under /_cloudhal/", async () => {
    // Hand-written modules name their path in src/*.ts; built ones in the generated index.
    const files = [
      ...(await readdir(SRC)).filter((f) => f.endsWith(".ts")),
      "client-modules/index.generated.ts",
    ];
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

  it("serves the names and aliases core-ts's runtime-modules.ts lists (RFC-0052 §4)", () => {
    const served = Object.fromEntries(
      Object.entries(MODULES).map(([name, row]) => [
        name,
        { path: row.module.path, aliases: [...(row.aliases ?? [])] },
      ]),
    );
    const listed = Object.fromEntries(
      Object.entries(RUNTIME_MODULES).map(([name, m]) => [
        name,
        { path: m.path, aliases: [...m.aliases] },
      ]),
    );
    expect(listed).toEqual(served);
  });

  it("has a row for every lock.json entry, whose hash is the served code's (RFC-0052 §7)", async () => {
    const lock = JSON.parse(await readFile(LOCK, "utf8")) as Record<
      string,
      { version: number; sha256: string; aliases: string[] }
    >;
    expect(Object.keys(lock).sort()).toEqual(Object.keys(MODULES).sort());
    for (const [name, entry] of Object.entries(lock)) {
      const row = MODULES[name] as Row;
      if (!LOADER_DEPENDENT.has(name)) expect(sha256(row.module.code)).toBe(entry.sha256);
      expect(row.module.path).toBe(`/_cloudhal/${name}.${entry.version}.js`);
      expect([...(row.aliases ?? [])]).toEqual(entry.aliases);
    }
  });

  it("serves from the registry exactly the rows, names and aliases core-ts lists", () => {
    const registry = Object.fromEntries(
      CLIENT_MODULES.map((m) => [m.name, { path: m.path, aliases: [...m.aliases], code: m.code }]),
    );
    const rows = Object.fromEntries(
      Object.entries(MODULES).map(([name, row]) => [
        name,
        { path: row.module.path, aliases: [...(row.aliases ?? [])], code: row.module.code },
      ]),
    );
    expect(registry).toEqual(rows);
    const listed = Object.fromEntries(
      Object.entries(RUNTIME_MODULES).map(([name, m]) => [
        name,
        { path: m.path, aliases: [...m.aliases] },
      ]),
    );
    expect(listed).toEqual(
      Object.fromEntries(
        CLIENT_MODULES.map((m) => [m.name, { path: m.path, aliases: [...m.aliases] }]),
      ),
    );
  });

  it.each(Object.entries(MODULES))(
    "selects %s's elements by no ch- class beyond its listed fallbacks (RFC-0052 §3 rule 9)",
    (_, row) => {
      const found = new Set<string>();
      for (const m of row.module.code.matchAll(CLASS_SELECTOR)) found.add((m[1] ?? m[2]) as string);
      expect([...found].sort()).toEqual([...(row.fallbacks ?? [])].sort());
    },
  );

  it("drops the ch- class fallbacks before catalog major 2", () => {
    const listed = Object.values(MODULES).some((row) => row.fallbacks?.length);
    expect(listed && catalogMajor(CATALOG_VERSION) >= FALLBACKS_REMOVED_IN_MAJOR).toBe(false);
  });
});
