/**
 * RFC-0056 §2's discovery, cheap and honest: what the kit head tells agents only when the site
 * really serves it. The `llms.txt` link when kit mode serves `llms.txt` (`kit.routes.llms`), and a
 * `SearchAction` in the WebSite JSON-LD when site search answers (`searchAvailable`), pointing at
 * the search page and its `q` parameter. Pure and Worker-safe.
 */
import type { Site } from "@cloudhal/core-contracts";
import { SEARCH_PATH } from "@cloudhal/core-ts";
import { localeUrl } from "@cloudhal/core-ts/locale-paths";
import type { KitOptions } from "./integration/kit.ts";
import type { HeadMeta } from "./seo.ts";

/** The JSON-LD placeholder a `SearchAction`'s URL template names (schema.org). */
export const SEARCH_TERM = "{search_term_string}";

/** The locale's `llms.txt` when kit mode serves it; otherwise none. */
export function llmsHref(
  config: { readonly kit?: KitOptions | undefined },
  site: Site,
  locale: string,
  origin: string,
): string | undefined {
  if (config.kit?.routes?.llms !== true) return undefined;
  return localeUrl(site, locale, "/llms.txt", origin);
}

/** The search page's URL template for the locale: `…/search?q={search_term_string}`. */
export function searchUrlTemplate(site: Site, locale: string, origin: string): string {
  return `${localeUrl(site, locale, SEARCH_PATH, origin)}?q=${SEARCH_TERM}`;
}

const isWebSite = (doc: object): doc is Record<string, unknown> =>
  (doc as Record<string, unknown>)["@type"] === "WebSite";

/**
 * The head with a `SearchAction` on its top-level WebSite document (the home page's), if it has
 * one; other documents (a page's `isPartOf`) are left as they are.
 */
export function withSearchAction(meta: HeadMeta, urlTemplate: string): HeadMeta {
  if (!meta.jsonLd.some(isWebSite)) return meta;
  return {
    ...meta,
    jsonLd: meta.jsonLd.map((doc) =>
      isWebSite(doc)
        ? {
            ...doc,
            potentialAction: {
              "@type": "SearchAction",
              target: { "@type": "EntryPoint", urlTemplate },
              "query-input": "required name=search_term_string",
            },
          }
        : doc,
    ),
  };
}
