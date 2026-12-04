// RFC-0050 §5: the kit's `/rss.xml` (`kit.routes.rss`), injected in kit mode: the starter's
// `src/pages/rss.xml.ts`, moved into the package.
import config from "virtual:cloudhal/config";
import { getSource } from "@cloudhal/astro-renderer/runtime";
import type { APIRoute } from "astro";
import { addCacheTags, listCacheTag } from "../cache-tags.ts";
import { localeFeedXml } from "../locale-feeds.ts";
import { hostLocale } from "../locales.ts";
import { siteOrigin } from "../seo.ts";
import { statusPlain } from "../status-page.ts";

/**
 * The site's RSS 2.0 feed: the newest published articles of every collection, in the host's
 * locale (the default one, or a locale's own domain). Other locales: `/<locale>/rss.xml`.
 */
export const GET: APIRoute = async ({ request, url }) => {
  const headers = new Headers();
  const source = await getSource(config, { request, response: { headers } });
  if (!source) return statusPlain("not-published", { locale: "en", now: Date.now() }, "text");
  const site = await source.site();
  headers.set("content-type", "application/rss+xml; charset=utf-8");
  // Lists every collection's newest entries: any entry change purges it (`cloudhal-list-<site>`).
  addCacheTags(headers, [listCacheTag(site.id)]);
  const locale = hostLocale(site, url.host) ?? site.defaultLocale;
  return new Response(await localeFeedXml(source, { origin: siteOrigin(site, url), locale }), {
    headers,
  });
};
