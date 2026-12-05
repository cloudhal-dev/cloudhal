/**
 * RFC-0055 §2: `ThemeView.pagination` for the routes that page: a term archive (`/…/page/<n>`)
 * and the search results (`?q=…&page=n`). Undefined elsewhere and on a single page. Pure.
 */
import { viewPagePath } from "../archive.ts";
import type { PaginationLinks } from "../kit-pagination.ts";
import { searchPageHref } from "../search.ts";
import type { ViewRoute } from "./types.ts";

export function routePagination(route: ViewRoute): PaginationLinks | undefined {
  if (route.kind === "archive" && route.archive.pages > 1) {
    const { archive } = route;
    return { page: archive.page, pages: archive.pages, href: (n) => viewPagePath(archive, n) };
  }
  if (route.kind === "search" && route.search.pages > 1) {
    const { search } = route;
    return {
      page: search.page,
      pages: search.pages,
      href: (n) => searchPageHref(search.query, n),
    };
  }
  return undefined;
}
