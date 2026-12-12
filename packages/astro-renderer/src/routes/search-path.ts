// RFC-0050 §5: the kit's `/[...path]/search.json` (`kit.routes.search`), injected in kit mode: the
// starter's `src/pages/[...path]/search.json.ts`, moved into the package.
import config from "virtual:cloudhal/config";
import { getSource } from "@cloudhal/astro-renderer/runtime";
import type { APIRoute } from "astro";
import { linkLocalizer, localeRequest } from "../locales.ts";
import { searchJsonResponse } from "../search.ts";
import { siteOrigin } from "../seo.ts";
import { siteOnly } from "../site-only.ts";

/** Static builds have no search: nothing to write. */
export function getStaticPaths() {
  return [];
}

/** A locale's search modal endpoint, `/<locale>/search.json` (RFC-0029 §5, RFC-0033). */
export const GET: APIRoute = async ({ request, url, params }) => {
  const source = await getSource(
    config,
    { request, response: { headers: new Headers() } },
    { cacheHeaders: false },
  );
  if (!source) return searchJsonResponse(config, source, url);
  // RFC-0059 2b: the site node alone; the default locale loads nothing else.
  const site = await siteOnly(source);
  const lr = localeRequest(site, url.host, `/${params.path ?? ""}`);
  if (lr.path !== "/" || lr.redirect !== undefined)
    return new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
  const localize = await linkLocalizer(source, lr.locale, siteOrigin(site, url));
  return searchJsonResponse(config, source, url, { locale: lr.locale, localize });
};
