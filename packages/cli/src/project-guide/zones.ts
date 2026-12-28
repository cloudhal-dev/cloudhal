/**
 * The zone rules of RFC-0049 §1: who owns each path of a site project. They are the input of
 * `scripts/starter-index.ts`, which writes every released starter file's zone and hook into the
 * starter index; `starter-index.ts` answers from that index and these fixed rules. No globs: exact
 * paths, plus a few fixed prefixes for the user, merged, generated and data zones.
 *
 * - `user`: the owner's code; releases never write it. Any path no released starter ships is user.
 * - `platform`: our code, copied once; it keeps working unedited. Each path names its hook, the
 *   way to get the change without editing the file.
 * - `merged`: owner content plus a part that tools own.
 * - `generated`: tools write it.
 * - `data`: content and local state, never handled as code (and never read by these tools).
 *
 * Paths are project-relative with `/` separators.
 */

export const ZONES = ["user", "platform", "merged", "generated", "data"] as const;
export type Zone = (typeof ZONES)[number];

/** A path's zone, and for a platform file the hook to use instead of editing it. */
export interface ZoneRule {
  readonly zone: Zone;
  readonly hook?: string;
}

const BLOCK_HOOK = "a block type (cloudhal-theme-block) or theme.ts components";
const ROUTE_HOOK =
  "site data through the MCP tools (cloudhal mcp), or a route of your own under src/pages/";
const CSS_HOOK = "src/styles/site.css";
const CHROME_HOOK =
  "menus and the header and footer are site data (MCP tools, cloudhal chrome); CSS in src/styles/site.css";
const REQUEST_HOOK = "no hook yet: write a feature request instead of a patch";

/** Stylesheets that style package markup: an owner's CSS goes in `site.css` instead. */
export const PACKAGE_CSS = [
  "ambient",
  "blocks",
  "carousel",
  "chrome-menus",
  "chrome",
  "comments",
  "icons",
  "languages",
  "live-surfaces",
  "motion-effects",
  "motion-scroll",
  "motion",
  "overlays",
  "search-dialog",
  "surface-media",
  "surfaces",
];

const ROUTES = [
  "src/pages/[...path]/llms.txt.ts",
  "src/pages/[...path]/rss.xml.ts",
  "src/pages/[...path]/search.json.ts",
  "src/pages/llms.txt.ts",
  "src/pages/robots.txt.ts",
  "src/pages/rss.xml.ts",
  "src/pages/search.json.ts",
  "src/pages/sitemap.xml.ts",
];

/** Every platform path a released starter ships, with its hook. */
export const PLATFORM_HOOKS: Readonly<Record<string, string>> = {
  "src/pages/[...path].astro": BLOCK_HOOK,
  ...Object.fromEntries(ROUTES.map((p) => [p, ROUTE_HOOK])),
  "src/layouts/Base.astro":
    "theme.ts components and settings.ts design settings; the header and footer are site data (cloudhal chrome); CSS in src/styles/site.css",
  "src/middleware.ts": REQUEST_HOOK,
  "src/env.d.ts": "type declarations of your own in a new .d.ts file under src/",
  "src/components/MenuPanel.astro": CHROME_HOOK,
  "src/components/NavLink.astro": CHROME_HOOK,
  "src/components/NavMenu.astro": CHROME_HOOK,
  "src/components/SearchDialog.astro": `search settings are site data (MCP tools); CSS in ${CSS_HOOK}`,
  "src/styles/global.css": `${CSS_HOOK} (global.css imports it last)`,
  "src/styles/font-fallbacks.css": "src/fonts.ts and src/styles/fonts.css (this file is generated)",
  "src/styles/features/tokens.css": `the site's design tokens (MCP tools, settings.ts); CSS in ${CSS_HOOK}`,
  ...Object.fromEntries(PACKAGE_CSS.map((n) => [`src/styles/features/${n}.css`, CSS_HOOK])),
  "public/_headers": REQUEST_HOOK,
  "astro.config.mjs": `cloudhal.json (media, analytics, comments); otherwise ${REQUEST_HOOK}`,
  "tsconfig.json": REQUEST_HOOK,
  ".yarnrc.yml": REQUEST_HOOK,
};

/**
 * The platform paths this CLI's own starter ships: since RFC-0050 phase D the thin layout, a few
 * configuration files (the package serves the routes, the layout and the platform CSS). The
 * managed AGENTS.md block names these. The other `PLATFORM_HOOKS` paths are older releases'; they
 * stay platform in a project that still has them, and `cloudhal doctor` names each with its hook.
 * The starter-index test keeps this list equal to the starter's platform files.
 */
export const STARTER_PLATFORM_PATHS: ReadonlySet<string> = new Set([
  "src/env.d.ts",
  "src/styles/global.css",
  "src/styles/font-fallbacks.css",
  "public/_headers",
  "astro.config.mjs",
  "tsconfig.json",
  ".yarnrc.yml",
]);

/** The owner's stable slots and theme templates (exact paths). */
export const USER_PATHS: ReadonlySet<string> = new Set([
  "src/blocks.ts",
  "src/theme.ts",
  "src/settings.ts",
  "src/strings.ts",
  "src/fonts.ts",
  "src/icons.ts",
  "src/DESIGN.md",
  ...[
    "Archive",
    "Article",
    "Breadcrumbs",
    "EntryList",
    "LatestPosts",
    "NotFound",
    "PostTerms",
    "RelatedPosts",
    "Search",
  ].map((n) => `src/components/${n}.astro`),
  "src/styles/fonts.css",
  "src/styles/features/prose.css",
  "src/styles/features/article.css",
  "src/styles/features/search.css",
  "src/styles/site.css",
  "README.md",
]);

/** User trees: the block components, `public/` (but `_headers`, platform) and `skills/`. */
export const USER_PREFIXES: readonly string[] = ["src/components/blocks/", "public/", "skills/"];

/** Files with a part tools own. */
export const MERGED_PATHS: ReadonlySet<string> = new Set([
  "AGENTS.md",
  "CLAUDE.md",
  "package.json",
  "pnpm-workspace.yaml",
  ".gitignore",
  "cloudhal.json",
  "wrangler.jsonc",
]);

/** The part of each merged file that tools own (the AGENTS.md block lists them; same keys). */
export const MERGED_TOOL_PARTS: Readonly<Record<string, string>> = {
  "AGENTS.md": "the block between the cloudhal-agent-rules markers",
  "CLAUDE.md": "the `@AGENTS.md` line",
  "package.json":
    "the platform dependency set (`@cloudhal/*`, `astro`, `@astrojs/cloudflare`, `wrangler`, Tailwind, `better-sqlite3`)",
  "pnpm-workspace.yaml": "`allowBuilds` and `minimumReleaseAgeExclude`",
  ".gitignore": "the lines the starter ships",
  "cloudhal.json": "`siteId` and `domains`",
  "wrangler.jsonc":
    "all of it but the names in a Deploy-button project (`cloudhal deploy` rewrites it)",
};

export const GENERATED_PATHS: ReadonlySet<string> = new Set(["cloudhal.ownership.json"]);
export const GENERATED_PREFIXES: readonly string[] = [
  ".agents/skills/cloudhal-",
  ".claude/skills/cloudhal-",
];
export const DATA_PREFIXES: readonly string[] = [".cloudhal/"];

/** Build output and version control: in no zone, never walked. */
export const IGNORED_PREFIXES: readonly string[] = [
  "node_modules/",
  "dist/",
  ".astro/",
  ".wrangler/",
  ".cloudflare/",
  ".git/",
];
/** OS metadata files, skipped wherever they appear (as the theme check does). */
export const IGNORED_BASENAMES: ReadonlySet<string> = new Set([
  ".DS_Store",
  "Thumbs.db",
  "desktop.ini",
]);

const under = (p: string, prefixes: readonly string[]) => prefixes.some((x) => p.startsWith(x));
const basename = (p: string) => p.slice(p.lastIndexOf("/") + 1);

/** True for build output, `.git/` and OS metadata: these paths have no zone. */
export function isIgnored(p: string): boolean {
  return under(`${p}/`, IGNORED_PREFIXES) || IGNORED_BASENAMES.has(basename(p));
}

/**
 * The explicit rule for `p`, or `undefined` when no rule names it (a project treats that as
 * `user`; the index script refuses it, so a person classifies every shipped path). Ignored paths
 * have no rule.
 */
export function ruleFor(p: string): ZoneRule | undefined {
  if (isIgnored(p)) return undefined;
  if (under(p, DATA_PREFIXES)) return { zone: "data" };
  if (GENERATED_PATHS.has(p) || under(p, GENERATED_PREFIXES)) return { zone: "generated" };
  if (MERGED_PATHS.has(p)) return { zone: "merged" };
  const hook = Object.hasOwn(PLATFORM_HOOKS, p) ? PLATFORM_HOOKS[p] : undefined;
  if (hook !== undefined) return { zone: "platform", hook };
  if (USER_PATHS.has(p) || under(p, USER_PREFIXES)) return { zone: "user" };
  return undefined;
}
