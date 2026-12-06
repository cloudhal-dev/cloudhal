/**
 * The props of each part of a kit-mode page (RFC-0050 §6), built from the `ThemeView`: exactly
 * what the starter's catch-all route passed each template before kit mode, plus `view` (invariant
 * 4: a template that works today works in kit mode), and the package's own `Sections`, `/menu`
 * panel and `Comments`. The kit route (`../routes/page.astro`) only draws them, in this order:
 *
 * - `page`: `breadcrumbs` (RFC-0055 §3: when the theme sets `breadcrumbs: { pages: true }`, the
 *   trail has three steps or more and no Breadcrumb of the page draws it), then `sections`;
 * - `entry`: `breadcrumbs`, `entry`, `postTerms`, `relatedPosts`, then `comments`;
 * - `archive`, `search`, `not-found` (`notFound`): their template;
 * - the `/menu` page (no page there): `menu`, the kit's own;
 * - every route: `footerRegion` where the site places one.
 *
 * Worker-safe.
 */
import type { ContentEntry, Section } from "@cloudhal/core-contracts";
import type { BlockType } from "@cloudhal/core-ts/blocks";
import type { CommentsView } from "../comments-view.ts";
import { hasBreadcrumb, shownTrail } from "../trail.ts";
import type { KitTheme } from "./theme.ts";
import type { SurfaceSourceMap, ThemeView, ViewThemeStrings } from "./types.ts";

/** `Sections.astro`'s props. */
export interface SectionsProps {
  readonly sections: Section[];
  readonly entries: Record<string, ContentEntry[]>;
  readonly components: Readonly<Record<string, unknown>>;
  readonly blocks: Readonly<Record<string, unknown>>;
  readonly blockTypes: readonly BlockType[] | undefined;
  readonly media: ThemeView["media"];
  readonly surfaceSources: SurfaceSourceMap;
  /** RFC-0051 §4: where drops in these sections sit (the footer region's `footer`). */
  readonly where?: string;
}

type WithView<P> = P & { readonly view: ThemeView };

/** One request's parts and their props; a part the route does not show is absent. */
export interface PageParts {
  readonly sections?: SectionsProps;
  readonly breadcrumbs?: WithView<{ label: string; items: { name: string; href?: string }[] }>;
  readonly entry?: WithView<Record<string, unknown>>;
  readonly postTerms?: WithView<Record<string, unknown>>;
  readonly relatedPosts?: WithView<Record<string, unknown>>;
  /** The package's `Comments`, after the entry's parts. */
  readonly comments?: { readonly view: CommentsView | undefined };
  readonly archive?: WithView<Record<string, unknown>>;
  readonly search?: WithView<Record<string, unknown>>;
  readonly notFound?: WithView<Record<string, unknown>>;
  /** The kit's `/menu` page: its heading and `MenuPanel`'s props. */
  readonly menu?: { readonly title: string; readonly panel: Record<string, unknown> };
  readonly footerRegion?: SectionsProps;
}

/** The parts of one request's page (see the module comment). */
export function pageParts<S extends ViewThemeStrings>(
  v: ThemeView<S>,
  theme: Pick<KitTheme, "components" | "blocks" | "breadcrumbs">,
  blockTypes: readonly BlockType[] | undefined,
): PageParts {
  const view = v as unknown as ThemeView;
  const { route, locale, t, media, terms, trail } = v;
  // The theme's own words (its `strings.ts`), which the starter's templates were given
  const words = t as unknown as Readonly<Record<string, string>>;
  const { components, blocks } = theme;
  const sections = (
    list: Section[],
    entries: SectionsProps["entries"],
    sources: SurfaceSourceMap,
  ) => ({
    sections: list,
    entries,
    components,
    blocks,
    blockTypes,
    media,
    surfaceSources: sources,
  });
  const region = v.chrome.footer.region;
  // The footer region is the site's, not the page's: its Forms have no node to post under.
  const parts: Record<string, unknown> = region
    ? {
        footerRegion: {
          ...sections([region], {}, v.regionSources),
          media: { ...media, forms: undefined },
          where: "footer",
        },
      }
    : {};
  if (v.menu) parts.menu = menuPanel(view);
  // RFC-0055 §3: the route's trail, its first step named with the home word.
  const breadcrumbs = {
    label: words.breadcrumb as string,
    items: shownTrail(trail, words.breadcrumbHome as string),
    view,
  };
  if (route.kind === "page") {
    const own = hasBreadcrumb(route.page.sections);
    if (theme.breadcrumbs?.pages && trail.length >= 3 && !own) parts.breadcrumbs = breadcrumbs;
    parts.sections = sections(route.page.sections, v.entries, v.surfaces);
  }
  if (route.kind === "entry") {
    parts.breadcrumbs = breadcrumbs;
    parts.entry = {
      entry: route.entry,
      terms,
      locale,
      t,
      media,
      blocks,
      blockTypes,
      fields: v.fields,
      view,
    };
    parts.postTerms = { taxonomy: terms, locale, view };
    parts.relatedPosts = { title: words.related, entries: v.related, locale, media, view };
    parts.comments = { view: v.comments };
  }
  if (route.kind === "archive") parts.archive = { archive: route.archive, t, media, view };
  if (route.kind === "search") parts.search = { search: route.search, locale, t, view };
  if (route.kind === "not-found" && !v.menu)
    parts.notFound = { t, search: v.layout.search !== undefined, view };
  return parts as PageParts;
}

/** The `/menu` page's panel (RFC-0025 §2): the header's menus and search, as the starter drew it. */
function menuPanel(v: ThemeView): NonNullable<PageParts["menu"]> {
  const { chrome, menus, media, t } = v;
  const { nav, search } = v.layout;
  return {
    title: t.menu,
    panel: {
      iconWeight: media.icons?.weight,
      iconSet: media.icons?.set,
      nav: chrome.header.nav === "primary" ? nav : (menus[chrome.header.nav] ?? []),
      utility: chrome.header.utility ? (menus[chrome.header.utility] ?? []) : [],
      search,
      words: { main: t.mainMenu, secondary: t.secondaryMenu },
      idSuffix: "page",
    },
  };
}
