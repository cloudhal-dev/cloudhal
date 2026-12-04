// RFC-0050 §5: the kit's `/sitemap.xml` (`kit.routes.sitemap`), injected in kit mode: the starter's
// `src/pages/sitemap.xml.ts`, moved into the package.
import config from "virtual:cloudhal/config";
import { getSource } from "@cloudhal/astro-renderer/runtime";
import type { APIRoute } from "astro";
import { addCacheTags, listCacheTag } from "../cache-tags.ts";
import { sitemapXml } from "../feeds.ts";
import { localizedSitemap } from "../locale-feeds.ts";
import { siteOrigin } from "../seo.ts";
import { statusPlain } from "../status-page.ts";

/**
 * Canonical, indexable URLs of the published site in every locale this host serves (RFC-0033):
 * pages, articles and indexable archives, each with its language versions as `xhtml:link`.
 */
export const GET: APIRoute = async ({ request, url }) => {
  const headers = new Headers();
  const source = await getSource(config, { request, response: { headers } });
  if (!source) return statusPlain("not-published", { locale: "en", now: Date.now() }, "text");
  const site = await source.site();
  headers.set("content-type", "application/xml; charset=utf-8");
  // Lists every page, entry and indexable archive: any entry or term change purges it.
  addCacheTags(headers, [listCacheTag(site.id)]);
  const urls = await localizedSitemap(source, siteOrigin(site, url), url.host);
  return new Response(sitemapXml(urls), { headers });
};
