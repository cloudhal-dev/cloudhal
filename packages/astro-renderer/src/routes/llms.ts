// RFC-0050 §5: the kit's `/llms.txt` (`kit.routes.llms`), injected in kit mode: the starter's
// `src/pages/llms.txt.ts`, moved into the package.
import config from "virtual:cloudhal/config";
import { getSource } from "@cloudhal/astro-renderer/runtime";
import type { APIRoute } from "astro";
import { addCacheTags, listCacheTag } from "../cache-tags.ts";
import { llmsTxt } from "../locale-feeds.ts";
import { hostLocale } from "../locales.ts";
import { siteOrigin } from "../seo.ts";
import { statusPlain } from "../status-page.ts";

/** `llms.txt` (llmstxt.org) in the host's locale; other locales at `/<locale>/llms.txt` (RFC-0033). */
export const GET: APIRoute = async ({ request, url }) => {
  const headers = new Headers();
  const source = await getSource(config, { request, response: { headers } });
  if (!source) return statusPlain("not-published", { locale: "en", now: Date.now() }, "text");
  const site = await source.site();
  headers.set("content-type", "text/plain; charset=utf-8");
  addCacheTags(headers, [listCacheTag(site.id)]);
  const locale = hostLocale(site, url.host) ?? site.defaultLocale;
  return new Response(await llmsTxt(source, { origin: siteOrigin(site, url), locale }), {
    headers,
  });
};
