/**
 * RFC-0050 §2 (phase A): `loadView` over a seeded local store answers what the starter's catch-all
 * route answered: which requests are a `Response` (not published, the locale 301, a site redirect,
 * the 410), the 404 and `/menu` views, and each view's status, headers and cache tags in order.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Site } from "@cloudhal/core-contracts";
import { seedStarterSite } from "@cloudhal/core-ts";
import { type LocalStore, openLocalStore } from "@cloudhal/core-ts/local";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { listCacheTag, nodeCacheTag, siteCacheTag, termCacheTag } from "../src/cache-tags.ts";
import { en } from "../src/kit-strings/en.ts";
import { resetSource } from "../src/runtime.ts";
import {
  getStaticPaths,
  loadView,
  type ThemeView,
  type ViewOptions,
  type ViewStrings,
} from "../src/view/index.ts";

const runtime = vi.hoisted(() => ({ published: true }));
vi.mock("@cloudhal/astro-renderer/runtime", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/runtime.ts")>();
  return {
    ...actual,
    getSource: (...args: Parameters<typeof actual.getSource>) =>
      runtime.published ? actual.getSource(...args) : Promise.resolve(undefined),
  };
});

/**
 * Every word as its own key, so a view's words show where they came from: the theme carries the
 * kit's plain words too (as the starter's `strings.ts` does), except the search modal's.
 */
const words = (locale: string): ViewStrings => {
  const own = Object.fromEntries(
    [...Object.keys(en), "notFoundTitle", "yes", "no"]
      .filter((k) => k !== "searchModal")
      .map((k) => [k, `${k}:${locale}`]),
  );
  return {
    ...own,
    embargoed: (when: string) => `embargoed ${when}`,
    expired: (when: string) => `expired ${when}`,
  } as unknown as ViewStrings;
};

let dir: string;
let local: LocalStore;
let site: Site;

const config = () => ({ dataDir: dir, siteId: site.id });
const options = (): ViewOptions => ({
  config: config(),
  strings: words,
  ARCHIVE_PAGE_SIZE: 20,
  NAV_CATEGORIES: true,
  RELATED_POSTS: 3,
  themeSettings: {
    type: "object",
    properties: { typePairing: { type: "string", enum: ["system", "editorial"] } },
    additionalProperties: false,
  },
  PAIRING_PRELOADS: { editorial: ["/fonts/a.woff2"] },
});

function astro(url: string) {
  const u = new URL(url, "https://blog.example");
  const p = u.pathname === "/" ? undefined : u.pathname.slice(1);
  return {
    params: { path: p },
    url: u,
    request: new Request(u),
    // As on Cloudflare: the runtime set the site tag, so the view's tags follow it.
    response: {
      status: undefined as number | undefined,
      headers: new Headers({ "cache-tag": siteCacheTag(site.id) }),
    },
    locals: {} as Record<string, unknown>,
  };
}

async function view(url: string, opts: ViewOptions = options()) {
  const a = astro(url);
  const v = await loadView(a, opts);
  return { a, v };
}

function asView(v: ThemeView | Response): ThemeView {
  if (v instanceof Response) throw new Error(`expected a view, got ${v.status}`);
  return v;
}

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "cloudhal-view-"));
  local = await openLocalStore(dir);
  site = await seedStarterSite(local.store, { name: "View", slug: "view" });
  site = await local.store.updateSite({
    ...site,
    theme: { ...site.theme, config: { ...site.theme.config, typePairing: "editorial" } },
  });
  await local.store.createRedirect({
    siteId: site.id,
    from: "/old-about",
    to: "/about",
    status: 301,
    match: "exact",
    reason: "manual",
  });
  const tag = await local.store.getTaxonomyByKey(site.id, "tag");
  if (!tag) throw new Error("no tag taxonomy");
  const old = await local.store.createTerm({
    siteId: site.id,
    taxonomyId: tag.id,
    slug: "old-topic",
    status: "active",
    visibility: "public",
    labels: { en: { name: "Old topic" } },
  });
  await local.store.retireTerm(old);
  resetSource();
});

afterAll(async () => {
  resetSource();
  await local.close();
  await rm(dir, { recursive: true, force: true });
});

describe("getStaticPaths", () => {
  it("lists the pages, entries, archives and /menu", async () => {
    const paths = (await getStaticPaths({ config: config() })).map((p) => p.params.path);
    expect(paths).toContain(undefined);
    expect(paths).toEqual(expect.arrayContaining(["about", "posts/hello-world", "menu"]));
    expect(paths).toEqual(expect.arrayContaining(["category/news"]));
  });
});

describe("loadView: Responses", () => {
  it("answers the not-published status page when there is no source", async () => {
    runtime.published = false;
    try {
      const { v } = await view("/");
      expect(v).toBeInstanceOf(Response);
      expect((v as Response).status).toBe(503);
    } finally {
      runtime.published = true;
    }
  });

  it("moves a default-locale prefix with a 301, the query kept", async () => {
    const { v } = await view("/en/about?x=1");
    expect(v).toBeInstanceOf(Response);
    expect((v as Response).status).toBe(301);
    expect((v as Response).headers.get("location")).toBe("/about?x=1");
  });

  it("follows the site's redirects", async () => {
    const { v } = await view("/old-about");
    expect((v as Response).status).toBe(301);
    expect((v as Response).headers.get("location")).toBe("/about");
  });

  it("answers 410 for a retired term", async () => {
    const { v } = await view("/tag/old-topic");
    expect(v).toBeInstanceOf(Response);
    expect((v as Response).status).toBe(410);
  });
});

describe("loadView: views", () => {
  it("draws a page: its tags, then the list tag, then the header's categories", async () => {
    const { a, v } = await view("/");
    const page = asView(v);
    expect(page.route.kind).toBe("page");
    if (page.route.kind !== "page") return;
    const news = await local.store.getTermBySlug(site.id, "category", "news");
    expect(a.response.status).toBeUndefined();
    expect(a.response.headers.get("cache-tag")).toBe(
      [
        siteCacheTag(site.id),
        nodeCacheTag(page.route.page.id),
        listCacheTag(site.id),
        termCacheTag(news?.id as string),
      ].join(","),
    );
    expect(a.response.headers.get("content-language")).toBe("en");
    expect(a.response.headers.get("link")).toBe(
      '</fonts/a.woff2>; rel=preload; as=font; type="font/woff2"; crossorigin',
    );
    expect(page.layout.meta).toBe(page.head);
    expect(page.layout.words.skip).toBe("skipToContent:en");
    expect(page.layout.nav.map((i) => i.label)).toContain("About");
    expect(page.entries.posts?.map((e) => e.slug)).toEqual(["hello-world"]);
  });

  it("draws an entry: its node, then its terms, then the header's categories", async () => {
    const { a, v } = await view("/posts/hello-world");
    const entry = asView(v);
    if (entry.route.kind !== "entry") throw new Error(entry.route.kind);
    const tags = a.response.headers.get("cache-tag")?.split(",") ?? [];
    expect(tags.slice(0, 2)).toEqual([siteCacheTag(site.id), nodeCacheTag(entry.route.entry.id)]);
    expect(tags.slice(2)).toEqual(
      expect.arrayContaining(entry.terms.trail.map((s) => termCacheTag(s.id))),
    );
    expect(entry.terms.trail.length).toBeGreaterThan(0);
    expect(entry.comments).toBeUndefined();
    expect(entry.head.title).toContain("Hello, world");
  });

  it("draws an archive with its list and term tags first", async () => {
    const { a, v } = await view("/category/news");
    const archive = asView(v);
    if (archive.route.kind !== "archive") throw new Error(archive.route.kind);
    const id = archive.route.archive.term.id;
    expect(a.response.headers.get("cache-tag")?.split(",").slice(0, 3)).toEqual([
      siteCacheTag(site.id),
      listCacheTag(id),
      termCacheTag(id),
    ]);
  });

  it("answers a miss with 404 and the theme's not-found view, never indexed", async () => {
    const { a, v } = await view("/nothing-here");
    const miss = asView(v);
    expect(a.response.status).toBe(404);
    expect(miss.route.kind).toBe("not-found");
    expect(miss.menu).toBe(false);
    expect(miss.head.robots).toBe("noindex,follow");
    expect(miss.head.title).toBe("notFoundTitle:en · View");
  });

  it("draws search as a view that is never cached or indexed", async () => {
    const { a, v } = await view("/search?q=hello");
    const search = asView(v);
    expect(search.route.kind).toBe("search");
    expect(a.response.status).toBeUndefined();
    expect(a.response.headers.get("cache-control")).toBe("no-store");
    expect(a.response.headers.get("cloudflare-cdn-cache-control")).toBe("no-store");
    expect(a.response.headers.get("x-robots-tag")).toBe("noindex");
    expect(search.layout.search?.query).toBe("hello");
  });

  it("draws /menu as the phone menu, not a 404", async () => {
    const { a, v } = await view("/menu");
    const menu = asView(v);
    expect(a.response.status).toBeUndefined();
    expect(menu.route.kind).toBe("not-found");
    expect(menu.menu).toBe(true);
    expect(menu.head.title).toBe("menu:en · View");
    expect(menu.head.canonical).toBe("https://blog.example/menu");
  });
});

describe("loadView: agents' discovery (RFC-0056 §2)", () => {
  it("links llms.txt only where kit mode serves it", async () => {
    expect(asView((await view("/")).v).head.llms).toBeUndefined();
    const served = { ...options(), config: { ...config(), kit: { routes: { llms: true } } } };
    expect(asView((await view("/", served)).v).head.llms).toBe("https://blog.example/llms.txt");
    const off = { ...options(), config: { ...config(), kit: { routes: { rss: true } } } };
    expect(asView((await view("/", off)).v).head.llms).toBeUndefined();
  });

  it("adds a SearchAction to the home page's WebSite when search answers", async () => {
    const home = asView((await view("/")).v);
    const site = home.head.jsonLd.find(
      (d) => (d as Record<string, unknown>)["@type"] === "WebSite",
    );
    expect(site).toBeDefined();
    const action = (site as Record<string, unknown>).potentialAction;
    // live mode searches, so the header has its search form and the WebSite its action
    expect(home.layout.search).toBeDefined();
    expect(action).toEqual({
      "@type": "SearchAction",
      target: {
        "@type": "EntryPoint",
        urlTemplate: "https://blog.example/search?q={search_term_string}",
      },
      "query-input": "required name=search_term_string",
    });
  });
});

describe("loadView: search_site (RFC-0056 §4)", () => {
  const TOOLS = { src: "/_cloudhal/agent-tools.1.js", endpoint: "/search.json" };

  it("loads the module where agents.webmcp is on and search answers", async () => {
    // seeded sites have agents.webmcp on; live mode answers searches
    expect(site.agents?.webmcp).toBe(true);
    const { a, v } = await view("/");
    expect(asView(v).layout.search).toBeDefined();
    expect(asView(v).layout.agentTools).toEqual(TOOLS);
    expect(a.response.headers.get("x-cloudhal-tools")).toBe("self");
    expect(asView((await view("/about")).v).layout.agentTools).toEqual(TOOLS);
  });

  it("never on a preview", async () => {
    const a = astro("/");
    a.response.headers.set("x-cloudhal-mode", "preview");
    expect(asView(await loadView(a, options())).layout.agentTools).toBeUndefined();
  });

  it("never where the site's agents.webmcp is off", async () => {
    site = await local.store.updateSite({ ...site, agents: { webmcp: false } });
    try {
      expect(asView((await view("/")).v).layout.agentTools).toBeUndefined();
    } finally {
      site = await local.store.updateSite({ ...site, agents: { webmcp: true } });
    }
  });
});

describe("loadView: the origin-trial token (RFC-0056 §5)", () => {
  /** Base64 of anything: the head draws the token as given; `doctor` reads its claims. */
  const TOKEN = "QXRva2Vu";
  const OTHER = "T3RoZXI=";
  afterEach(() => {
    delete process.env.CLOUDHAL_ORIGIN_TRIAL;
  });

  it("draws one token on every visitor page, and none without the setting", async () => {
    expect(asView((await view("/")).v).head.originTrial).toBeUndefined();
    process.env.CLOUDHAL_ORIGIN_TRIAL = TOKEN;
    expect(asView((await view("/")).v).head.originTrial).toBe(TOKEN);
    expect(asView((await view("/about")).v).head.originTrial).toBe(TOKEN);
    expect(asView((await view("/no-such-page")).v).head.originTrial).toBe(TOKEN);
  });

  it("picks a map's token by the request's hostname", async () => {
    process.env.CLOUDHAL_ORIGIN_TRIAL = JSON.stringify({ "blog.example": TOKEN, "x.test": OTHER });
    expect(asView((await view("/")).v).head.originTrial).toBe(TOKEN);
    process.env.CLOUDHAL_ORIGIN_TRIAL = JSON.stringify({ "x.test": OTHER });
    expect(asView((await view("/")).v).head.originTrial).toBeUndefined();
  });

  it("never draws it on a preview, nor from a setting that is not valid", async () => {
    process.env.CLOUDHAL_ORIGIN_TRIAL = TOKEN;
    const a = astro("/");
    a.response.headers.set("x-cloudhal-mode", "preview");
    expect(asView(await loadView(a, options())).head.originTrial).toBeUndefined();
    process.env.CLOUDHAL_ORIGIN_TRIAL = "not a token";
    expect(asView((await view("/")).v).head.originTrial).toBeUndefined();
  });
});

describe("loadView: words (RFC-0050 §3)", () => {
  /** A theme with only its own words: the kit's come from the catalog. */
  const lean = (): ViewOptions => ({
    ...options(),
    strings: () => ({ notFoundTitle: "Gone", yes: "Yes", no: "No" }),
  });

  it("fills the words a theme does not carry from the kit catalog", async () => {
    const { v } = await view("/", lean());
    const page = asView(v);
    expect(page.t.skipToContent).toBe(en.skipToContent);
    expect(page.t.notFoundTitle).toBe("Gone");
    expect(page.t.searchModal.count).toEqual({ one: "# result", other: "# results" });
    expect(page.t.embargoed("tomorrow")).toBe(en.embargoed.replace("{when}", "tomorrow"));
    expect(page.layout.words.skip).toBe(en.skipToContent);
    expect(page.layout.barWords.consentOk).toBe(en.consentOk);
  });

  it("puts the theme's words over the kit's", async () => {
    const { v } = await view("/");
    expect(asView(v).t.skipToContent).toBe("skipToContent:en");
    expect(asView(v).t.searchModal.close).toBe(en.searchModal.close);
  });
});
