// RFC-0050 §5: the kit's `/search.json` (`kit.routes.search`), injected in kit mode: the starter's
// `src/pages/search.json.ts`, moved into the package.
import config from "virtual:cloudhal/config";
import { getSource } from "@cloudhal/astro-renderer/runtime";
import type { APIRoute } from "astro";
import { hostLocale, linkLocalizer } from "../locales.ts";
import { searchJsonResponse } from "../search.ts";
import { siteOrigin } from "../seo.ts";
import { siteOnly } from "../site-only.ts";

/**
 * The search modal's endpoint (RFC-0029 §5): the same index and rules as `/search`, as JSON, in
 * the host's locale (other locales: `/<locale>/search.json`, RFC-0033). Never cached, never
 * indexed; a static build has no search and writes no file.
 */
export const GET: APIRoute = async ({ request, url }) => {
  // The source's own headers (preview, cache tags) do not apply: the answer is never cached.
  const source = await getSource(
    config,
    { request, response: { headers: new Headers() } },
    { cacheHeaders: false },
  );
  if (!source) return searchJsonResponse(config, source, url);
  // RFC-0059 2b: the site node alone; the default locale loads nothing else.
  const site = await siteOnly(source);
  const locale = hostLocale(site, url.host) ?? site.defaultLocale;
  const localize = await linkLocalizer(source, locale, siteOrigin(site, url));
  return searchJsonResponse(config, source, url, { locale, localize });
};
