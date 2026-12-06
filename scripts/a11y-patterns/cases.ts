/**
 * RFC-0052 §8's Chrome tier: which gallery cases each pattern checks, the four modes (LTR and RTL
 * × light and dark), the deliberately broken fixtures of the self-test, and the pages, built from
 * the Node tier's gallery (`packages/astro-renderer/test/gallery/`), never written by hand.
 *
 * A page is the case as a site draws it: the platform CSS, the site's colour roles (both schemes,
 * `light-dark()`, as a site in automatic mode), the real modules from the served-module registry
 * (the case's own `<script type="module" src="/_cloudhal/…">`), and `SITE_CSP` from the server.
 */

import { clientModule } from "../../packages/astro-renderer/src/client-modules/registry.ts";
import { kitStrings } from "../../packages/astro-renderer/src/kit-words.ts";
import { searchDialogHtml } from "../../packages/astro-renderer/src/search-dialog.ts";
import {
  type GalleryCase,
  galleryCases,
  renderCase,
  variantSection,
} from "../../packages/astro-renderer/test/gallery/gallery.ts";
import type { MarkupVersion } from "../../packages/core-ts/src/surfaces/catalog/spec.ts";
import { colorRolesCss, expandColorTokens } from "../../packages/core-ts/src/tokens.ts";

export type PatternName =
  | "dialog"
  | "disclosure"
  | "radio-group"
  | "slider"
  | "carousel"
  | "tooltip"
  | "tabs"
  | "switch"
  | "table-sort"
  | "combobox";

export interface PatternCase {
  readonly pattern: PatternName;
  readonly primitive: string;
  /** A gallery variant: `example` or `<prop>=<value>`. */
  readonly variant: string;
  /** Props laid over the variant's, named in the case's label (e.g. a value bound to data). */
  readonly props?: { readonly name: string; readonly values: Record<string, unknown> };
  /** The markup version the case is drawn in (RFC-0052 §6); 1 when left out. */
  readonly markup?: MarkupVersion;
  /**
   * A piece of the kit's chrome instead of a gallery case (RFC-0055 §11): `search` is the search
   * modal from `searchDialogHtml` with a link that opens it, against the server's `/search.json`.
   */
  readonly kit?: "search";
}

/** A Table with sortable columns, sorted by its first (RFC-0055 §10). */
const SORTABLE = {
  name: "sortable",
  values: {
    columns: [
      { field: "name", label: "Plan", sortable: true },
      {
        field: "price",
        label: "Price",
        align: "end",
        format: "currency",
        currency: "USD",
        sortable: true,
      },
    ],
    sort: { field: "name", order: "ascending" },
  },
};

/** The kit's search modal (RFC-0055 §11), not a gallery case. */
const SEARCH: PatternCase = {
  pattern: "combobox",
  primitive: "SearchDialog",
  variant: "kit",
  kit: "search",
};

/** Each pattern on the primitives that implement it. */
export const PATTERN_CASES: readonly PatternCase[] = [
  { pattern: "dialog", primitive: "Dialog", variant: "example" },
  { pattern: "dialog", primitive: "Drawer", variant: "example" },
  { pattern: "disclosure", primitive: "Disclosure", variant: "example" },
  { pattern: "radio-group", primitive: "RadioGroup", variant: "example" },
  { pattern: "radio-group", primitive: "RadioGroup", variant: "variant=list" },
  // Static (a literal value): the slider module moves its shown value (catalog 1.1, #413 P2d).
  { pattern: "slider", primitive: "Slider", variant: "example" },
  // Bound to data: the interaction runtime keeps the shown value in step.
  {
    pattern: "slider",
    primitive: "Slider",
    variant: "example",
    props: { name: "bound", values: { min: 1, max: 100, value: { path: "/weight" } } },
  },
  // One slide in view, so previous, next and the slides' arrows always have somewhere to go.
  { pattern: "carousel", primitive: "Carousel", variant: "variant=hero" },
  { pattern: "tooltip", primitive: "Tooltip", variant: "example" },
  // Markup 2 only: markup 1 draws Tabs as radios, which the radio-group pattern covers. Named, as a
  // tablist should be (the example leaves `label` out).
  {
    pattern: "tabs",
    primitive: "Tabs",
    variant: "example",
    props: { name: "named", values: { label: "Plans" } },
    markup: 2,
  },
  // RFC-0055 §8: a native checkbox with role switch, bound so the surface is live.
  { pattern: "switch", primitive: "Switch", variant: "example" },
  // RFC-0055 §10: sortable columns, sorted by the first; table.1.js draws the header buttons.
  { pattern: "table-sort", primitive: "Table", variant: "example", props: SORTABLE },
  // RFC-0055 §11: the kit's search modal, a combobox with a listbox popup (search.2.js).
  SEARCH,
];

export interface Mode {
  readonly locale: "en" | "ar";
  readonly dir: "ltr" | "rtl";
  readonly scheme: "light" | "dark";
}

export const MODES: readonly Mode[] = [
  { locale: "en", dir: "ltr", scheme: "light" },
  { locale: "en", dir: "ltr", scheme: "dark" },
  { locale: "ar", dir: "rtl", scheme: "light" },
  { locale: "ar", dir: "rtl", scheme: "dark" },
];

export const modeName = (m: Mode): string => `${m.dir} ${m.scheme}`;

/** A pattern case's name in logs and the summary. */
export const caseName = (pc: PatternCase): string =>
  `${pc.primitive} ${pc.variant}${pc.props ? ` ${pc.props.name}` : ""}${pc.markup === 2 ? " m2" : ""}`;

/**
 * A fixture that breaks one pattern on purpose, with a script served from 'self' (so the site's
 * CSP allows it) that runs after the page's modules. Its pattern must report a problem.
 */
export interface BrokenFixture {
  readonly name: string;
  readonly breaks: string;
  readonly at: PatternCase;
  readonly script: string;
}

export const BROKEN: readonly BrokenFixture[] = [
  {
    name: "dialog-focus-lost",
    breaks: "a dialog whose close doesn't return focus to its trigger",
    at: { pattern: "dialog", primitive: "Dialog", variant: "example" },
    script: `for (const d of document.querySelectorAll("dialog")) d.addEventListener("close", () => document.getElementById("a11y-start")?.focus());\n`,
  },
  {
    name: "radio-arrows-dead",
    breaks: "a radio group whose arrows don't move focus",
    at: { pattern: "radio-group", primitive: "RadioGroup", variant: "example" },
    script: `document.addEventListener("keydown", (e) => { if (e.key.startsWith("Arrow") && e.target instanceof HTMLInputElement && e.target.type === "radio") e.preventDefault(); }, true);\n`,
  },
  {
    name: "tabs-focus-stuck",
    breaks: "a tabs module that doesn't move focus",
    at: {
      pattern: "tabs",
      primitive: "Tabs",
      variant: "example",
      props: { name: "named", values: { label: "Plans" } },
      markup: 2,
    },
    // Swallows the keys before the tabs module's own listener on the list sees them.
    script: `document.addEventListener("keydown", (e) => { if (/^(Arrow|Home$|End$)/.test(e.key) && e.target instanceof Element && e.target.getAttribute("role") === "tab") e.stopImmediatePropagation(); }, true);\n`,
  },
  {
    name: "switch-stuck",
    breaks: "a switch that Space doesn't flip",
    at: { pattern: "switch", primitive: "Switch", variant: "example" },
    // A cancelled click puts a checkbox back as it was.
    script: `document.addEventListener("click", (e) => { if (e.target instanceof Element && e.target.getAttribute("role") === "switch") e.preventDefault(); }, true);\n`,
  },
  {
    name: "combobox-arrows-dead",
    breaks: "a combobox whose arrows don't move the active option",
    at: SEARCH,
    // Swallows the arrows before the search module's own listener on the field sees them.
    script: `document.addEventListener("keydown", (e) => { if (/^Arrow(Up|Down)$/.test(e.key) && e.target instanceof Element && e.target.getAttribute("role") === "combobox") e.stopImmediatePropagation(); }, true);\n`,
  },
  {
    name: "table-sort-dead",
    breaks: "sort buttons that don't sort",
    at: { pattern: "table-sort", primitive: "Table", variant: "example", props: SORTABLE },
    // Stops the click on its way down, before the button's own listener sees it.
    script: `document.addEventListener("click", (e) => { if (e.target instanceof Element && e.target.closest('[data-slot="table-sort"]')) e.stopPropagation(); }, true);\n`,
  },
];

/** The gallery case of a pattern case in one locale, in its markup version (1 when left out). */
export function galleryCase(pc: PatternCase, locale: Mode["locale"]): GalleryCase {
  const c = galleryCases().find(
    (g) =>
      g.spec.name === pc.primitive &&
      g.variant.name === pc.variant &&
      g.locale === locale &&
      g.markup === (pc.markup ?? 1),
  );
  if (!c) throw new Error(`the gallery has no ${pc.primitive} ${pc.variant} in ${locale}`);
  if (!pc.props) return c;
  const variant = {
    ...c.variant,
    name: `${c.variant.name} ${pc.props.name}`,
    props: { ...c.variant.props, ...pc.props.values },
  };
  return {
    ...c,
    variant,
    section: variantSection(c.spec, variant),
    label: `${c.label} ${pc.props.name}`,
  };
}

/** The site's colour roles for both schemes, as a site in automatic mode serves them. */
export function siteCss(): string {
  const roles = colorRolesCss(expandColorTokens({ seed: "#2557d6", mode: "auto" }));
  return `:root{${roles}}\n.ch-body{margin:0;padding:24px;background:var(--ch-color-surface);color:var(--ch-color-text);font:16px/1.5 system-ui,sans-serif}\n#a11y-root{margin-block:16px}\n`;
}

const escapeHtml = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/** One page: the case inside `#a11y-root`, after the harness's focus start, with no inline script. */
export function pageHtml(
  c: GalleryCase,
  dir: Mode["dir"],
  scripts: readonly string[] = [],
): string {
  return [
    "<!doctype html>",
    `<html lang="${c.locale}" dir="${dir}" data-ch-mode="auto" data-ch-motion="standard">`,
    `<head><meta charset="utf-8"><title>${escapeHtml(c.label)}</title>`,
    '<link rel="stylesheet" href="/_cloudhal/platform.css"><link rel="stylesheet" href="/a11y/site.css"></head>',
    '<body class="ch-body"><main>',
    '<button type="button" id="a11y-start">start</button>',
    `<div id="a11y-root">${renderCase(c)}</div>`,
    "</main>",
    ...scripts.map((src) => `<script type="module" src="${escapeHtml(src)}"></script>`),
    "</body></html>",
  ].join("\n");
}

/**
 * The kit's search modal as a site draws it (RFC-0055 §11): a link that opens it, the modal from
 * `searchDialogHtml` in the page's language, and the search module from the registry.
 */
export function searchPageHtml(
  locale: Mode["locale"],
  dir: Mode["dir"],
  scripts: readonly string[] = [],
): string {
  const k = kitStrings(locale);
  return [
    "<!doctype html>",
    `<html lang="${locale}" dir="${dir}" data-ch-mode="auto" data-ch-motion="standard">`,
    `<head><meta charset="utf-8"><title>SearchDialog kit</title>`,
    '<link rel="stylesheet" href="/_cloudhal/platform.css"><link rel="stylesheet" href="/a11y/site.css"></head>',
    '<body class="ch-body"><main>',
    '<button type="button" id="a11y-start">start</button>',
    `<div id="a11y-root"><a href="/search" id="a11y-search" data-ch-search-open>${escapeHtml(k.search)}</a>`,
    searchDialogHtml({
      label: k.searchLabel,
      placeholder: k.searchPlaceholder,
      words: k.searchModal,
    }),
    "</div></main>",
    ...[clientModule("search").path, ...scripts].map(
      (src) => `<script type="module" src="${escapeHtml(src)}"></script>`,
    ),
    "</body></html>",
  ].join("\n");
}

/** A case's page: the kit piece it names, else its gallery case. */
function casePage(pc: PatternCase, mode: Mode, scripts: readonly string[]): string {
  if (pc.kit === "search") return searchPageHtml(mode.locale, mode.dir, scripts);
  return pageHtml(galleryCase(pc, mode.locale), mode.dir, scripts);
}

const slug = (pc: PatternCase) =>
  `${pc.primitive}-${pc.variant}${pc.props ? `-${pc.props.name}` : ""}${pc.markup === 2 ? "-m2" : ""}`
    .toLowerCase()
    .replaceAll("=", "-")
    .replaceAll(" ", "-");

/** A page to check: its path on the local server, what it checks, and how to show it. */
export interface PlannedPage {
  readonly path: string;
  readonly html: string;
  readonly pc: PatternCase;
  readonly mode: Mode;
  readonly broken?: BrokenFixture;
}

/** Every page of a run: each pattern case in each mode, then each broken fixture in LTR light. */
export function plan(): { pages: PlannedPage[]; scripts: Map<string, string> } {
  const pages: PlannedPage[] = [];
  const html = new Map<string, string>();
  const pageFor = (pc: PatternCase, mode: Mode, extra: readonly string[] = [], key = slug(pc)) => {
    const path = `/p/${key}.${mode.locale}.html`;
    if (!html.has(path)) html.set(path, casePage(pc, mode, extra));
    return { path, html: html.get(path) as string };
  };
  for (const pc of PATTERN_CASES)
    for (const mode of MODES) pages.push({ ...pageFor(pc, mode), pc, mode });
  const scripts = new Map<string, string>();
  const ltr = MODES[0] as Mode;
  for (const b of BROKEN) {
    const src = `/a11y/fixtures/${b.name}.js`;
    scripts.set(src, b.script);
    pages.push({
      ...pageFor(b.at, ltr, [src], `broken-${b.name}`),
      pc: b.at,
      mode: ltr,
      broken: b,
    });
  }
  return { pages, scripts };
}
