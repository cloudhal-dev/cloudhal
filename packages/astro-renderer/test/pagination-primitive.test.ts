/**
 * RFC-0055 P5b: the Pagination primitive and paged entry sources. Page n of a page with a
 * Pagination is `/…/page/<n>`: it renders with scripts off, is self-canonical and carries the
 * site's list tag; `/…/page/1` is a 301, padded numbers and pages past the list or the cap are
 * 404; a static build lists every page; a published page at the same path wins.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Page, Site, SurfaceSection } from "@cloudhal/core-contracts";
import { seedStarterSite } from "@cloudhal/core-ts";
import { type LocalStore, openLocalStore } from "@cloudhal/core-ts/local";
import { SURFACE_LIMITS } from "@cloudhal/core-ts/surfaces";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listCacheTag, siteCacheTag } from "../src/cache-tags.ts";
import { en } from "../src/kit-strings/en.ts";
import { resetSource } from "../src/runtime.ts";
import { pagedPageCount, pagedPath, parsePagedPath } from "../src/surfaces/paging.ts";
import { renderSurface } from "../src/surfaces.ts";
import { getStaticPaths, loadView, type ThemeView, type ViewStrings } from "../src/view/index.ts";

const SECTION = "sec_journal00001";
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
let journal: Page;
const config = () => ({ dataDir: dir, siteId: site.id });

const surface = (id: string): SurfaceSection =>
  ({
    id,
    kind: "surface",
    catalog: "blog@1",
    data: {
      notes: { $source: "entries", query: { collection: "posts", sort: "title", limit: 5 } },
    },
    components: [
      { id: "root", component: "Stack", children: ["pages"] },
      { id: "pages", component: "Pagination", props: { source: "notes", align: "center" } },
    ],
  }) as SurfaceSection;

async function view(url: string) {
  const u = new URL(url, "https://blog.example");
  const a = {
    params: { path: u.pathname === "/" ? undefined : u.pathname.slice(1) },
    url: u,
    request: new Request(u),
    // As on Cloudflare: the runtime set the site tag, so the view's tags follow it.
    response: {
      status: undefined as number | undefined,
      headers: new Headers({ "cache-tag": siteCacheTag(site.id) }),
    },
    locals: {} as Record<string, unknown>,
  };
  const v = await loadView(a, { config: config(), strings: words, ARCHIVE_PAGE_SIZE: 20 });
  return { a, v };
}

const asView = (v: ThemeView | Response): ThemeView => {
  if (v instanceof Response) throw new Error(`expected a view, got ${v.status}`);
  return v;
};

/** Every post title in the paged source's order (`sort: "title"`). */
async function titles(): Promise<string[]> {
  const all = await local.store.listContentEntries(site.id, { collection: "posts" });
  return all
    .filter((e) => e.status === "published")
    .map((e) => e.title)
    .sort((x, y) => x.localeCompare(y));
}

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "cloudhal-paging-"));
  local = await openLocalStore(dir);
  site = await seedStarterSite(local.store, { name: "View", slug: "view" });
  const news = await local.store.getTermBySlug(site.id, "category", "news");
  for (let i = 1; i <= 22; i++)
    await local.store.createContentEntry({
      siteId: site.id,
      collection: "posts",
      slug: `note-${i}`,
      locale: "en",
      status: "published",
      title: `Note ${String(i).padStart(2, "0")}`,
      body: { format: "markdown", value: "A note." },
      fields: {},
      tags: [],
      author: { kind: "human", id: "user_writer0001", name: "Ada" },
      terms: { category: { ids: [news?.id], primary: news?.id } },
    } as never);
  const created = await local.store.createPage(site, {
    siteId: site.id,
    path: "/journal",
    title: "Journal",
    locale: "en",
    status: "published",
    sections: [surface(SECTION)],
  } as never);
  ({ page: journal, site } = created as unknown as { page: Page; site: Site });
  resetSource();
});

afterAll(async () => {
  resetSource();
  await local.close();
  await rm(dir, { recursive: true, force: true });
});

describe("paged paths (RFC-0055 §2)", () => {
  it("parse canonical numbers only, and page the home page at /page/<n>", () => {
    expect(parsePagedPath("/blog/page/3")).toEqual({ base: "/blog", page: 3 });
    expect(parsePagedPath("/page/2")).toEqual({ base: "/", page: 2 });
    for (const p of [
      "/blog/page/02",
      "/blog/page/0",
      "/blog/page/",
      "/blog/page/x",
      "/blog/page/1234567",
    ])
      expect(parsePagedPath(p), p).toBeUndefined();
    expect([
      pagedPath("/blog", 1),
      pagedPath("/blog", 4),
      pagedPath("/", 1),
      pagedPath("/", 2),
    ]).toEqual(["/blog", "/blog/page/4", "/", "/page/2"]);
  });

  it("cap the pages at what pagedItems reaches", () => {
    expect(SURFACE_LIMITS.pagedItems).toBe(1000);
    expect(pagedPageCount(0, 10)).toBe(1);
    expect(pagedPageCount(23, 5)).toBe(5);
    expect(pagedPageCount(50_000, 10)).toBe(100);
    expect(pagedPageCount(50_000, 1)).toBe(1000);
    expect(pagedPageCount(50_000, 50)).toBe(20);
  });
});

describe("a page with a Pagination", () => {
  it("draws page 1 at its own path with links to every page", async () => {
    const { a, v } = await view("/journal");
    const page = asView(v);
    expect(page.route.kind).toBe("page");
    expect(page.media.paging?.links.page).toBe(1);
    expect(page.media.paging?.links.pages).toBe(Math.ceil((await titles()).length / 5));
    expect(page.surfaces[SECTION]?.notes?.map((c) => c.title)).toEqual(
      (await titles()).slice(0, 5),
    );
    expect(a.response.headers.get("cache-tag")).toContain(listCacheTag(site.id));
    expect(page.head.title).toBe("Journal · View");
  });

  it("renders page 3 with scripts off: its entries, self-canonical, a translated title", async () => {
    const { a, v } = await view("/journal/page/3");
    const page = asView(v);
    expect(a.response.status).toBeUndefined();
    expect(page.route.kind === "page" && page.route.paged).toBe(3);
    expect(page.surfaces[SECTION]?.notes?.map((c) => c.title)).toEqual(
      (await titles()).slice(10, 15),
    );
    expect(page.head.title).toBe("Journal – Page 3 · View");
    expect(page.head.canonical).toBe("https://blog.example/journal/page/3");
    expect(page.head.description).toBeUndefined();
    expect(a.response.headers.get("cache-tag")).toContain(listCacheTag(site.id));
    const html = renderSurface(journal.sections[0] as SurfaceSection, {
      media: page.media,
      sources: page.surfaces[SECTION],
    });
    expect(html).toContain(
      '<nav data-slot="pagination" data-variant="numbers" data-align="center" aria-label="Pages">',
    );
    expect(html).toContain(
      '<a href="/journal/page/2" rel="prev" data-slot="pagination-previous">Previous page</a>',
    );
    expect(html).toContain(
      '<a href="/journal/page/3" data-slot="pagination-item" aria-label="Page 3" aria-current="page" data-current>3</a>',
    );
    expect(html).toContain(
      '<a href="/journal" data-slot="pagination-item" aria-label="Page 1">1</a>',
    );
    expect(html).not.toContain("<script");
  });

  it("moves /page/1 to the page with a 301, the query kept", async () => {
    const { v } = await view("/journal/page/1?ref=x");
    expect((v as Response).status).toBe(301);
    expect((v as Response).headers.get("location")).toBe("/journal?ref=x");
  });

  it("answers 404 for a padded number, a page past the last, and a page without a Pagination", async () => {
    const pages = Math.ceil((await titles()).length / 5);
    for (const url of [
      "/journal/page/02",
      `/journal/page/${pages + 1}`,
      "/journal/page/0",
      "/about/page/2",
    ]) {
      const { a, v } = await view(url);
      expect(v instanceof Response ? v.status : a.response.status, url).toBe(404);
    }
  });

  it("lists every page and the 301 in a static build; the sitemap's page stays page 1", async () => {
    const pages = Math.ceil((await titles()).length / 5);
    const paths = (await getStaticPaths({ config: config() })).map((p) => p.params.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        "journal",
        "journal/page/1",
        ...Array.from({ length: pages - 1 }, (_, i) => `journal/page/${i + 2}`),
      ]),
    );
    expect(paths).not.toContain(`journal/page/${pages + 1}`);
  });

  it("refuses a second Pagination on the page", async () => {
    await expect(
      local.store.updatePage({
        ...((await local.store.getPage(journal.id)) as Page),
        sections: [surface(SECTION), surface("sec_journal00002")],
      } as never),
    ).rejects.toThrow(/one Pagination per page/);
  });

  it("leaves /page/<n> to a published page at that path", async () => {
    await local.store.createPage(site, {
      siteId: site.id,
      path: "/journal/page/2",
      title: "Not a page of the journal",
      locale: "en",
      status: "published",
      sections: [],
    } as never);
    resetSource();
    const page = asView((await view("/journal/page/2")).v);
    expect(page.route.kind === "page" && page.route.page.title).toBe("Not a page of the journal");
    expect(page.route.kind === "page" && page.route.paged).toBeUndefined();
  });
});
