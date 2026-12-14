/**
 * RFC-0050 §5 (phase D1): kit mode in `cloudhal()`. Without `kit` nothing is injected (invariant
 * 1). With it: the catch-all route always, each endpoint pair by its switch, prerendered only in a
 * static build; a project route with the same normalised pattern fails the build and names both
 * files; the locale middleware at `order: "post"`, idempotent; the theme modules re-export the
 * project's files. The kit's endpoints are the old layout's, moved into the package: they equal a
 * released starter's (0.8.0's, frozen in packages/cli/test/fixtures, the same bytes the last
 * old-layout starter shipped), and the thin starter has no route file at all (phase D).
 */
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  collisionMessage,
  filePattern,
  KIT_ROUTES,
  kitCollisions,
  kitRoutes,
  normalisePattern,
  routeFiles,
  themeDataModule,
  themeModule,
} from "../src/integration/kit.ts";
import { cloudhal } from "../src/integration.ts";
import { onRequest } from "../src/locale-middleware.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
/** A released old-layout starter's routes (the endpoints are byte-equal to the last one's). */
const RELEASED_PAGES = path.resolve(here, "../../cli/test/fixtures/theme-v0.8.0/src/pages");
const THIN_STARTER = path.resolve(here, "../../../starters/blog");
const ROUTES = path.resolve(here, "../src/routes");

let tmp: string;
beforeAll(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "cloudhal-kit-"));
});
afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

/** A project with these files (path → content) under `tmp/<name>/`. */
async function project(name: string, files: Record<string, string>): Promise<string> {
  const root = path.join(tmp, name);
  for (const [file, body] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), body);
  }
  await mkdir(path.join(root, "src"), { recursive: true });
  return root;
}

interface Injected {
  routes: { pattern: string; entrypoint: string; prerender: boolean }[];
  middleware: { entrypoint: string; order: string }[];
}

/** What `astro:config:setup` injects for these options (no build, no dev server). */
async function setup(
  root: string,
  options: { kit?: object; target?: "node" | "cloudflare" },
  command: "build" | "dev" = "build",
): Promise<Injected> {
  const integration = cloudhal({ siteId: "site_abc123", dataDir: ".cloudhal", ...options });
  const out: Injected = { routes: [], middleware: [] };
  const hook = integration.hooks["astro:config:setup"] as unknown as (o: object) => Promise<void>;
  const rootUrl = pathToFileURL(`${root}/`);
  await hook({
    command,
    config: { root: rootUrl, srcDir: new URL("src/", rootUrl), vite: {} },
    addMiddleware: (m: Injected["middleware"][number]) => out.middleware.push(m),
    injectScript: () => {},
    injectRoute: (r: Injected["routes"][number]) => out.routes.push(r),
    updateConfig: () => {},
  });
  return out;
}

const LOCALE_MIDDLEWARE = "@cloudhal/astro-renderer/locale-middleware";

describe("without kit (invariant 1)", () => {
  it("injects no route and no locale middleware, on every target and command", async () => {
    const root = await project("plain", { "src/pages/[...path].astro": "---\n---\n" });
    for (const target of ["node", "cloudflare"] as const)
      for (const command of ["build", "dev"] as const) {
        const out = await setup(root, { target }, command);
        expect(out.routes).toEqual([]);
        expect(out.middleware.map((m) => m.entrypoint)).not.toContain(LOCALE_MIDDLEWARE);
      }
  });
});

describe("kit mode: route switches", () => {
  it("always injects the catch-all route and the theme file, and the locale middleware at order post", async () => {
    const root = await project("bare", {});
    const out = await setup(root, { kit: {} });
    // #826: and the design settings' file beside it
    expect(out.routes.map((r) => r.pattern)).toEqual(["/[...path]", "/_cloudhal/theme.[hash].css"]);
    expect(out.routes[0]?.entrypoint).toBe(path.join(ROUTES, "page.astro"));
    expect(out.middleware.filter((m) => m.entrypoint === LOCALE_MIDDLEWARE)).toEqual([
      { entrypoint: LOCALE_MIDDLEWARE, order: "post" },
    ]);
  });

  it("injects each switched-on endpoint with its per-path twin; sitemap and robots are root only", async () => {
    const root = await project("switches", {});
    const patterns = async (routes: object) =>
      (await setup(root, { kit: { routes } })).routes.map((r) => r.pattern);
    expect(await patterns({ rss: true })).toEqual([
      "/[...path]",
      "/_cloudhal/theme.[hash].css",
      "/rss.xml",
      "/[...path]/rss.xml",
    ]);
    expect(await patterns({ llms: true, rss: false })).toEqual([
      "/[...path]",
      "/_cloudhal/theme.[hash].css",
      "/llms.txt",
      "/[...path]/llms.txt",
    ]);
    expect(await patterns({ search: true })).toEqual([
      "/[...path]",
      "/_cloudhal/theme.[hash].css",
      "/search.json",
      "/[...path]/search.json",
    ]);
    expect(await patterns({ sitemap: true, robots: true })).toEqual([
      "/[...path]",
      "/_cloudhal/theme.[hash].css",
      "/sitemap.xml",
      "/robots.txt",
    ]);
    const all = { rss: true, llms: true, search: true, sitemap: true, robots: true };
    expect(await patterns(all)).toEqual(KIT_ROUTES.map((r) => r.pattern));
  });

  it("points every route at a package file outside any _-prefixed folder", () => {
    const all = kitRoutes({
      routes: { rss: true, llms: true, search: true, sitemap: true, robots: true },
    });
    expect(all).toHaveLength(10);
    for (const r of all) {
      expect(existsSync(r.entrypoint), r.entrypoint).toBe(true);
      expect(path.relative(ROUTES, r.entrypoint).split(path.sep)).toHaveLength(1);
      expect(r.entrypoint.split(path.sep).some((s) => s.startsWith("_"))).toBe(false);
    }
  });

  it("prerenders the injected routes only in a static build", async () => {
    const root = await project("prerender", {});
    const kit = { routes: { rss: true } };
    const prerender = async (target: "node" | "cloudflare", command: "build" | "dev") =>
      new Set((await setup(root, { kit, target }, command)).routes.map((r) => r.prerender));
    expect(await prerender("node", "build")).toEqual(new Set([true]));
    expect(await prerender("node", "dev")).toEqual(new Set([false]));
    expect(await prerender("cloudflare", "build")).toEqual(new Set([false]));
  });

  it("refuses a switch it does not know", async () => {
    const root = await project("unknown", {});
    await expect(setup(root, { kit: { routes: { feeds: true } } })).rejects.toThrow(
      "cloudhal kit: unknown route switch feeds (known: rss, llms, search, sitemap, robots)",
    );
  });
});

describe("kit mode: collisions", () => {
  it("normalises parameter names and reads route files as Astro does", () => {
    expect(normalisePattern("/[...slug]")).toBe("/[...]");
    expect(normalisePattern("/[...path]/rss.xml")).toBe("/[...]/rss.xml");
    expect(normalisePattern("/blog/[id]-[lang]")).toBe("/blog/[]-[]");
    expect(filePattern("[...slug].astro")).toBe("/[...slug]");
    expect(filePattern("[...path]/rss.xml.ts")).toBe("/[...path]/rss.xml");
    expect(filePattern("index.astro")).toBe("/");
    expect(filePattern("docs/index.md")).toBe("/docs");
    expect(filePattern("_drafts/[...path].astro")).toBeUndefined();
    expect(filePattern("types.d.ts")).toBeUndefined();
    expect(filePattern("notes.txt")).toBeUndefined();
  });

  it("fails the build on a catch-all route of the project's own, naming both files", async () => {
    const root = await project("catch-all", { "src/pages/[...slug].astro": "---\n---\n" });
    const error = await setup(root, { kit: {} }).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      "cloudhal kit: project routes collide with the kit's injected routes (RFC-0050 §5):\n" +
        "- src/pages/[...slug].astro and @cloudhal/astro-renderer/src/routes/page.astro both answer /[...path]: remove src/pages/[...slug].astro, or take kit out of cloudhal() in astro.config.mjs",
    );
  });

  it("fails on an endpoint only while its switch is on, and lists every collision", async () => {
    const root = await project("endpoints", {
      "src/pages/rss.xml.ts": "export {};\n",
      "src/pages/[...id]/rss.xml.ts": "export {};\n",
      "src/pages/robots.txt.ts": "export {};\n",
    });
    await expect(setup(root, { kit: { routes: { robots: true } } })).rejects.toThrow(
      "set kit.routes.robots to false",
    );
    expect((await setup(root, { kit: { routes: { llms: true } } })).routes).toHaveLength(4);
    const routes = kitRoutes({ routes: { rss: true } });
    const found = kitCollisions(root, path.join(root, "src/pages"), routes);
    expect(found.map((c) => [c.file, c.pattern, c.switch])).toEqual([
      ["src/pages/[...id]/rss.xml.ts", "/[...path]/rss.xml", "rss"],
      ["src/pages/rss.xml.ts", "/rss.xml", "rss"],
    ]);
    expect(collisionMessage(found)).toContain(
      "- src/pages/rss.xml.ts and @cloudhal/astro-renderer/src/routes/rss.ts both answer /rss.xml: remove src/pages/rss.xml.ts, or set kit.routes.rss to false in astro.config.mjs",
    );
  });

  it("leaves other routes alone: an index page, a static page, private files", async () => {
    const root = await project("others", {
      "src/pages/index.astro": "---\n---\n",
      "src/pages/about.astro": "---\n---\n",
      "src/pages/_old/[...path].astro": "---\n---\n",
      "src/pages/feeds/[...path].xml.ts": "export {};\n",
    });
    const all = { rss: true, llms: true, search: true, sitemap: true, robots: true };
    expect((await setup(root, { kit: { routes: all } })).routes).toHaveLength(10);
    expect(routeFiles(path.join(root, "src/pages"))).toEqual([
      "about.astro",
      "feeds/[...path].xml.ts",
      "index.astro",
    ]);
  });

  it("would collide with every route file of an old-layout starter; the thin starter has none", () => {
    const all = kitRoutes({
      routes: { rss: true, llms: true, search: true, sitemap: true, robots: true },
    });
    const found = kitCollisions(path.dirname(path.dirname(RELEASED_PAGES)), RELEASED_PAGES, all);
    expect(found).toHaveLength(9);
    expect(existsSync(path.join(THIN_STARTER, "src/pages"))).toBe(false);
    expect(existsSync(path.join(THIN_STARTER, "src/middleware.ts"))).toBe(false);
  });
});

describe("kit mode: the locale middleware runs once", () => {
  const page = () =>
    new Response('<a href="/about">About</a>', { headers: { "content-type": "text/html" } });

  it("rewrites the links once when an old src/middleware.ts re-exports it around the kit's", async () => {
    const calls: string[] = [];
    const locals: Record<string, unknown> = {};
    const localize = (p: string) => {
      calls.push(p);
      return `/tr${p}`;
    };
    const context = { locals };
    // sequence(project middleware, kit middleware): the outer wraps the inner
    const res = await onRequest(context, () =>
      onRequest(context, async () => {
        locals.cloudhalLinks = localize;
        return page();
      }),
    );
    expect(await res.text()).toBe('<a href="/tr/about">About</a>');
    expect(calls).toEqual(["/about"]);
    expect(locals.cloudhalLinksOnce).toBeUndefined();
  });

  it("rewrites alone, and again on a later request with the same locals", async () => {
    const locals: Record<string, unknown> = {};
    const next = async () => {
      locals.cloudhalLinks = (p: string) => `/ja${p}`;
      return page();
    };
    expect(await (await onRequest({ locals }, next)).text()).toBe('<a href="/ja/about">About</a>');
    expect(await (await onRequest({ locals }, next)).text()).toBe('<a href="/ja/about">About</a>');
  });
});

describe("kit mode: the theme modules", () => {
  it("merges the data files that exist, settings.ts last", async () => {
    const root = await project("data", {
      "src/blocks.ts": "export const blockTypes = [];\n",
      "src/settings.ts": "export const ARCHIVE_PAGE_SIZE = 10;\n",
      "src/strings.ts": "export const strings = () => ({});\n",
    });
    expect(themeDataModule(root)).toBe(
      'import * as m0 from "/src/blocks.ts";\n' +
        'import * as m1 from "/src/strings.ts";\n' +
        'import * as m2 from "/src/settings.ts";\n' +
        "export default Object.freeze({ ...m0, ...m1, ...m2 });\n",
    );
    expect(themeModule(root)).toBe("export default Object.freeze({  });\n");
  });

  it("re-exports src/theme.ts, its default export included", async () => {
    const root = await project("theme", { "src/theme.ts": "export default {};\n" });
    expect(themeModule(root)).toBe(
      'import * as m0 from "/src/theme.ts";\nexport default Object.freeze({ ...m0 });\n',
    );
    expect(themeDataModule(root)).toBe("export default Object.freeze({  });\n");
  });

  it("adds an older starter route's templates to a theme.ts without templates (§8.4)", async () => {
    const root = await project("old-theme", {
      "src/theme.ts": "export const components = {};\n",
      "src/components/Article.astro": "<article />\n",
      "src/components/NotFound.astro": "<p />\n",
    });
    expect(themeModule(root)).toBe(
      'import * as m0 from "/src/theme.ts";\n' +
        'import t0 from "/src/components/Article.astro";\n' +
        'import t1 from "/src/components/NotFound.astro";\n' +
        'export default Object.freeze({ ...m0, "cloudhal:routeTemplates": Object.freeze({ entry: t0, notFound: t1 }) });\n',
    );
    // a theme.ts that names templates (defineTheme's or its own) gets none
    await writeFile(path.join(root, "src/theme.ts"), "export const templates = {};\n");
    expect(themeModule(root)).toBe(
      'import * as m0 from "/src/theme.ts";\nexport default Object.freeze({ ...m0 });\n',
    );
  });

  it("serves both through cloudhal()'s Vite plugin", async () => {
    const root = await project("plugin", {
      "src/settings.ts": "export const NAV_CATEGORIES = false;\n",
    });
    const integration = cloudhal({ siteId: "site_abc123", dataDir: ".cloudhal" });
    let plugin: Record<string, (...args: never[]) => unknown> | undefined;
    const hook = integration.hooks["astro:config:setup"] as unknown as (o: object) => Promise<void>;
    await hook({
      command: "build",
      config: { root: pathToFileURL(`${root}/`), srcDir: pathToFileURL(`${root}/src/`), vite: {} },
      addMiddleware: () => {},
      injectScript: () => {},
      injectRoute: () => {},
      updateConfig: (c: { vite: { plugins: (typeof plugin)[] } }) => {
        plugin = c.vite.plugins[0];
      },
    });
    if (!plugin) throw new Error("no Vite plugin");
    const hooks = plugin;
    const call = (name: string, ...args: unknown[]) =>
      (hooks[name] as unknown as (...a: unknown[]) => unknown).call({ warn: () => {} }, ...args);
    call("configResolved", { root });
    const data = call("resolveId", "virtual:cloudhal/theme-data") as string;
    const theme = call("resolveId", "virtual:cloudhal/theme") as string;
    expect(call("load", data)).toContain('import * as m0 from "/src/settings.ts";');
    expect(call("load", theme)).toBe("export default Object.freeze({  });\n");
  });
});

describe("kit mode: the package routes", () => {
  const read = (dir: string, file: string) => readFile(path.join(dir, file), "utf8");
  /** A route file with the package's relative imports as the starter's package imports. */
  const asStarter = (code: string) =>
    code
      .split("\n")
      .filter((l) => !l.startsWith("// "))
      .join("\n")
      .replace(/from "\.\.\/([a-z-]+)\.ts";/g, 'from "@cloudhal/astro-renderer/$1";');
  const imports = (code: string) =>
    code
      .split("\n")
      .filter((l) => l.startsWith("import ") || l.startsWith("} from"))
      .sort();
  const body = (code: string) => code.slice(code.indexOf("\nexport "));
  /** RFC-0059 2b's search routes read the site node alone, uncached; the rest is the old layout's. */
  const LAZY_SEARCH: readonly (readonly [string, string])[] = [
    ['import { siteOnly } from "@cloudhal/astro-renderer/site-only";\n', ""],
    ["  // RFC-0059 2b: the site node alone; the default locale loads nothing else.\n", ""],
    ["const site = await siteOnly(source);", "const site = await source.site();"],
    [
      "const source = await getSource(\n    config,\n    { request, response: { headers: new Headers() } },\n    { cacheHeaders: false },\n  );",
      "const source = await getSource(config, { request, response: { headers: new Headers() } });",
    ],
  ];
  const undoLazySearch = (code: string) =>
    LAZY_SEARCH.reduce((c, [from, to]) => c.split(from).join(to), code);

  it.each([
    ["rss.ts", "rss.xml.ts"],
    ["llms.ts", "llms.txt.ts"],
    ["llms-path.ts", "[...path]/llms.txt.ts"],
    ["search.ts", "search.json.ts"],
    ["search-path.ts", "[...path]/search.json.ts"],
    ["sitemap.ts", "sitemap.xml.ts"],
    ["robots.ts", "robots.txt.ts"],
  ])("%s is the old layout's %s, moved into the package", async (kit, starter) => {
    const ours = undoLazySearch(asStarter(await read(ROUTES, kit)));
    const theirs = await read(RELEASED_PAGES, starter);
    expect(body(ours)).toBe(body(theirs));
    expect(imports(ours)).toEqual(imports(theirs));
  });

  it.each(["search.ts", "search-path.ts"])(
    "%s reads the site node alone, uncached (RFC-0059 2b)",
    async (file) => {
      const code = await read(ROUTES, file);
      expect(code).toContain("const site = await siteOnly(source);");
      expect(code).toContain("{ cacheHeaders: false },");
      expect(code).not.toContain("await source.site()");
    },
  );

  it("rss-path.ts reads ARCHIVE_PAGE_SIZE from the data files, else theme.ts lazily", async () => {
    const code = await read(ROUTES, "rss-path.ts");
    expect(code).toContain('import data from "virtual:cloudhal/theme-data";');
    expect(code).toContain('dataHook("ARCHIVE_PAGE_SIZE", data, loadTheme)');
    expect(code).not.toContain('from "../../theme.ts"');
  });

  it("only the catch-all route imports the theme's components", async () => {
    for (const r of KIT_ROUTES) {
      const code = await read(ROUTES, r.file);
      expect(code.includes('"virtual:cloudhal/theme"'), r.file).toBe(r.file === "page.astro");
    }
  });
});
