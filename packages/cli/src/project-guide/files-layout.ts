/**
 * The older release layout as `cloudhal upgrade --files` (RFC-0050 §8) sees it: the files every
 * released blog starter (0.1.0–0.12.0) shipped that `@cloudhal/astro-renderer` serves in kit mode,
 * grouped the way they must move.
 *
 * - The route unit: the catch-all route, `Base.astro` and the four chrome components. They import
 *   each other, so they move together or not at all (invariant 5).
 * - The endpoints, by kit switch: a switch covers its root endpoint and its per-path twin.
 * - The locale middleware, and the package stylesheets (`tokens.css` among them).
 *
 * Each file names the kit hook that replaces an edit of it. Pure data (no imports but `zones.ts`).
 */
import { PACKAGE_CSS } from "./zones.ts";

export const ROUTE_FILE = "src/pages/[...path].astro";
export const BASE_LAYOUT = "src/layouts/Base.astro";

/** The route unit, the catch-all route first (each released starter shipped all six). */
export const ROUTE_UNIT: readonly string[] = [
  ROUTE_FILE,
  BASE_LAYOUT,
  "src/components/MenuPanel.astro",
  "src/components/NavLink.astro",
  "src/components/NavMenu.astro",
  "src/components/SearchDialog.astro",
];

export const MIDDLEWARE = "src/middleware.ts";

/** `cloudhal({ kit: { routes } })`'s switches, in the order the starter writes them. */
export const KIT_SWITCHES = ["rss", "llms", "search", "sitemap", "robots"] as const;
export type KitSwitch = (typeof KIT_SWITCHES)[number];
export type KitRoutes = Readonly<Record<KitSwitch, boolean>>;

/** Each switch's endpoint files in an older project: the root one, then its per-path twin. */
export const SWITCH_FILES: Readonly<Record<KitSwitch, readonly string[]>> = {
  rss: ["src/pages/rss.xml.ts", "src/pages/[...path]/rss.xml.ts"],
  llms: ["src/pages/llms.txt.ts", "src/pages/[...path]/llms.txt.ts"],
  search: ["src/pages/search.json.ts", "src/pages/[...path]/search.json.ts"],
  sitemap: ["src/pages/sitemap.xml.ts"],
  robots: ["src/pages/robots.txt.ts"],
};

/** A file in `public/` that answers a switch's root endpoint: that switch stays off. */
export const PUBLIC_TWINS: Readonly<Record<KitSwitch, string>> = {
  rss: "public/rss.xml",
  llms: "public/llms.txt",
  search: "public/search.json",
  sitemap: "public/sitemap.xml",
  robots: "public/robots.txt",
};

/** The patterns kit mode injects (the catch-all, then each switch's), as `integration/kit.ts`. */
export const KIT_PATTERNS: readonly { readonly pattern: string; readonly switch?: KitSwitch }[] = [
  { pattern: "/[...path]" },
  { pattern: "/rss.xml", switch: "rss" },
  { pattern: "/[...path]/rss.xml", switch: "rss" },
  { pattern: "/llms.txt", switch: "llms" },
  { pattern: "/[...path]/llms.txt", switch: "llms" },
  { pattern: "/search.json", switch: "search" },
  { pattern: "/[...path]/search.json", switch: "search" },
  { pattern: "/sitemap.xml", switch: "sitemap" },
  { pattern: "/robots.txt", switch: "robots" },
];

export const GLOBAL_CSS = "src/styles/global.css";
export const TOKENS_CSS = "src/styles/features/tokens.css";
export const FONTS_CSS = "src/styles/fonts.css";
export const FONT_FALLBACKS_CSS = "src/styles/font-fallbacks.css";
export const SITE_CSS = "src/styles/site.css";
export const ASTRO_CONFIG = "astro.config.mjs";
export const THEME_FILE = "src/theme.ts";

/** The package stylesheets an older project copies, `tokens.css` first. */
export const PLATFORM_CSS: readonly string[] = [
  TOKENS_CSS,
  ...PACKAGE_CSS.map((n) => `src/styles/features/${n}.css`),
];

/** The theme's own stylesheets the older `global.css` imports: user files, kept and imported. */
export const THEME_CSS: readonly string[] = [
  "src/styles/features/prose.css",
  "src/styles/features/article.css",
  "src/styles/features/search.css",
];

/** The templates the older route imported by path, with their `defineTheme` key and name. */
export const ROUTE_TEMPLATES: readonly { key: string; name: string; path: string }[] = [
  ["entry", "Article"],
  ["breadcrumbs", "Breadcrumbs"],
  ["postTerms", "PostTerms"],
  ["relatedPosts", "RelatedPosts"],
  ["archive", "Archive"],
  ["search", "Search"],
  ["notFound", "NotFound"],
].map(([key, name]) => ({
  key: key as string,
  name: name as string,
  path: `src/components/${name}.astro`,
}));

const LAYOUT_HOOK =
  "defineTheme's `layout` (wraps KitLayout and fills its slots: head, header, before-main, footer-region, footer, body-end), `head` and `bodyEnd` (bundled scripts only); CSS in src/styles/site.css";
const CHROME_HOOK =
  "the header, menus and footer are site data (MCP tools, cloudhal chrome); markup of your own through defineTheme's `layout` slots; CSS in src/styles/site.css";

/** The kit hook that replaces an edit of each file `upgrade --files` may move. */
export const KIT_HOOKS: Readonly<Record<string, string>> = {
  [ROUTE_FILE]:
    "defineTheme's `templates`, `components` and `blocks` (src/theme.ts); a header laid over your own hero block: `overlaysHeader` on its block type in src/blocks.ts (RFC-0050 §7); data hooks in src/settings.ts",
  [BASE_LAYOUT]: LAYOUT_HOOK,
  "src/components/MenuPanel.astro": CHROME_HOOK,
  "src/components/NavLink.astro": CHROME_HOOK,
  "src/components/NavMenu.astro": CHROME_HOOK,
  "src/components/SearchDialog.astro": `search settings are site data (MCP tools); ${CHROME_HOOK}`,
  [MIDDLEWARE]:
    "kit mode adds the locale middleware itself; middleware of your own stays in src/middleware.ts",
  ...Object.fromEntries(
    KIT_SWITCHES.flatMap((s) =>
      SWITCH_FILES[s].map((f) => [
        f,
        `kit.routes.${s} serves it; to keep your own, leave kit.routes.${s} false`,
      ]),
    ),
  ),
  ...Object.fromEntries(PLATFORM_CSS.map((f) => [f, "src/styles/site.css (imported last)"])),
  [GLOBAL_CSS]: "src/styles/site.css (imported last)",
  [ASTRO_CONFIG]: "cloudhal.json (media, analytics, comments)",
};
