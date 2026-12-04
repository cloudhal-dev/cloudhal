/**
 * The shapes of `@cloudhal/astro-renderer/view` (RFC-0050 §2, phase A): what a theme passes to
 * `loadView`, and the view it gets back.
 *
 * Phase A carries today's equivalents only, under the names phase C keeps:
 * - `ThemeView.layout` is exactly what the starter's catch-all route passes to `Base.astro`
 *   (`ViewLayoutProps`). Phase C's `KitLayoutProps` grows from it, so a theme spreading
 *   `{...view.layout}` into its layout keeps working.
 * - `ThemeView.t` is the theme's own words (`S`, its `strings()` result). Phase C's kit catalog
 *   widens it to `KitStrings & S`; the words read here (`ViewStrings`) stay required until then.
 * - `ViewOptions` is named after the theme modules' exports (`theme.ts`, `settings.ts`,
 *   `fonts.ts`, `icons.ts`), so phase D's `virtual:cloudhal/theme-data` namespace can be passed as
 *   it is. Every hook but `strings` is optional; a missing one means its feature is off or the
 *   renderer's default.
 */
import type { ContentEntry, Site } from "@cloudhal/core-contracts";
import type { PropsSchema } from "@cloudhal/core-ts/blocks";
import type { ResolvedChrome } from "@cloudhal/core-ts/chrome";
import type { IconSet } from "@cloudhal/core-ts/icons";
import type { CommentsView } from "../comments-view.ts";
import type { RenderedFields } from "../fields.ts";
import type { VirtualCloudhalConfig } from "../integration.ts";
import type { MediaContext } from "../media.ts";
import type { ActiveNavItem, CollectionIndexHook } from "../navigation.ts";
import type { RouteResult } from "../routing.ts";
import type { HeadMeta } from "../seo.ts";
import type { SurfaceEntryCard } from "../surfaces/tree.ts";
import type { EntryTaxonomy } from "../taxonomy.ts";

/** The words `loadView` itself prints or hands to the layout, in the page's language. */
export interface ViewStrings {
  readonly menu: string;
  readonly notFoundTitle: string;
  readonly yes: string;
  readonly no: string;
  readonly embargoed: (when: string) => string;
  readonly expired: (when: string) => string;
  readonly notTranslated: string;
  readonly machineTranslated: string;
  readonly machineReviewed: string;
  readonly readOriginal: string;
  readonly languages: string;
  readonly searchLabel: string;
  readonly searchPlaceholder: string;
  readonly search: string;
  readonly searchModal: unknown;
  readonly skipToContent: string;
  readonly mainMenu: string;
  readonly secondaryMenu: string;
  readonly closeMenu: string;
  readonly footerMenu: string;
  readonly legalMenu: string;
  readonly socialLinks: string;
  readonly builtWith: string;
  readonly announcement: string;
  readonly dismiss: string;
  readonly privacy: string;
  readonly consentNotice: string;
  readonly consentChoices: string;
  readonly consentOk: string;
  readonly consentAll: string;
  readonly consentEssential: string;
  readonly privacyPolicy: string;
  readonly copied: string;
  readonly linkCopied: string;
}

/** What `loadView` and `getStaticPaths` read from the project: its config and its theme's data. */
export interface ViewOptions<S extends ViewStrings = ViewStrings> {
  /** `virtual:cloudhal/config`. */
  readonly config: VirtualCloudhalConfig;
  /** The theme's words in a locale, with the site's own wording (`theme.config.strings`) over them. */
  readonly strings: (locale: string, overrides?: unknown) => S;
  /** Entries per archive page; default `DEFAULT_ARCHIVE_PAGE_SIZE`. */
  readonly ARCHIVE_PAGE_SIZE?: number | undefined;
  /** The derived header (no `primary` menu) lists the top-level categories too. */
  readonly NAV_CATEGORIES?: boolean | undefined;
  /** Related posts under an article; 0 or missing loads none. */
  readonly RELATED_POSTS?: number | undefined;
  /** Where the theme serves a collection's index, for collection menu items (RFC-0003 §7.1). */
  readonly collectionIndex?: CollectionIndexHook | undefined;
  /** The theme's design settings (RFC-0017), for the type pairing's font preloads. */
  readonly themeSettings?: PropsSchema | undefined;
  /** The theme's own icon drawings (RFC-0026 26d). */
  readonly iconSet?: IconSet | undefined;
  /** Each type pairing's font files, sent as a `Link` preload header (RFC-0023 §2). */
  readonly PAIRING_PRELOADS?: Readonly<Record<string, readonly string[]>> | undefined;
  /** Formats `PAIRING_PRELOADS` as the `Link` header; default `fontLinkHeader` (`./view`). */
  readonly fontLinkHeader?: ((hrefs: readonly string[]) => string) | undefined;
}

/** What `getStaticPaths` reads: any `ViewOptions` will do. */
export type StaticPathsOptions = Pick<ViewOptions, "config" | "ARCHIVE_PAGE_SIZE">;

/** One static path of the catch-all `[...path]` route. */
export interface StaticPath {
  readonly params: { readonly path: string | undefined };
}

/** The parts of the Astro global `loadView` reads and writes (the route passes `Astro`). */
export interface ViewAstro {
  readonly params: Readonly<Record<string, string | undefined>>;
  readonly url: URL;
  readonly request: Request;
  readonly response: { status?: number | undefined; readonly headers: Headers };
  readonly locals: object;
}

/** The header's search form, where the deployment answers searches (RFC-0019 §3, RFC-0029 §6). */
export interface ViewSearchForm<S extends ViewStrings = ViewStrings> {
  readonly label: string;
  readonly placeholder: string;
  readonly button: string;
  readonly modal: S["searchModal"];
  readonly query?: string;
}

/** Today's `Base.astro` props, as the starter's catch-all route passes them (phase C: `KitLayout`). */
export interface ViewLayoutProps<S extends ViewStrings = ViewStrings> {
  site: Site;
  meta: HeadMeta;
  nav: ActiveNavItem[];
  footer: ActiveNavItem[] | undefined;
  notice: { state: string; at: string; text: string } | undefined;
  translation:
    | { text: string; original?: { href: string; text: string; lang: string } }
    | undefined;
  languages:
    | {
        label: string;
        items: Array<{ locale: string; name: string; href: string; current: boolean }>;
      }
    | undefined;
  search: ViewSearchForm<S> | undefined;
  motion: string | undefined;
  chrome: ResolvedChrome;
  menus: Record<string, ActiveNavItem[] | undefined>;
  words: {
    skip: string;
    main: string;
    secondary: string;
    menu: string;
    closeMenu: string;
    footer: string;
    legal: string;
    social: string;
    credit: string;
  };
  barWords: {
    announcement: string;
    dismiss: string;
    privacy: string;
    consentNotice: string;
    consentChoices: string;
    consentOk: string;
    consentAll: string;
    consentEssential: string;
    privacyPolicy: string;
    copied: string;
    linkCopied: string;
  };
}

/** The routes a view renders; redirects and 410s are `Response`s, feeds 404 first. */
export type ViewRoute = Extract<
  RouteResult,
  { kind: "page" | "entry" | "archive" | "search" | "not-found" }
>;

/** Surface entry sources by section id, then data key (RFC-0020 §3). */
export type SurfaceSourceMap = Record<string, Record<string, SurfaceEntryCard[]>>;

/** Everything a theme draws one request from (RFC-0050 §2). */
export interface ThemeView<S extends ViewStrings = ViewStrings> {
  readonly route: ViewRoute;
  /** The `/menu` page (RFC-0025 §2): the phone menu, where the site has no page there. */
  readonly menu: boolean;
  /** The request's locale (the page may be shown in another one, `layout.meta.lang`). */
  readonly locale: string;
  readonly site: Site;
  readonly chrome: ResolvedChrome;
  /** `primary`, `footer` and every menu the chrome names, with the active item marked. */
  readonly menus: Record<string, ActiveNavItem[] | undefined>;
  readonly media: MediaContext;
  /** The localized head (`layout.meta`). */
  readonly head: HeadMeta;
  readonly layout: ViewLayoutProps<S>;
  readonly t: S;
  /** A page's content lists, by collection or section id. */
  readonly entries: Record<string, ContentEntry[]>;
  /** A page's surface entry sources. */
  readonly surfaces: SurfaceSourceMap;
  /** The footer region's surface entry sources (RFC-0025 §2). */
  readonly regionSources: SurfaceSourceMap;
  /** An entry's terms and breadcrumb trail. */
  readonly terms: EntryTaxonomy;
  readonly related: ContentEntry[];
  readonly comments: CommentsView | undefined;
  readonly fields: RenderedFields | undefined;
}
