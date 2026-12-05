/**
 * RFC-0055 P5c: one trail per route. A page's, an entry's and an archive's `BreadcrumbList` is the
 * trail the page shows (the kit's part, a theme's `breadcrumbs` template, the Breadcrumb
 * primitive), home under the site's name in JSON-LD and the kit word on the page. Pages get the
 * kit's part only when the theme opts in and the trail has three steps; a page's own Breadcrumb
 * keeps the part away, and its `items` replace the pages above it.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Page, Site, SurfaceSection } from "@cloudhal/core-contracts";
import { seedStarterSite } from "@cloudhal/core-ts";
import { type LocalStore, openLocalStore } from "@cloudhal/core-ts/local";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { en } from "../src/kit-strings/en.ts";
import { resetSource } from "../src/runtime.ts";
import { renderSurface } from "../src/surfaces.ts";
import { ancestorPaths, breadcrumbHtml, type Trail } from "../src/trail.ts";
import { loadView, type ThemeView, type ViewStrings } from "../src/view/index.ts";
import { pageParts } from "../src/view/templates.ts";

const ORIGIN = "https://blog.example";
const words = (locale: string) =>
  ({
    ...Object.fromEntries(
      [...Object.keys(en), "notFoundTitle", "yes", "no"]
        .filter((k) => k !== "searchModal")
        .map((k) => [k, `${k}:${locale}`]),
    ),
    embargoed: (w: string) => w,
    expired: (w: string) => w,
  }) as unknown as ViewStrings;

let dir: string;
let local: LocalStore;
let site: Site;
const config = () => ({ dataDir: dir, siteId: site.id });
const OPTED_IN = { components: {}, blocks: {}, breadcrumbs: { pages: true } };

async function view(url: string): Promise<ThemeView> {
  const u = new URL(url, ORIGIN);
  const a = {
    params: { path: u.pathname === "/" ? undefined : u.pathname.slice(1) },
    url: u,
    request: new Request(u),
    response: { status: undefined as number | undefined, headers: new Headers() },
    locals: {} as Record<string, unknown>,
  };
  const v = await loadView(a, { config: config(), strings: words, ARCHIVE_PAGE_SIZE: 20 });
  if (v instanceof Response) throw new Error(`expected a view, got ${v.status}`);
  return v;
}

/** The head's BreadcrumbList as `[name, url]` pairs, after checking its schema.org shape. */
function jsonLdTrail(v: ThemeView): [string, string][] {
  const lists = v.head.jsonLd.filter(
    (o) => (o as { "@type"?: string })["@type"] === "BreadcrumbList",
  ) as { "@context": string; itemListElement: Record<string, unknown>[] }[];
  expect(lists).toHaveLength(1);
  const list = lists[0] as (typeof lists)[number];
  expect(list["@context"]).toBe("https://schema.org");
  return list.itemListElement.map((item, i) => {
    expect(item).toMatchObject({ "@type": "ListItem", position: i + 1 });
    expect(String(item.item).startsWith(`${ORIGIN}/`)).toBe(true);
    return [item.name as string, item.item as string];
  });
}

/** The visible trail as the same pairs: home back to the site's name, paths on the origin. */
const shown = (items: Trail): [string, string][] =>
  items.map((t, i) => [i === 0 ? site.name : t.name, `${ORIGIN}${t.href}`]);

/** `[name, href]` of each step a breadcrumb's HTML draws, links and the current page. */
const drawn = (html: string): [string, string | undefined][] =>
  [
    ...html.matchAll(
      /<li data-slot="breadcrumb-item">(?:<a href="([^"]*)" data-slot="breadcrumb-link">([^<]*)<\/a>|<span data-slot="breadcrumb-page" aria-current="page">([^<]*)<\/span>)<\/li>/g,
    ),
  ].map((m) => [(m[2] ?? m[3]) as string, m[1]]);

const crumbSurface = (props: Record<string, unknown>): SurfaceSection =>
  ({
    id: "sec_trail000001",
    kind: "surface",
    catalog: "blog@1",
    components: [
      { id: "root", component: "Stack", children: ["trail"] },
      { id: "trail", component: "Breadcrumb", props },
    ],
  }) as SurfaceSection;

async function page(p: string, title: string, sections: SurfaceSection[] = []): Promise<Page> {
  const created = (await local.store.createPage(site, {
    siteId: site.id,
    path: p,
    title,
    locale: "en",
    status: "published",
    sections,
  } as never)) as unknown as { page: Page; site: Site };
  site = created.site;
  return created.page;
}

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "cloudhal-trail-"));
  local = await openLocalStore(dir);
  site = await seedStarterSite(local.store, { name: "View", slug: "view" });
  await page("/docs", "Docs");
  // no page at /docs/install: the trail skips it
  await page("/docs/install/linux", "Linux");
  await page("/guide", "Guide");
  await page("/guide/start", "Start", [crumbSurface({})]);
  await page("/notes/today", "Today", [
    crumbSurface({ items: [{ label: "Journal", href: "/journal" }], separator: "slash" }),
  ]);
  resetSource();
});

afterAll(async () => {
  resetSource();
  await local.close();
  await rm(dir, { recursive: true, force: true });
});

describe("routeTrail (RFC-0055 §3)", () => {
  it("lists the paths above a page, nearest last", () => {
    expect(ancestorPaths("/docs/install/linux")).toEqual(["/docs", "/docs/install"]);
    expect(ancestorPaths("/about")).toEqual([]);
    expect(ancestorPaths("/")).toEqual([]);
  });

  it("a page: home, the published pages above it, then the page; equal to its BreadcrumbList", async () => {
    const v = await view("/docs/install/linux");
    expect(v.trail).toEqual([
      { name: "View", href: "/" },
      { name: "Docs", href: "/docs" },
      { name: "Linux", href: "/docs/install/linux" },
    ]);
    const parts = pageParts(v, OPTED_IN, undefined);
    expect(parts.breadcrumbs?.label).toBe("breadcrumb:en");
    expect(parts.breadcrumbs?.items[0]?.name).toBe("breadcrumbHome:en");
    expect(shown(parts.breadcrumbs?.items ?? [])).toEqual(jsonLdTrail(v));
    // the kit's own part draws the same steps
    const html = breadcrumbHtml(parts.breadcrumbs?.items ?? [], { locale: "en" });
    expect(drawn(html)).toEqual([
      ["Home", "/"],
      ["Docs", "/docs"],
      ["Linux", undefined],
    ]);
  });

  it("an entry: home, its section's terms, then the entry; equal to its BreadcrumbList", async () => {
    const v = await view("/posts/hello-world");
    expect(v.trail.length).toBeGreaterThanOrEqual(3);
    const parts = pageParts(v, { components: {}, blocks: {} }, undefined);
    expect(shown(parts.breadcrumbs?.items ?? [])).toEqual(jsonLdTrail(v));
    expect(v.trail.at(-1)).toEqual({ name: "Hello, world", href: "/posts/hello-world" });
  });

  it("an archive: home, the term's ancestors, then the term; equal to its BreadcrumbList", async () => {
    const v = await view("/category/news");
    expect(v.route.kind).toBe("archive");
    expect(v.trail.at(-1)).toEqual({ name: "News", href: "/category/news" });
    expect(shown(v.trail)).toEqual(jsonLdTrail(v));
  });
});

describe("the kit's breadcrumbs part on pages", () => {
  it("shows only when the theme opts in and the trail has three steps", async () => {
    const deep = await view("/docs/install/linux");
    expect(pageParts(deep, { components: {}, blocks: {} }, undefined).breadcrumbs).toBeUndefined();
    expect(pageParts(deep, OPTED_IN, undefined).breadcrumbs).toBeDefined();
    const shallow = await view("/docs");
    expect(shallow.trail).toHaveLength(2);
    expect(pageParts(shallow, OPTED_IN, undefined).breadcrumbs).toBeUndefined();
    // two steps still make a BreadcrumbList, as before
    expect(jsonLdTrail(shallow)).toEqual([
      ["View", `${ORIGIN}/`],
      ["Docs", `${ORIGIN}/docs`],
    ]);
    // the home page has a trail of one and no list
    const home = await view("/");
    expect(home.trail).toHaveLength(1);
    expect(home.head.jsonLd.some((o) => JSON.stringify(o).includes("BreadcrumbList"))).toBe(false);
  });
});

describe("the Breadcrumb primitive", () => {
  it("without items draws the page's trail, and keeps the kit's part away", async () => {
    const v = await view("/guide/start");
    expect(pageParts(v, OPTED_IN, undefined).breadcrumbs).toBeUndefined();
    const route = v.route.kind === "page" ? v.route.page : undefined;
    const html = renderSurface(route?.sections[0] as SurfaceSection, { media: v.media });
    expect(html).toContain(
      '<nav data-slot="breadcrumb" data-separator="chevron" aria-label="Breadcrumb"><ol data-slot="breadcrumb-list">',
    );
    expect(drawn(html)).toEqual([
      ["Home", "/"],
      ["Guide", "/guide"],
      ["Start", undefined],
    ]);
    expect(shown(v.trail)).toEqual(jsonLdTrail(v));
    expect(html).not.toContain("<script");
  });

  it("with items draws home, the items and the page, and the BreadcrumbList follows them", async () => {
    const v = await view("/notes/today");
    expect(v.trail).toEqual([
      { name: "View", href: "/" },
      { name: "Journal", href: "/journal" },
      { name: "Today", href: "/notes/today" },
    ]);
    const route = v.route.kind === "page" ? v.route.page : undefined;
    const html = renderSurface(route?.sections[0] as SurfaceSection, { media: v.media });
    expect(html).toContain('data-separator="slash"');
    expect(drawn(html)).toEqual([
      ["Home", "/"],
      ["Journal", "/journal"],
      ["Today", undefined],
    ]);
    expect(jsonLdTrail(v)).toEqual([
      ["View", `${ORIGIN}/`],
      ["Journal", `${ORIGIN}/journal`],
      ["Today", `${ORIGIN}/notes/today`],
    ]);
  });

  it("names the landmark and home in the page's language, and escapes names", () => {
    const html = breadcrumbHtml(
      [
        { name: "Site", href: "/" },
        { name: '<b>"Docs"</b>', href: '/a"b' },
        { name: "Here", href: "/a/b" },
      ],
      { locale: "de" },
    );
    expect(html).toContain('aria-label="Brotkrümelnavigation"');
    expect(html).toContain('<a href="/" data-slot="breadcrumb-link">Startseite</a>');
    expect(html).toContain("&lt;b&gt;&quot;Docs&quot;&lt;/b&gt;");
    expect(html).toContain('href="/a&quot;b"');
    expect(breadcrumbHtml([{ name: "Site", href: "/" }], { locale: "en" })).toBe("");
  });
});
