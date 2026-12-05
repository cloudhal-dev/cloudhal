/**
 * Theme hooks (RFC-0050 §6): what a theme hands the kit, and how kit mode reads it.
 *
 * - `defineTheme({ templates, components, blocks, layout, head, bodyEnd, statusPage, markup,
 *   breadcrumbs })` is
 *   the optional default export of `src/theme.ts`. It only checks names (and `markup`'s value) and
 *   returns its argument: a theme that keeps today's named exports (`components`, `blocks`, and
 *   `templates`, the one addition kit mode needs) works too (`kitTheme`).
 * - `markup` (RFC-0052 §6) is the markup version surfaces render in: 1 (the default) or 2, the
 *   accessible structures (Tabs as a tablist). The kit puts it on the pages' `MediaContext`; feeds
 *   and `llms.txt` stay on 1, and the site Worker reports it in `/__cloudhal/features`.
 * - Data hooks (`ARCHIVE_PAGE_SIZE`, `NAV_CATEGORIES`, `RELATED_POSTS`, `collectionIndex`) and the
 *   other `ViewOptions` come from the data files (`virtual:cloudhal/theme-data`: `blocks.ts`,
 *   `settings.ts`, `fonts.ts`, `icons.ts`, `strings.ts`) first, then from `theme.ts`'s named
 *   exports, today's place for them (`kitViewOptions`). Endpoints read only the data files, and
 *   load `theme.ts` lazily for a hook the data files lack (`dataHook`).
 * - `head` and `bodyEnd` are components drawn at the end of `<head>` and `<body>`. `SITE_CSP`
 *   blocks inline code, so only bundled `<script>`s (Astro's default) reach the page: an inline
 *   one is left out with a warning (`./hooks.ts`).
 *
 * Worker-safe.
 */
import type { BlockType } from "@cloudhal/core-ts/blocks";
import type { MarkupVersion } from "@cloudhal/core-ts/surfaces";
import type { VirtualCloudhalConfig } from "../integration.ts";
import type { StatusPageHook } from "../status-hook.ts";
import type { ViewOptions, ViewThemeStrings } from "./types.ts";

/** An Astro component, as a project's `.astro` default import types it. */
export type ThemeComponent = (...args: never[]) => unknown;

/** The template keys, in the order the kit draws an entry route's parts. */
export const TEMPLATE_KEYS = [
  "breadcrumbs",
  "entry",
  "postTerms",
  "relatedPosts",
  "archive",
  "search",
  "notFound",
] as const;
export type TemplateKey = (typeof TEMPLATE_KEYS)[number];

/**
 * The theme's templates, by route kind (`not-found` is `notFound`). Each gets exactly the props
 * the starter's route passed it, plus `view` (`./templates.ts`). A missing one draws nothing.
 */
export type ThemeTemplates = Readonly<Partial<Record<TemplateKey, ThemeComponent>>>;

export interface ThemeDefinition {
  readonly templates?: ThemeTemplates | undefined;
  /** Section kinds drawn by the theme's own components (today's `SectionComponents`). */
  readonly components?: Readonly<Record<string, unknown>> | undefined;
  /** Block types drawn by the theme's own components (today's `BlockComponents`). */
  readonly blocks?: Readonly<Record<string, unknown>> | undefined;
  /** Wraps `<KitLayout {...props}>` and passes its slots on; gets `view` too. */
  readonly layout?: ThemeComponent | undefined;
  /** Drawn at the end of `<head>`, with `view`: bundled scripts only. */
  readonly head?: ThemeComponent | undefined;
  /** Drawn at the end of `<body>`, with `view`: bundled scripts only. */
  readonly bodyEnd?: ThemeComponent | undefined;
  /** RFC-0043 §1.7: the status pages' hook (`status-hook.ts`). */
  readonly statusPage?: StatusPageHook | undefined;
  /** RFC-0052 §6: the markup version surfaces render in; 1 when left out. */
  readonly markup?: MarkupVersion | undefined;
  /**
   * RFC-0055 §3: where the kit draws the breadcrumbs part. Entries always have it; `pages: true`
   * adds it to pages whose trail has three steps or more (home, a page above, the page).
   */
  readonly breadcrumbs?: ThemeBreadcrumbs | undefined;
}

/** `defineTheme`'s `breadcrumbs` (RFC-0055 §3). */
export interface ThemeBreadcrumbs {
  readonly pages?: boolean | undefined;
}

const DEFINITION_KEYS = new Set([
  "templates",
  "components",
  "blocks",
  "layout",
  "head",
  "bodyEnd",
  "statusPage",
  "markup",
  "breadcrumbs",
]);
const TEMPLATES = new Set<string>(TEMPLATE_KEYS);

/** The markup versions a theme may ask for (RFC-0052 §6). */
export const MARKUP_VERSIONS: readonly MarkupVersion[] = [1, 2];

/** `markup` as given, `undefined` when left out; throws on anything but 1 or 2. */
export function markupOf(value: unknown, where: string): MarkupVersion | undefined {
  if (value === undefined) return undefined;
  if ((MARKUP_VERSIONS as readonly unknown[]).includes(value)) return value as MarkupVersion;
  throw new Error(
    `${where}: markup must be 1 or 2 (RFC-0052 §6), not ${JSON.stringify(value) ?? String(value)}`,
  );
}

/** The theme, as `src/theme.ts`'s default export. Throws on a name or `markup` it does not know. */
export function defineTheme<const T extends ThemeDefinition>(theme: T): T {
  const unknown = [
    ...Object.keys(theme).filter((k) => !DEFINITION_KEYS.has(k)),
    ...Object.keys(theme.templates ?? {})
      .filter((k) => !TEMPLATES.has(k))
      .map((k) => `templates.${k}`),
  ];
  if (unknown.length > 0)
    throw new Error(
      `defineTheme: unknown ${unknown.join(", ")} (known: ${[...DEFINITION_KEYS].join(", ")}; templates: ${TEMPLATE_KEYS.join(", ")})`,
    );
  markupOf(theme.markup, "defineTheme");
  return theme;
}

/** What kit mode draws a page with: the default export's fields, else today's named exports. */
export interface KitTheme {
  readonly templates: ThemeTemplates;
  readonly components: Readonly<Record<string, unknown>>;
  readonly blocks: Readonly<Record<string, unknown>>;
  readonly layout?: ThemeComponent | undefined;
  readonly head?: ThemeComponent | undefined;
  readonly bodyEnd?: ThemeComponent | undefined;
  /** RFC-0052 §6: the default export's `markup`, else the named export, else 1. */
  readonly markup: MarkupVersion;
  /** RFC-0055 §3: the default export's `breadcrumbs`. */
  readonly breadcrumbs?: ThemeBreadcrumbs | undefined;
}

type Module = Readonly<Record<string, unknown>>;

/**
 * The key under which `virtual:cloudhal/theme` adds the templates an older starter's catch-all
 * route imported by path (`integration/kit.ts`), for a `src/theme.ts` that names no `templates`
 * (RFC-0050 §8.4). Not a valid identifier, so no named export of `theme.ts` can shadow it.
 */
export const ROUTE_TEMPLATES_KEY = "cloudhal:routeTemplates";

/**
 * The theme of `virtual:cloudhal/theme` (the module's exports, `default` among them). Templates:
 * the default export's, else the named export, else the files an older starter's route imported.
 * `markup`: the default export's, else a named `markup` export, else 1.
 */
export function kitTheme(mod: Module): KitTheme {
  const def = (mod.default ?? {}) as ThemeDefinition;
  return {
    templates:
      def.templates ??
      (mod.templates as ThemeTemplates | undefined) ??
      (mod[ROUTE_TEMPLATES_KEY] as ThemeTemplates | undefined) ??
      {},
    components: def.components ?? (mod.components as Module | undefined) ?? {},
    blocks: def.blocks ?? (mod.blocks as Module | undefined) ?? {},
    layout: def.layout,
    head: def.head,
    bodyEnd: def.bodyEnd,
    markup: themeMarkup(mod),
    ...(def.breadcrumbs ? { breadcrumbs: def.breadcrumbs } : {}),
  };
}

/** The theme module's markup version (`kitTheme`'s; the site Worker's features answer reads it). */
export function themeMarkup(mod: Module): MarkupVersion {
  const def = (mod.default ?? {}) as ThemeDefinition;
  return markupOf(def.markup ?? mod.markup, "src/theme.ts") ?? 1;
}

/** The data hooks a theme may set; `settings.ts` is their place in a thin project. */
export const DATA_HOOKS = [
  "ARCHIVE_PAGE_SIZE",
  "NAV_CATEGORIES",
  "RELATED_POSTS",
  "collectionIndex",
] as const;

/** Every `ViewOptions` field the theme supplies, by its export name. */
const VIEW_HOOKS = [
  ...DATA_HOOKS,
  "strings",
  "themeSettings",
  "iconSet",
  "PAIRING_PRELOADS",
  "fontLinkHeader",
  "blockTypes",
] as const;

/** One hook: the data files' export, else `theme.ts`'s named export. */
export function hookOf(name: string, data: Module, theme: Module = {}): unknown {
  return data[name] ?? theme[name];
}

/**
 * `loadView`'s options in kit mode: each hook from the data files (`virtual:cloudhal/theme-data`),
 * else from `theme.ts`'s named exports (`virtual:cloudhal/theme`). `strings` is required.
 */
export function kitViewOptions(
  config: VirtualCloudhalConfig,
  data: Module,
  theme: Module = {},
): ViewOptions<ViewThemeStrings> {
  const options: Record<string, unknown> = { config };
  for (const name of VIEW_HOOKS) {
    const value = hookOf(name, data, theme);
    if (value !== undefined) options[name] = value;
  }
  if (typeof options.strings !== "function")
    throw new Error(
      "cloudhal kit: the theme exports no `strings(locale, overrides)` (src/strings.ts, or src/theme.ts)",
    );
  return options as unknown as ViewOptions<ViewThemeStrings>;
}

/**
 * An endpoint's data hook: the data files' export, else `theme.ts`'s named export, which is loaded
 * (lazily, `virtual:cloudhal/theme-hooks`) only when the data files lack it.
 */
export async function dataHook(
  name: (typeof DATA_HOOKS)[number],
  data: Module,
  loadTheme: () => Promise<Module>,
): Promise<unknown> {
  return data[name] ?? (await loadTheme())[name];
}

/** The theme's block types, for `Sections` and `overlaysHeader` (RFC-0050 §7). */
export function themeBlockTypes(data: Module): readonly BlockType[] | undefined {
  return data.blockTypes as readonly BlockType[] | undefined;
}
