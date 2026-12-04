/**
 * The page's menus and chrome (RFC-0003, RFC-0025): the `primary` menu or the derived header, the
 * `footer` menu, the menus the page's chrome names, each with its active item, and their cache
 * tags (the header's categories first, then each menu's).
 */
import type { ContentEntry } from "@cloudhal/core-contracts";
import { type ResolvedChrome, resolveChrome } from "@cloudhal/core-ts/chrome";
import { archiveSummaries } from "../archive.ts";
import { termCacheTag } from "../cache-tags.ts";
import {
  type ActiveNavItem,
  type ActiveRoute,
  activeItem,
  derivedNavigation,
  markActive,
  markCurrent,
  navigationCacheTags,
} from "../navigation.ts";
import { notFoundPageIds } from "../not-found.ts";
import { loadTaxonomyIndex, type TaxonomyIndex, termAncestors } from "../taxonomy.ts";
import type { Resolved } from "./resolve.ts";
import type { ViewOptions } from "./types.ts";

export interface ViewMenus {
  /** The taxonomy index in the request's locale (an archive's own). */
  readonly index: TaxonomyIndex;
  /** The locale's entries, loaded only for the derived header's categories or related posts. */
  readonly all: ContentEntry[];
  readonly nav: ActiveNavItem[];
  readonly footer: ActiveNavItem[] | undefined;
  readonly chrome: ResolvedChrome;
  readonly menus: Record<string, ActiveNavItem[] | undefined>;
  /** The header's categories, then every menu's items: last in the response's cache tags. */
  readonly cacheTags: string[];
}

export async function loadMenus(r: Resolved, options: ViewOptions): Promise<ViewMenus> {
  const { source, site, locale, path, route } = r;
  const navOptions = options.collectionIndex ? { collectionIndex: options.collectionIndex } : {};
  const index = route.kind === "archive" ? route.index : await loadTaxonomyIndex(source, locale);
  const primary = await source.navigation("primary", locale, navOptions);
  const footerMenu = await source.navigation("footer", locale, navOptions);
  const derivedCategories = !primary && options.NAV_CATEGORIES;
  const needsEntries =
    derivedCategories || (route.kind === "entry" && (options.RELATED_POSTS ?? 0) > 0);
  const all = needsEntries ? await source.allEntries(locale) : [];
  const categories = derivedCategories
    ? archiveSummaries(
        index,
        all.filter((e) => e.status === "published"),
      ).filter((a) => a.taxonomy.key === "category" && !a.term.parentId)
    : [];
  // The active item: exact path, longest prefix, then the entry's category or collection.
  const activeRoute: ActiveRoute = {
    path,
    ...(route.kind === "entry" ? { entry: route.entry } : {}),
    ...(route.kind === "archive" ? { archiveTermId: route.archive.term.id } : {}),
  };
  const ancestors = (id: string) => {
    const term = index.terms.get(id);
    return term ? termAncestors(index, term).map((a) => a.id) : [];
  };
  // The derived header lists top-level pages, never the not-found page.
  const allPages = await source.pages();
  const notFoundIds = notFoundPageIds(allPages);
  const navPages = allPages.filter((p) => !notFoundIds.has(p.id));
  const navItems = primary
    ? markActive(primary, activeItem(primary, activeRoute, ancestors))
    : markCurrent(derivedNavigation(site, navPages, categories, locale), path);
  const footer = footerMenu
    ? markActive(footerMenu, activeItem(footerMenu, activeRoute, ancestors))
    : undefined;
  // RFC-0025: the page's header and footer, and the menus they name beyond primary and footer.
  // RFC-0050 §7: with the theme's block types, its own hero block can carry a transparent header.
  const page = route.kind === "page" ? route.page : undefined;
  const chrome = resolveChrome(site, page, options.blockTypes);
  const menus: Record<string, ActiveNavItem[] | undefined> = { primary: navItems, footer };
  const extraMenus = await Promise.all(
    chrome.menus
      .filter((key) => !(key in menus))
      .map(async (key) => [key, await source.navigation(key, locale, navOptions)] as const),
  );
  for (const [key, menu] of extraMenus)
    menus[key] = menu ? markActive(menu, activeItem(menu, activeRoute, ancestors)) : undefined;
  const cacheTags = [
    ...categories.map((a) => termCacheTag(a.term.id)),
    ...navigationCacheTags(primary),
    ...navigationCacheTags(footerMenu),
    ...extraMenus.flatMap(([, menu]) => navigationCacheTags(menu)),
  ];
  return { index, all, nav: navItems, footer, chrome, menus, cacheTags };
}
