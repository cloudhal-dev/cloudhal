/**
 * The shapes of `@cloudhal/astro-renderer/view` (RFC-0050 §2): what a theme passes to `loadView`,
 * and the view it gets back.
 *
 * - `ThemeView.layout` is `KitLayout`'s props (phase C, `../kit-layout.ts`): a theme spreads
 *   `{...view.layout}` into `<KitLayout>`. It grew from phase A's `Base.astro` props by the theme
 *   hooks the package layout cannot import from the project (`iconSet`, `themeSettings`, the
 *   pairing's `fonts`), and the footer's `email`/`feed` words.
 * - `ThemeView.t` is `KitStrings & S`: the kit catalog's words (`../kit-words.ts`) under the
 *   theme's own (`S`, its `strings()` result), the site's overrides over both. A theme must carry
 *   only the words the kit does not (`ViewThemeStrings`); the kit's are optional.
 * - `ViewOptions` is named after the theme modules' exports (`theme.ts`, `settings.ts`,
 *   `fonts.ts`, `icons.ts`), so phase D's `virtual:cloudhal/theme-data` namespace can be passed as
 *   it is. Every hook but `strings` is optional; a missing one means its feature is off or the
 *   renderer's default.
 */
import type { ContentEntry, Site } from "@cloudhal/core-contracts";
import type { BlockType, PropsSchema } from "@cloudhal/core-ts/blocks";
import type { ResolvedChrome } from "@cloudhal/core-ts/chrome";
import type { IconSet } from "@cloudhal/core-ts/icons";
import type { MarkupVersion } from "@cloudhal/core-ts/surfaces";
import type { CommentsView } from "../comments-view.ts";
import type { RenderedFields } from "../fields.ts";
import type { VirtualCloudhalConfig } from "../integration.ts";
import type { KitBarWords, KitChromeWords, KitLayoutProps, KitSearchForm } from "../kit-layout.ts";
import type { PaginationLinks } from "../kit-pagination.ts";
import type { KitStrings } from "../kit-words.ts";
import type { MediaContext } from "../media.ts";
import type { ActiveNavItem, CollectionIndexHook } from "../navigation.ts";
import type { RouteResult } from "../routing.ts";
import type { HeadMeta } from "../seo.ts";
import type { SurfaceEntryCard } from "../surfaces/tree.ts";
import type { EntryTaxonomy } from "../taxonomy.ts";
import type { Trail } from "../trail.ts";

/** The words `loadView` reads that the kit catalog does not carry: the theme's own. */
export interface ViewThemeStrings {
  readonly notFoundTitle: string;
  readonly yes: string;
  readonly no: string;
}

/** Every word `loadView` reads or hands to the layout, in the page's language. */
export type ViewStrings = KitStrings & ViewThemeStrings;

/** What `loadView` and `getStaticPaths` read from the project: its config and its theme's data. */
export interface ViewOptions<S extends ViewThemeStrings = ViewThemeStrings> {
  /** `virtual:cloudhal/config`. */
  readonly config: VirtualCloudhalConfig;
  /**
   * The theme's words in a locale, with the site's own wording (`theme.config.strings`) over them.
   * They go over the kit's (`kitStrings`); a kit word the theme carries is the theme's.
   */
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
  /**
   * The theme's block types (`src/blocks.ts`, RFC-0050 §7): a page whose first section is a block
   * whose type declares `overlaysHeader` can carry a transparent header. Without them only
   * built-in surfaces can (the header stays solid over a theme's hero).
   */
  readonly blockTypes?: readonly BlockType[] | undefined;
  /**
   * RFC-0052 §6: the markup version the page's surfaces render in (`defineTheme({ markup })`, which
   * kit mode passes here); 1 when left out.
   */
  readonly markup?: MarkupVersion | undefined;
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
export type ViewSearchForm = KitSearchForm;

/**
 * What `loadView` hands `KitLayout` (`KitLayoutProps`), with every field it always fills
 * required: a theme spreads it, `{...view.layout}`.
 */
export type ViewLayoutProps = Omit<
  KitLayoutProps,
  "footer" | "notice" | "translation" | "languages" | "search" | "motion" | "chrome" | "menus"
> &
  Required<
    Pick<
      KitLayoutProps,
      "footer" | "notice" | "translation" | "languages" | "search" | "motion" | "chrome" | "menus"
    >
  > & {
    readonly words: KitChromeWords;
    readonly barWords: KitBarWords;
  };

/** The routes a view renders; redirects and 410s are `Response`s, feeds 404 first. */
export type ViewRoute = Extract<
  RouteResult,
  { kind: "page" | "entry" | "archive" | "search" | "not-found" }
>;

/** Surface entry sources by section id, then data key (RFC-0020 §3). */
export type SurfaceSourceMap = Record<string, Record<string, SurfaceEntryCard[]>>;

/** Everything a theme draws one request from (RFC-0050 §2). */
export interface ThemeView<S extends ViewThemeStrings = ViewThemeStrings> {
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
  readonly layout: ViewLayoutProps;
  /** The kit's words under the theme's, the site's overrides over both. */
  readonly t: KitStrings & S;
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
  /**
   * RFC-0055 §2: an archive's or search results' pages, for `KitPagination`; undefined on other
   * routes and on a single page.
   */
  readonly pagination: PaginationLinks | undefined;
  /**
   * RFC-0055 §3: where the page sits, home first (`routeTrail`): the head's `BreadcrumbList`, the
   * kit's breadcrumbs part and a Breadcrumb all draw this list.
   */
  readonly trail: Trail;
}
