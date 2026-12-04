/**
 * The request's route (RFC-0050 §2; RFC-0002 §7 order): the source, the locale, the route with the
 * `default-with-notice` fallback, the answers that are a `Response` (not published, the locale
 * 301, site redirects, 410), the 404 with the site's own page, and search's headers.
 */

import { getSource } from "@cloudhal/astro-renderer/runtime";
import type { Site } from "@cloudhal/core-contracts";
import { DEFAULT_ARCHIVE_PAGE_SIZE } from "../archive.ts";
import { type CommentsView, loadComments } from "../comments-view.ts";
import type { CloudhalRendererConfig } from "../integration.ts";
import { localeRequest, localizedPath } from "../locales.ts";
import { notFoundPage, notFoundPageIds } from "../not-found.ts";
import { type RouteResult, resolveRoute, staticPaths } from "../routing.ts";
import type { GraphSource } from "../source.ts";
import { statusPage } from "../status-page.ts";
import type { StaticPath, StaticPathsOptions, ViewAstro, ViewRoute } from "./types.ts";

/** A resolved request that renders. */
export interface Resolved {
  readonly source: GraphSource;
  readonly site: Site;
  /** The request's locale and its path without the locale prefix. */
  readonly locale: string;
  readonly path: string;
  readonly route: ViewRoute;
  /** The locale the page is shown in: `locale`, or the default under `default-with-notice`. */
  readonly shownIn: string;
  readonly isMenu: boolean;
  readonly notFound: boolean;
  readonly comments: CommentsView | undefined;
}

/**
 * Every page, entry and archive page in every locale this host serves, and `/menu` in each
 * (RFC-0025 §2), unless the site has a page there.
 */
export async function getStaticPaths(options: StaticPathsOptions): Promise<StaticPath[]> {
  const perPage = options.ARCHIVE_PAGE_SIZE ?? DEFAULT_ARCHIVE_PAGE_SIZE;
  const source = await getSource(options.config);
  const site = await source.site();
  const { pages } = await staticPaths(source, { perPage });
  // RFC-0025 §2: the phone menu's page, unless the site has a page there.
  if (!pages.includes("/menu")) pages.push("/menu");
  // RFC-0033: every other locale on this host under its prefix (archives follow in a later step).
  const domains = site.localization?.domains ?? {};
  const urls = pages.map((p) => localizedPath(site, site.defaultLocale, p));
  for (const locale of site.locales)
    if (locale !== site.defaultLocale && domains[locale] === undefined)
      for (const p of [...(await staticPaths(source, { perPage, locale })).pages, "/menu"])
        urls.push(localizedPath(site, locale, p));
  return [...new Set(urls)].map((path) => ({
    params: { path: path === "/" ? undefined : path.slice(1) },
  }));
}

/** The route a request asks for, or the `Response` that answers it. */
export async function resolveRequest(
  astro: ViewAstro,
  options: StaticPathsOptions,
): Promise<Resolved | Response> {
  const { config } = options;
  const perPage = options.ARCHIVE_PAGE_SIZE ?? DEFAULT_ARCHIVE_PAGE_SIZE;
  const source: GraphSource | undefined = await getSource(config, astro);
  // RFC-0043 §1.8: on Cloudflare and in dev the renderer answers before this; the fallback is its page.
  if (!source) return statusPage("not-published", { locale: "en", now: Date.now() });
  const site = await source.site();
  const requested = astro.params.path ? `/${astro.params.path}` : "/";
  // RFC-0033 §4: the locale is in the path prefix or the host; a non-canonical locale URL moves.
  const lr = localeRequest(site, astro.url.host, requested);
  if (lr.redirect !== undefined)
    return new Response(null, {
      status: 301,
      headers: { location: `${lr.redirect}${astro.url.search}` },
    });
  const locale = lr.locale;
  const path = lr.path;
  const shown = await routeShown(source, site, { path, locale, perPage, search: astro.url.search });
  let route: RouteResult = shown.route;
  let shownIn = shown.shownIn;
  if (route.kind === "redirect")
    return new Response(null, {
      status: route.status,
      headers: {
        location: route.location.startsWith("/")
          ? localizedPath(site, locale, route.location)
          : route.location,
      },
    });
  if (route.kind === "gone") return new Response(null, { status: 410 });
  // RFC-0025 §2: `/menu` is the phone menu as a page (the menu link's target without JavaScript),
  // unless the site has a page there.
  const isMenu = route.kind === "not-found" && path === "/menu";
  // Reader comments (RFC-0007): tags the response `cloudhal-comments-<id>` and reads the thread;
  // `?comments=<n>` past the last page is a miss.
  const comments =
    route.kind === "entry"
      ? // the comments backend reads `commentsScript`, `comments` and `dataDir` only when present
        await loadComments(config as CloudhalRendererConfig, astro, route.entry, { locale, site })
      : undefined;
  // A miss (RFC-0033 §4) answers 404 in the request's locale: the site's page at `/404` (its
  // translation, or the original under `default-with-notice`), else the theme's NotFound.
  // The authored page answers 404 at its own path too.
  const notFound =
    (!isMenu && (route.kind === "not-found" || route.kind === "feed")) ||
    comments?.notFound === true ||
    (route.kind === "page" && notFoundPageIds(await source.pages()).has(route.page.id));
  if (notFound) {
    astro.response.status = 404;
    const authored = route.kind === "page" ? route.page : await notFoundPage(source, site, locale);
    route = authored ? { kind: "page", page: authored } : { kind: "not-found" };
    shownIn = authored?.locale ?? locale;
  }
  // Search results (RFC-0019 §3) are per query: never in the edge cache, never in search engines.
  if (route.kind === "search") {
    astro.response.headers.set("cache-control", "no-store");
    astro.response.headers.set("cloudflare-cdn-cache-control", "no-store");
    astro.response.headers.set("x-robots-tag", "noindex");
  }
  return {
    source,
    site,
    locale,
    path,
    route: viewRoute(route),
    shownIn,
    isMenu,
    notFound,
    comments,
  };
}

/**
 * The route in the request's locale. RFC-0033 §4: a site may show a missing translation in its
 * original language, with a notice, never indexed and never in `hreflang` (`localization.fallback`).
 */
async function routeShown(
  source: GraphSource,
  site: Site,
  request: { path: string; locale: string; perPage: number; search: string },
): Promise<{ route: RouteResult; shownIn: string }> {
  const { path, locale, perPage, search } = request;
  const route = await resolveRoute(source, path, { perPage, search, locale });
  if (
    route.kind === "not-found" &&
    locale !== site.defaultLocale &&
    site.localization?.fallback === "default-with-notice"
  ) {
    const original = await resolveRoute(source, path, {
      perPage,
      search,
      locale: site.defaultLocale,
    });
    if (original.kind === "page" || original.kind === "entry")
      return { route: original, shownIn: site.defaultLocale };
  }
  return { route, shownIn: locale };
}

/** A feed route is always a miss (a 404 page) by now; this only tells the type checker. */
function viewRoute(route: Exclude<RouteResult, { kind: "redirect" | "gone" }>): ViewRoute {
  if (route.kind === "feed") throw new Error("cloudhal: a feed route reached the view");
  return route;
}
