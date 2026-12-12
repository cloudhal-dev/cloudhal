// RFC-0050 §5: the kit's `/[...path]/rss.xml` (`kit.routes.rss`), injected in kit mode: the
// starter's `src/pages/[...path]/rss.xml.ts`, moved into the package. `ARCHIVE_PAGE_SIZE` comes
// from `virtual:cloudhal/theme-data`.
import config from "virtual:cloudhal/config";
import data from "virtual:cloudhal/theme-data";
import { loadTheme } from "virtual:cloudhal/theme-hooks";
import { getSource } from "@cloudhal/astro-renderer/runtime";
import type { APIRoute } from "astro";
import { addCacheTags, listCacheTag, nodeCacheTag, termCacheTag } from "../cache-tags.ts";
import { archiveFeedXml, FEED_LIMIT, feedEntries } from "../feeds.ts";
import { localeFeedXml } from "../locale-feeds.ts";
import { localeRequest, localeUrl, localizedPath } from "../locales.ts";
import { loadAssetIndex } from "../media.ts";
import { resolveRoute, staticPaths } from "../routing.ts";
import { siteOrigin } from "../seo.ts";
import { statusPlain } from "../status-page.ts";
import { dataHook } from "../view/theme.ts";

const SUFFIX = "/rss.xml";

/** Entries per archive page: `settings.ts`, else `theme.ts`'s named export (RFC-0050 §6). */
async function perPage(): Promise<{ perPage?: number }> {
  const size = await dataHook("ARCHIVE_PAGE_SIZE", data, loadTheme);
  return typeof size === "number" ? { perPage: size } : {};
}

/**
 * Static builds: one feed per served archive of a taxonomy with `feed: true`, in every locale on
 * this host, and each other locale's site feed (`/<locale>/rss.xml`, RFC-0033). The paths include
 * each collection's feed (`<prefix>/rss.xml`, RFC-0042 §5): this route answers 404 for it and the
 * renderer's middleware answers with the feed.
 */
export async function getStaticPaths() {
  const source = await getSource(config);
  const site = await source.site();
  const domains = site.localization?.domains ?? {};
  const paths: string[] = [];
  for (const locale of site.locales) {
    if (domains[locale] !== undefined) continue;
    const { feeds } = await staticPaths(source, { ...(await perPage()), locale });
    paths.push(...feeds.map((p) => localizedPath(site, locale, p.slice(0, -SUFFIX.length))));
    const home = localizedPath(site, locale, "/");
    if (home !== "/") paths.push(home);
  }
  return [...new Set(paths)].map((p) => ({ params: { path: p.slice(1) } }));
}

/**
 * A category's or tag's RSS feed (`<basePath>/<slug>/rss.xml`, RFC-0002 §7), or a locale's site
 * feed (`/<locale>/rss.xml`), in the locale of the path or host. Old slugs follow their redirects
 * (prefix redirects carry `/rss.xml` along); retired terms answer 410.
 */
export const GET: APIRoute = async ({ request, url, params }) => {
  const headers = new Headers();
  const source = await getSource(config, { request, response: { headers } });
  if (!source) return statusPlain("not-published", { locale: "en", now: Date.now() }, "text");
  const site = await source.site();
  const origin = siteOrigin(site, url);
  const lr = localeRequest(site, url.host, `/${params.path ?? ""}`);
  if (lr.redirect !== undefined)
    return new Response(null, {
      status: 301,
      headers: { location: `${lr.redirect === "/" ? "" : lr.redirect}${SUFFIX}` },
    });
  if (lr.path === "/") {
    headers.set("content-type", "application/rss+xml; charset=utf-8");
    addCacheTags(headers, [listCacheTag(site.id)]);
    return new Response(await localeFeedXml(source, { origin, locale: lr.locale }), { headers });
  }
  const route = await resolveRoute(source, `${lr.path}${SUFFIX}`, {
    ...(await perPage()),
    search: url.search,
    locale: lr.locale,
  });
  if (route.kind === "redirect")
    return new Response(null, {
      status: route.status,
      headers: {
        location: route.location.startsWith("/")
          ? localizedPath(site, lr.locale, route.location)
          : route.location,
      },
    });
  if (route.kind === "gone") return new Response(null, { status: 410 });
  if (route.kind !== "feed") return new Response(null, { status: 404 });
  headers.set("content-type", "application/rss+xml; charset=utf-8");
  addCacheTags(headers, [
    listCacheTag(route.archive.term.id),
    termCacheTag(route.archive.term.id),
    ...route.archive.entries.slice(0, FEED_LIMIT).map((e) => nodeCacheTag(e.id)),
  ]);
  const body = archiveFeedXml({
    site,
    origin,
    locale: lr.locale,
    linkOrigin: localeUrl(site, lr.locale, "", origin),
    // RFC-0059 2b: the feed's items with their bodies (a lazy snapshot lists records).
    archive: { ...route.archive, entries: await feedEntries(source, site, route.archive.entries) },
    taxonomy: route.index,
    assets: await loadAssetIndex(source),
  });
  return new Response(body, { headers });
};
