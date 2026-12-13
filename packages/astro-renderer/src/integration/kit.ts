/**
 * The platform kit's part of `cloudhal()` (RFC-0050 §3, §5): its virtual modules, served by the
 * integration's Vite plugin, and kit mode (`cloudhal({ kit: { routes } })`).
 *
 * Virtual modules. Like `virtual:cloudhal/theme-hooks` they import project files root-relative
 * (`/src/…`), which Vite resolves from the project root in `cloudhal dev`, the static build and the
 * Site Worker build alike: a package file cannot import a project file by a relative path.
 * - `virtual:cloudhal/theme-styles`: the theme's CSS, `src/styles/global.css`, which `KitLayout`
 *   imports. A project without that file gets an empty module and one build warning: the page
 *   then has only `platform.css`, and a theme may still bring its CSS through a slot of its own.
 * - `virtual:cloudhal/theme-data` (default export): the data files' exports in one object
 *   (`src/blocks.ts`, `fonts.ts`, `icons.ts`, `strings.ts`, then `settings.ts`, whose data hooks
 *   win). The kit's endpoints import only this, so they never load components.
 * - `virtual:cloudhal/theme` (default export): `src/theme.ts`'s exports, `default` (`defineTheme`)
 *   among them. Only the kit's catch-all route imports it. A `theme.ts` that never mentions
 *   `templates` (an older starter's, RFC-0050 §8.4) also gets the template files the older
 *   starters' catch-all route imported by path (`ROUTE_TEMPLATE_FILES`), those that exist, so a
 *   project moved to kit mode by `cloudhal upgrade --files` renders as before it adds `templates`.
 * A missing file adds nothing.
 *
 * Kit mode (`setupKit`). Without `kit`, nothing here runs (invariant 1). With it:
 * - the catch-all route `/[...path]` (always) and the endpoints switched on are injected from the
 *   package's `src/routes/`, prerendered only in a static build (`prerender: !(cloudflare || dev)`);
 * - a project route file with the same normalised pattern as an injected route (`[...slug]` is
 *   `[...path]`) fails the build, naming both files: Astro would only warn, or nothing at all for
 *   two prerendered routes;
 * - the locale middleware is added at `order: "post"` (idempotent: `../locale-middleware.ts`).
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROUTE_TEMPLATES_KEY, type TemplateKey } from "../view/theme.ts";

export const THEME_STYLES_ID = "virtual:cloudhal/theme-styles";
export const RESOLVED_THEME_STYLES_ID = `\0${THEME_STYLES_ID}`;
/** The theme's stylesheet, project-relative. */
export const THEME_STYLES = "src/styles/global.css";

/** The warning a project without `src/styles/global.css` gets once per build. */
export const NO_THEME_STYLES = `${THEME_STYLES} is missing: KitLayout draws the page with platform.css only`;

/** The body of `virtual:cloudhal/theme-styles` for the project at `root`, and its warning. */
export function themeStylesModule(root: string): { code: string; warning?: string } {
  return existsSync(path.join(root, THEME_STYLES))
    ? { code: `import "/${THEME_STYLES}";\n` }
    : { code: "export {};\n", warning: NO_THEME_STYLES };
}

export const THEME_DATA_ID = "virtual:cloudhal/theme-data";
export const RESOLVED_THEME_DATA_ID = `\0${THEME_DATA_ID}`;
export const THEME_ID = "virtual:cloudhal/theme";
export const RESOLVED_THEME_ID = `\0${THEME_ID}`;

/** The data files, in the order their exports are merged: `settings.ts` last, so it wins. */
export const THEME_DATA_FILES = [
  "src/blocks.ts",
  "src/fonts.ts",
  "src/icons.ts",
  "src/strings.ts",
  "src/settings.ts",
] as const;
export const THEME_FILE = "src/theme.ts";

/** A module whose default export is the merged exports of `files` that exist under `root`. */
function mergedModule(root: string, files: readonly string[]): string {
  const present = files.filter((f) => existsSync(path.join(root, f)));
  const imports = present.map((f, i) => `import * as m${i} from "/${f}";\n`).join("");
  const spread = present.map((_, i) => `...m${i}`).join(", ");
  return `${imports}export default Object.freeze({ ${spread} });\n`;
}

/** The body of `virtual:cloudhal/theme-data` for the project at `root`. */
export function themeDataModule(root: string): string {
  return mergedModule(root, THEME_DATA_FILES);
}

/**
 * The templates every older starter's catch-all route (0.1.0–0.12.0) imported, by these paths:
 * kit mode's fallback for a `theme.ts` without `templates` (RFC-0050 §8.4).
 */
export const ROUTE_TEMPLATE_FILES: Readonly<Record<TemplateKey, string>> = {
  breadcrumbs: "src/components/Breadcrumbs.astro",
  entry: "src/components/Article.astro",
  postTerms: "src/components/PostTerms.astro",
  relatedPosts: "src/components/RelatedPosts.astro",
  archive: "src/components/Archive.astro",
  search: "src/components/Search.astro",
  notFound: "src/components/NotFound.astro",
};

/** The fallback templates for the project at `root`: none when `theme.ts` mentions `templates`. */
function routeTemplates(root: string): [string, string][] {
  const theme = path.join(root, THEME_FILE);
  if (existsSync(theme) && readFileSync(theme, "utf8").includes("templates")) return [];
  return Object.entries(ROUTE_TEMPLATE_FILES).filter(([, f]) => existsSync(path.join(root, f)));
}

/** The body of `virtual:cloudhal/theme` for the project at `root`. */
export function themeModule(root: string): string {
  const fallback = routeTemplates(root);
  if (fallback.length === 0) return mergedModule(root, [THEME_FILE]);
  const theme = existsSync(path.join(root, THEME_FILE));
  const imports = [
    ...(theme ? [`import * as m0 from "/${THEME_FILE}";\n`] : []),
    ...fallback.map(([, f], i) => `import t${i} from "/${f}";\n`),
  ].join("");
  const templates = fallback.map(([key], i) => `${key}: t${i}`).join(", ");
  return `${imports}export default Object.freeze({ ${theme ? "...m0, " : ""}${JSON.stringify(ROUTE_TEMPLATES_KEY)}: Object.freeze({ ${templates} }) });\n`;
}

/** The kit's endpoint switches (RFC-0050 §5); each covers its root endpoint and per-path twin. */
export const KIT_ROUTE_SWITCHES = ["rss", "llms", "search", "sitemap", "robots"] as const;
export type KitRouteSwitch = (typeof KIT_ROUTE_SWITCHES)[number];

/** `cloudhal({ kit })`: kit mode. The catch-all route is always injected. */
export interface KitOptions {
  readonly routes?: Readonly<Partial<Record<KitRouteSwitch, boolean>>> | undefined;
}

/** One route the kit can inject: its pattern, its file in `src/routes/`, its switch. */
interface KitRouteSpec {
  readonly pattern: string;
  readonly file: string;
  readonly switch?: KitRouteSwitch;
}

/** Every route the kit can inject; the endpoints are the starter's eight, moved into the package. */
export const KIT_ROUTES: readonly KitRouteSpec[] = [
  { pattern: "/[...path]", file: "page.astro" },
  // #826: the design settings' CSS, linked by `KitLayout` (no inline `<style>` under `SITE_CSP`).
  { pattern: "/_cloudhal/theme.[hash].css", file: "theme-css.ts" },
  { pattern: "/rss.xml", file: "rss.ts", switch: "rss" },
  { pattern: "/[...path]/rss.xml", file: "rss-path.ts", switch: "rss" },
  { pattern: "/llms.txt", file: "llms.ts", switch: "llms" },
  { pattern: "/[...path]/llms.txt", file: "llms-path.ts", switch: "llms" },
  { pattern: "/search.json", file: "search.ts", switch: "search" },
  { pattern: "/[...path]/search.json", file: "search-path.ts", switch: "search" },
  { pattern: "/sitemap.xml", file: "sitemap.ts", switch: "sitemap" },
  { pattern: "/robots.txt", file: "robots.ts", switch: "robots" },
];

/** The package root and its routes: `src/routes/` here, `dist/src/routes/` once published. */
const ROUTES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "../routes");
const PACKAGE_ROOT = path.resolve(
  ROUTES_DIR,
  import.meta.url.endsWith(".ts") ? "../.." : "../../..",
);
/** Published, the endpoints are `.js` (scripts/build-packages.ts strips the types). */
const SCRIPT_EXT = import.meta.url.endsWith(".ts") ? ".ts" : ".js";

/** An injected route: its pattern and its file (absolute). */
export interface KitRoute {
  readonly pattern: string;
  readonly entrypoint: string;
}

/** The routes kit mode injects for `kit`; throws on a switch it does not know. */
export function kitRoutes(kit: KitOptions): KitRoute[] {
  const routes = kit.routes ?? {};
  const unknown = Object.keys(routes).filter(
    (k) => !(KIT_ROUTE_SWITCHES as readonly string[]).includes(k),
  );
  if (unknown.length > 0)
    throw new Error(
      `cloudhal kit: unknown route switch ${unknown.join(", ")} (known: ${KIT_ROUTE_SWITCHES.join(", ")})`,
    );
  return KIT_ROUTES.filter((r) => r.switch === undefined || routes[r.switch] === true).map((r) => ({
    pattern: r.pattern,
    entrypoint: path.join(
      ROUTES_DIR,
      r.file.endsWith(".ts") ? r.file.slice(0, -3) + SCRIPT_EXT : r.file,
    ),
  }));
}

/** A route's pattern with its parameter names dropped: `/[...slug]` and `/[...path]` are one. */
export function normalisePattern(pattern: string): string {
  let out = "";
  let i = 0;
  while (i < pattern.length) {
    const open = pattern.indexOf("[", i);
    if (open < 0) break;
    const close = pattern.indexOf("]", open);
    if (close < 0) break;
    out += pattern.slice(i, open) + (pattern.startsWith("[...", open) ? "[...]" : "[]");
    i = close + 1;
  }
  return out + pattern.slice(i);
}

/** Route file extensions Astro reads in `src/pages/` (pages, then endpoints). */
const PAGE_EXTENSIONS = [".astro", ".md", ".mdx", ".markdown", ".html"];
const ENDPOINT_EXTENSIONS = [".ts", ".js", ".mjs", ".mts"];

/** The pattern of a route file (relative to `src/pages/`, `/` separators), if it is one. */
export function filePattern(relative: string): string | undefined {
  const ext = [...PAGE_EXTENSIONS, ...ENDPOINT_EXTENSIONS].find((e) => relative.endsWith(e));
  if (!ext || relative.endsWith(".d.ts")) return undefined;
  const segments = relative.slice(0, -ext.length).split("/");
  if (segments.some((s) => s.startsWith("_"))) return undefined;
  if (segments.at(-1) === "index") segments.pop();
  return `/${segments.join("/")}`;
}

/** Every route file under `pagesDir`, relative to it (Astro's private `_` files left out). */
export function routeFiles(pagesDir: string): string[] {
  if (!existsSync(pagesDir)) return [];
  return readdirSync(pagesDir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.relative(pagesDir, path.join(e.parentPath, e.name)).split(path.sep).join("/"))
    .filter((f) => filePattern(f) !== undefined)
    .sort();
}

/** A project route file that answers the same pattern as an injected route. */
export interface KitCollision {
  /** Project-relative, e.g. `src/pages/[...slug].astro`. */
  readonly file: string;
  /** The injected route's file, package-relative, e.g. `@cloudhal/astro-renderer/src/routes/page.astro`. */
  readonly kitFile: string;
  readonly pattern: string;
  readonly switch?: KitRouteSwitch;
}

/** The collisions between the project's route files and the routes kit mode injects. */
export function kitCollisions(
  projectRoot: string,
  pagesDir: string,
  routes: readonly KitRoute[],
): KitCollision[] {
  const injected = new Map(routes.map((r) => [normalisePattern(r.pattern), r]));
  const out: KitCollision[] = [];
  for (const file of routeFiles(pagesDir)) {
    const route = injected.get(normalisePattern(filePattern(file) as string));
    if (!route) continue;
    const spec = KIT_ROUTES.find((r) => r.pattern === route.pattern);
    out.push({
      file: path.relative(projectRoot, path.join(pagesDir, file)).split(path.sep).join("/"),
      kitFile: `@cloudhal/astro-renderer/${path.relative(PACKAGE_ROOT, route.entrypoint).split(path.sep).join("/")}`,
      pattern: route.pattern,
      ...(spec?.switch ? { switch: spec.switch } : {}),
    });
  }
  return out;
}

/** The build error for `collisions`: each names both files and what to change. */
export function collisionMessage(collisions: readonly KitCollision[]): string {
  const lines = collisions.map(
    (c) =>
      `- ${c.file} and ${c.kitFile} both answer ${c.pattern}: remove ${c.file}, or ${
        c.switch ? `set kit.routes.${c.switch} to false` : "take kit out of cloudhal()"
      } in astro.config.mjs`,
  );
  return `cloudhal kit: project routes collide with the kit's injected routes (RFC-0050 §5):\n${lines.join("\n")}`;
}

/** What `setupKit` needs from Astro's `astro:config:setup` (its config, its hooks). */
export interface KitSetup {
  readonly root: URL;
  readonly srcDir: URL;
  /** `astro dev` (`cloudhal dev`). */
  readonly dev: boolean;
  injectRoute(route: { pattern: string; entrypoint: string; prerender: boolean }): void;
  addMiddleware(middleware: { entrypoint: string; order: "pre" | "post" }): void;
}

/**
 * #826: kit mode's Astro build options. Its `SITE_CSP` has `style-src 'self'`, so no stylesheet is
 * inlined as a `<style>` (Astro inlines small ones by default); projects outside kit mode keep
 * their own setting.
 */
export function kitBuildConfig(options: { readonly kit?: KitOptions | undefined }): {
  build?: { inlineStylesheets: "never" };
} {
  return options.kit ? { build: { inlineStylesheets: "never" } } : {};
}

/** Kit mode (see the module comment) for `cloudhal()`'s options; nothing without `kit`. */
export function setupKit(
  options: { readonly kit?: KitOptions | undefined; readonly target?: string | undefined },
  setup: KitSetup,
): void {
  if (!options.kit) return;
  const routes = kitRoutes(options.kit);
  const root = fileURLToPath(setup.root.href);
  const collisions = kitCollisions(
    root,
    path.join(fileURLToPath(setup.srcDir.href), "pages"),
    routes,
  );
  if (collisions.length > 0) throw new Error(collisionMessage(collisions));
  const prerender = !(options.target === "cloudflare" || setup.dev);
  for (const r of routes) setup.injectRoute({ ...r, prerender });
  setup.addMiddleware({ entrypoint: "@cloudhal/astro-renderer/locale-middleware", order: "post" });
}
