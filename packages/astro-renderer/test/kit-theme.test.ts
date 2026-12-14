/**
 * RFC-0050 §6–7 (phase D1): the theme hooks as kit mode reads them. Templates get exactly the
 * props a released starter's catch-all route passes them, plus `view` (invariant 4); the data hooks come
 * from the data files first, then `theme.ts`'s named exports; `defineTheme` is optional; the status
 * hook reads the default export first; `markup` (RFC-0052 §6) is 1 or 2, 1 when left out;
 * `head`/`bodyEnd` keep bundled scripts only; a theme block
 * that declares `overlaysHeader` carries the transparent header when the view has the theme's
 * block types.
 */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Site } from "@cloudhal/core-contracts";
import { seedStarterSite } from "@cloudhal/core-ts";
import { BUILT_IN_BLOCK_TYPES } from "@cloudhal/core-ts/blocks";
import { type LocalStore, openLocalStore } from "@cloudhal/core-ts/local";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { en } from "../src/kit-strings/en.ts";
import { resetSource } from "../src/runtime.ts";
import { themeStatusHook } from "../src/status-hook.ts";
import { attributeOf, bundledScriptsOnly, withoutStyleElements } from "../src/view/hooks.ts";
import { defineTheme, loadView, type ThemeView, type ViewStrings } from "../src/view/index.ts";
import { pageParts } from "../src/view/templates.ts";
import {
  dataHook,
  hookOf,
  kitTheme,
  kitViewOptions,
  ROUTE_TEMPLATES_KEY,
} from "../src/view/theme.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
/**
 * A released starter's catch-all route (0.8.0, frozen in packages/cli/test/fixtures): the props it
 * passes its templates are the ones the last old-layout route passed too, and the kit keeps them.
 */
const STARTER_ROUTE = path.resolve(
  here,
  "../../cli/test/fixtures/theme-v0.8.0/src/pages/[...path].astro",
);
const KIT_ROUTE = path.resolve(here, "../src/routes/page.astro");

const words = (locale: string): ViewStrings =>
  Object.fromEntries(
    [...Object.keys(en), "notFoundTitle", "yes", "no", "breadcrumb", "home", "related"]
      .filter((k) => k !== "searchModal")
      .map((k) => [k, `${k}:${locale}`]),
  ) as unknown as ViewStrings;

let dir: string;
let local: LocalStore;
let site: Site;

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "cloudhal-kit-theme-"));
  local = await openLocalStore(dir);
  site = await seedStarterSite(local.store, { name: "Kit", slug: "kit" });
  resetSource();
});

afterAll(async () => {
  resetSource();
  await local.close();
  await rm(dir, { recursive: true, force: true });
});

function astro(url: string) {
  const u = new URL(url, "https://kit.example");
  return {
    params: { path: u.pathname === "/" ? undefined : u.pathname.slice(1) },
    url: u,
    request: new Request(u),
    response: { status: undefined as number | undefined, headers: new Headers() },
    locals: {} as Record<string, unknown>,
  };
}

const data = () => ({
  strings: words,
  ARCHIVE_PAGE_SIZE: 20,
  NAV_CATEGORIES: true,
  RELATED_POSTS: 3,
});

async function view(url: string, extra: Record<string, unknown> = {}): Promise<ThemeView> {
  const options = kitViewOptions({ dataDir: dir, siteId: site.id }, { ...data(), ...extra });
  const v = await loadView(astro(url), options);
  if (v instanceof Response) throw new Error(`expected a view, got ${v.status}`);
  return v;
}

/** The attribute names the starter's route passes the `n`th `<Tag …>` (today's props). */
async function starterProps(tag: string, n = 0): Promise<string[]> {
  const route = await readFile(STARTER_ROUTE, "utf8");
  let at = -1;
  for (let i = 0; i <= n; i++) at = route.indexOf(`<${tag}`, at + 1);
  if (at < 0) throw new Error(`no <${tag}> in the starter's route`);
  const element = route.slice(at, route.indexOf("/>", at));
  return [...element.matchAll(/\s([A-Za-z]+)=[{"]/g)].map((m) => m[1] as string).sort();
}

const theme = { components: { contentList: "LatestPosts" }, blocks: { testimonial: "T" } };
const keys = (o: object | undefined) => Object.keys(o ?? {}).sort();
const plusView = (names: string[]) => [...names, "view"].sort();

describe("templates get today's props plus view (invariant 4)", () => {
  it("an entry: breadcrumbs, the entry, its terms, related posts, then comments", async () => {
    const v = await view("/posts/hello-world");
    const parts = pageParts(v, theme, undefined);
    expect(keys(parts.breadcrumbs)).toEqual(plusView(await starterProps("Breadcrumbs")));
    expect(keys(parts.entry)).toEqual(plusView(await starterProps("Article")));
    expect(keys(parts.postTerms)).toEqual(plusView(await starterProps("PostTerms")));
    expect(keys(parts.relatedPosts)).toEqual(plusView(await starterProps("RelatedPosts")));
    expect(keys(parts.comments)).toEqual(await starterProps("Comments"));
    expect(parts.entry).toMatchObject({ entry: v.route.kind === "entry" && v.route.entry });
    expect(parts.entry?.view).toBe(v);
    // RFC-0055 §3: the route's trail, home named with the kit word, the entry at its own path
    expect(parts.breadcrumbs?.items.at(0)).toEqual({ name: "breadcrumbHome:en", href: "/" });
    expect(parts.breadcrumbs?.items.at(-1)).toEqual({
      name: "Hello, world",
      href: "/posts/hello-world",
    });
    expect(parts.breadcrumbs?.items).toEqual(
      v.trail.map((t, i) => (i === 0 ? { ...t, name: "breadcrumbHome:en" } : t)),
    );
    expect(parts.relatedPosts).toMatchObject({ title: "related:en", locale: "en" });
    expect(parts.sections ?? parts.archive ?? parts.search ?? parts.notFound).toBeUndefined();
  });

  it("a page: the package's Sections with the theme's components and blocks", async () => {
    const v = await view("/");
    const parts = pageParts(v, theme, BUILT_IN_BLOCK_TYPES);
    expect(keys(parts.sections)).toEqual(await starterProps("Sections", 1));
    expect(parts.sections).toMatchObject({ components: theme.components, blocks: theme.blocks });
    expect(parts.sections?.blockTypes).toBe(BUILT_IN_BLOCK_TYPES);
    expect(parts.entry ?? parts.notFound).toBeUndefined();
  });

  it("an archive, a search, a miss", async () => {
    const archive = pageParts(await view("/category/news"), theme, undefined);
    expect(keys(archive.archive)).toEqual(plusView(await starterProps("Archive")));
    const search = pageParts(await view("/search?q=hello"), theme, undefined);
    expect(keys(search.search)).toEqual(plusView(await starterProps("Search")));
    const miss = pageParts(await view("/nothing-here"), theme, undefined);
    expect(keys(miss.notFound)).toEqual(plusView(await starterProps("NotFound")));
    expect(miss.menu).toBeUndefined();
  });

  it("the /menu page is the kit's own MenuPanel, never the theme's not-found", async () => {
    const parts = pageParts(await view("/menu"), theme, undefined);
    expect(parts.notFound).toBeUndefined();
    expect(parts.menu?.title).toBe("menu:en");
    // the package's own panel (the old layout's route drew a copy of it): every prop it declares
    const panel = await readFile(path.resolve(here, "../src/components/MenuPanel.astro"), "utf8");
    const declared = panel.slice(panel.indexOf("interface Props {"), panel.indexOf("\n}\n"));
    const props = [...declared.matchAll(/^ {2}([A-Za-z]+)\??:/gm)].map((m) => m[1] as string);
    expect(keys(parts.menu?.panel)).toEqual(props.sort());
  });

  it("the kit route draws the parts in the RFC's order", async () => {
    const route = await readFile(KIT_ROUTE, "utf8");
    const order = [
      "<Sections {...parts.footerRegion}",
      "<MenuPanel {...menu.panel}",
      "<Breadcrumbs {...parts.breadcrumbs}",
      "<Sections {...parts.sections}",
      "<Entry {...parts.entry}",
      "<PostTerms {...parts.postTerms}",
      "<RelatedPosts {...parts.relatedPosts}",
      "<Comments {...parts.comments}",
      "<Archive {...parts.archive}",
      "<Search {...parts.search}",
      "<NotFound {...parts.notFound}",
    ].map((s) => route.indexOf(s));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});

describe("data hooks: the data files first, then theme.ts's named exports", () => {
  const config = { siteId: "site_x", dataDir: "/x" };

  it("prefers settings.ts over theme.ts and falls back to theme.ts", () => {
    const options = kitViewOptions(
      config,
      { strings: words, ARCHIVE_PAGE_SIZE: 5, NAV_CATEGORIES: false },
      { ARCHIVE_PAGE_SIZE: 50, NAV_CATEGORIES: true, RELATED_POSTS: 7 },
    );
    expect(options).toMatchObject({
      ARCHIVE_PAGE_SIZE: 5,
      NAV_CATEGORIES: false,
      RELATED_POSTS: 7,
    });
    expect("collectionIndex" in options).toBe(false);
    expect(hookOf("RELATED_POSTS", {}, { RELATED_POSTS: 2 })).toBe(2);
  });

  it("reads today's theme.ts alone (strings among its named exports)", () => {
    const options = kitViewOptions(config, {}, { strings: words, ARCHIVE_PAGE_SIZE: 12 });
    expect(options.strings).toBe(words);
    expect(options.ARCHIVE_PAGE_SIZE).toBe(12);
  });

  it("needs strings", () => {
    expect(() => kitViewOptions(config, {}, {})).toThrow("exports no `strings(locale, overrides)`");
  });

  it("an endpoint loads theme.ts only for a hook the data files lack", async () => {
    let loads = 0;
    const loadTheme = async () => {
      loads++;
      return { ARCHIVE_PAGE_SIZE: 9 };
    };
    expect(await dataHook("ARCHIVE_PAGE_SIZE", { ARCHIVE_PAGE_SIZE: 4 }, loadTheme)).toBe(4);
    expect(loads).toBe(0);
    expect(await dataHook("ARCHIVE_PAGE_SIZE", {}, loadTheme)).toBe(9);
    expect(loads).toBe(1);
  });
});

describe("defineTheme and the theme module", () => {
  const T = () => null;

  it("returns its argument and refuses names it does not know", () => {
    const def = { templates: { entry: T }, components: {}, blocks: {} };
    expect(defineTheme(def)).toBe(def);
    expect(() => defineTheme({ template: {} } as never)).toThrow("defineTheme: unknown template");
    expect(() => defineTheme({ templates: { article: T } } as never)).toThrow(
      "unknown templates.article",
    );
  });

  it("reads the default export first, else today's named exports", () => {
    const named = { components: { hero: T }, blocks: { b: T }, templates: { search: T } };
    expect(kitTheme(named)).toMatchObject(named);
    const both = { ...named, default: defineTheme({ templates: { entry: T }, head: T }) };
    expect(kitTheme(both)).toMatchObject({
      templates: { entry: T },
      components: { hero: T },
      head: T,
    });
    expect(kitTheme({})).toMatchObject({ templates: {}, components: {}, blocks: {} });
  });

  it("falls back to an older starter route's templates only when the theme names none", () => {
    const route = { [ROUTE_TEMPLATES_KEY]: { entry: T, archive: T } };
    expect(kitTheme(route).templates).toEqual({ entry: T, archive: T });
    expect(kitTheme({ ...route, templates: { search: T } }).templates).toEqual({ search: T });
    const def = defineTheme({ templates: { notFound: T } });
    expect(kitTheme({ ...route, default: def }).templates).toEqual({ notFound: T });
  });

  it("markup (RFC-0052 §6): 1 or 2, the default export's first, else the named export, else 1", () => {
    expect(defineTheme({ markup: 2 }).markup).toBe(2);
    expect(() => defineTheme({ markup: 3 } as never)).toThrow(
      "defineTheme: markup must be 1 or 2 (RFC-0052 §6), not 3",
    );
    expect(() => defineTheme({ markup: "2" } as never)).toThrow('not "2"');
    expect(kitTheme({}).markup).toBe(1);
    expect(kitTheme({ markup: 2 }).markup).toBe(2);
    expect(kitTheme({ markup: 2, default: defineTheme({ markup: 1 }) }).markup).toBe(1);
    expect(kitTheme({ markup: 1, default: defineTheme({}) }).markup).toBe(1);
    expect(() => kitTheme({ markup: 0 })).toThrow("src/theme.ts: markup must be 1 or 2");
  });

  it("the status pages read defineTheme's statusPage before the named export", async () => {
    const own = () => "<p>default</p>";
    const named = () => "<p>named</p>";
    expect(await themeStatusHook(async () => ({ default: { statusPage: own } }))()).toBe(own);
    expect(
      await themeStatusHook(async () => ({ default: { statusPage: own }, statusPage: named }))(),
    ).toBe(own);
    expect(await themeStatusHook(async () => ({ default: {}, statusPage: named }))()).toBe(named);
    expect(await themeStatusHook(async () => ({ default: null }))()).toBeUndefined();
  });
});

describe("head and bodyEnd: bundled scripts only", () => {
  it("keeps bundled scripts and data blocks, drops inline code", () => {
    const html = [
      '<meta name="x" content="y">',
      '<script type="module" src="/_astro/hook.Ab12Cd34.js"></script>',
      "<script>alert(1)</script>",
      '<script type="application/ld+json">{"@type":"Thing"}</script>',
      "<SCRIPT type='module'>import('/x.js')</SCRIPT >",
      '<script data-x=">" >evil()</script>',
    ].join("");
    expect(bundledScriptsOnly(html)).toEqual({
      html: '<meta name="x" content="y"><script type="module" src="/_astro/hook.Ab12Cd34.js"></script><script type="application/ld+json">{"@type":"Thing"}</script>',
      dropped: 3,
    });
    expect(bundledScriptsOnly("<scripts></scripts><p>ok</p>")).toEqual({
      html: "<scripts></scripts><p>ok</p>",
      dropped: 0,
    });
    expect(bundledScriptsOnly("<p>a</p><script>never closed")).toEqual({
      html: "<p>a</p>",
      dropped: 1,
    });
  });

  it("leaves out a hook's <style> elements, which kit mode's style-src 'self' blocks (#826)", () => {
    expect(
      withoutStyleElements(
        '<meta name="x"><style>:root{--x:1}</style><link rel="stylesheet" href="/a.css"><STYLE media="print" data-x=">">p{}</STYLE><styles></styles>',
      ),
    ).toEqual({
      html: '<meta name="x"><link rel="stylesheet" href="/a.css"><styles></styles>',
      dropped: 2,
    });
    expect(withoutStyleElements("<p>a</p><style>never closed")).toEqual({
      html: "<p>a</p>",
      dropped: 1,
    });
    const hostile = "<style ".repeat(12_500);
    const started = performance.now();
    expect(withoutStyleElements(hostile).dropped).toBe(1);
    expect(withoutStyleElements(`<style media='${"x".repeat(100_000)}`).dropped).toBe(1);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("reads attributes with or without quotes", () => {
    expect(attributeOf(' type="module" src=/a.js async', "src")).toBe("/a.js");
    expect(attributeOf(" async", "async")).toBe("");
    expect(attributeOf(' data-src="x"', "src")).toBeUndefined();
  });

  it("stays linear on 100k characters of unclosed tags", () => {
    const hostile = "<script ".repeat(12_500);
    const started = performance.now();
    expect(bundledScriptsOnly(hostile).dropped).toBe(1);
    expect(bundledScriptsOnly(`<script src='${"x".repeat(100_000)}`).dropped).toBe(0);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe("overlaysHeader through loadView (RFC-0050 §7)", () => {
  it("a page that opens with a theme block declaring it gets the transparent header", async () => {
    const pages = await local.store.listPages(site.id);
    const about = pages.find((p) => p.path === "/about");
    if (!about) throw new Error("no /about");
    await local.store.updatePage({
      ...about,
      sections: [
        {
          id: "sec_kithero0001",
          kind: "component",
          type: "callout",
          props: { tone: "info", content: "Hi" },
        },
        ...about.sections,
      ],
    });
    const current = await local.store.getSite(site.id);
    if (!current) throw new Error("no site");
    await local.store.updateSite({
      ...current,
      chrome: { ...current.chrome, header: { ...current.chrome?.header, overHero: "transparent" } },
    });
    resetSource();
    const heroTypes = BUILT_IN_BLOCK_TYPES.map((t) =>
      t.name === "callout" ? { ...t, overlaysHeader: "brand" as const } : t,
    );
    const withTypes = await view("/about", { blockTypes: heroTypes });
    expect(withTypes.chrome.header).toMatchObject({ transparent: true, over: "brand" });
    expect(withTypes.layout.chrome?.header.transparent).toBe(true);
    // an old copy's route passes no block types: the header stays solid
    const without = await view("/about");
    expect(without.chrome.header.transparent).toBe(false);
  });
});
