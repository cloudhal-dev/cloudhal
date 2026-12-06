/**
 * The page's head (RFC-0033 §4, RFC-0042): the route's meta with its structured data, localized
 * (self-canonical, `lang`/`dir`, `hreflang` from the translation group and the project's language
 * editions), its feeds, `noindex` for fallbacks and misses, the agents' discovery (RFC-0056 §2:
 * `llms.txt`, the WebSite's `SearchAction`), the origin-trial token (§5); and the
 * `content-language` and font `Link` response headers.
 */

import { originTrialSetting, peerEditions } from "@cloudhal/astro-renderer/runtime";
import type { ContentEntry, Page } from "@cloudhal/core-contracts";
import { llmsHref, searchUrlTemplate, withSearchAction } from "../agent-discovery.ts";
import { commentsJsonLd } from "../comments-view.ts";
import { type Alternate, alternatesFor, localizeHead } from "../locales.ts";
import type { MediaContext } from "../media.ts";
import { originTrialFor } from "../origin-trial.ts";
import { searchAvailable } from "../search.ts";
import {
  archiveHead,
  collectionFeedLink,
  entryHead,
  type HeadMeta,
  pageHead,
  pageLabel,
  searchHead,
  withStructuredData,
} from "../seo.ts";
import { pagedPath } from "../surfaces/paging.ts";
import type { EntryTaxonomy } from "../taxonomy.ts";
import { themeVariables } from "../theme-settings.ts";
import { type Trail, withTrailList } from "../trail.ts";
import type { Resolved } from "./resolve.ts";
import type { ViewAstro, ViewOptions, ViewStrings } from "./types.ts";

/** The pairing's fonts as a `Link` header (Early Hints on a Cloudflare zone that has them on). */
export function fontLinkHeader(hrefs: readonly string[]): string {
  return hrefs
    .map((h) => `<${h}>; rel=preload; as=font; type="font/woff2"; crossorigin`)
    .join(", ");
}

/** The page or entry a request shows: what gates, translations and alternates are read from. */
export function gatedNode(r: Pick<Resolved, "route">): Page | ContentEntry | undefined {
  return r.route.kind === "page"
    ? r.route.page
    : r.route.kind === "entry"
      ? r.route.entry
      : undefined;
}

export interface ViewHead {
  readonly meta: HeadMeta;
  /** The `hreflang` set; empty for a fallback, a miss or a route without a node. */
  readonly alternates: Alternate[];
  /** The page is shown in the default locale (`default-with-notice`). */
  readonly fallback: boolean;
  /** The type pairing's font files: the `Link` header, and the layout's preloads. */
  readonly fonts: readonly string[];
}

export interface HeadInput {
  readonly resolved: Resolved;
  readonly origin: string;
  readonly media: MediaContext;
  readonly terms: EntryTaxonomy;
  readonly t: Pick<ViewStrings, "menu" | "notFoundTitle">;
  readonly options: ViewOptions;
  /** RFC-0055 §3: the route's trail, the head's `BreadcrumbList`. */
  readonly trail: Trail;
}

/** The route's own head, before structured data and localization. */
/**
 * RFC-0055 §2: page n of a paged page as its own page: self-canonical at `/…/page/<n>`, its title
 * " – Page n" in the page's language, no description (page 1 has it).
 */
function pagedPage(page: Page, n: number, locale: string): Page {
  const label = pageLabel(locale, n);
  const { canonical: _own, description: _first, ...seo } = page.seo ?? {};
  return {
    ...page,
    path: pagedPath(page.path, n),
    title: `${page.title} – ${label}`,
    seo: { ...seo, ...(page.seo?.title ? { title: `${page.seo.title} – ${label}` } : {}) },
  };
}

function routeHead(input: HeadInput): HeadMeta {
  const { resolved, origin, media, t } = input;
  const { site, route, locale, path, isMenu, comments } = resolved;
  if (route.kind === "page")
    return pageHead(
      site,
      route.paged ? pagedPage(route.page, route.paged, locale) : route.page,
      origin,
      media,
    );
  if (route.kind === "entry")
    return entryHead(
      site,
      route.entry,
      origin,
      input.terms,
      media,
      commentsJsonLd(comments, origin),
    );
  if (route.kind === "archive") return archiveHead(site, route.archive, origin, media);
  if (route.kind === "search") return searchHead(site, route.search.query, origin, locale);
  return {
    ...searchHead(site, "", origin, locale),
    title: `${isMenu ? t.menu : t.notFoundTitle} · ${site.name}`,
    canonical: `${origin}${isMenu ? "/menu" : path}`,
  };
}

/** RFC-0042 §5: the feed of the entry's collection, or of each collection a page lists. */
function listedCollections(r: Resolved): string[] {
  if (r.notFound) return [];
  if (r.route.kind === "entry") return [r.route.entry.collection];
  if (r.route.kind === "page")
    return r.route.page.sections.flatMap((s) => (s.kind === "contentList" ? [s.collection] : []));
  return [];
}

/** The localized head, and the response's `content-language` and font `Link` headers. */
export async function loadHead(astro: ViewAstro, input: HeadInput): Promise<ViewHead> {
  const { resolved, origin, media, options } = input;
  const { source, site, route, locale, notFound, shownIn } = resolved;
  const gated = gatedNode(resolved);
  const baseHead = withTrailList(routeHead(input), input.trail, origin);
  // RFC-0042 §2: a collection's JSON-LD preset replaces the article's generic BlogPosting.
  const head =
    route.kind === "entry"
      ? await withStructuredData(baseHead, source, route.entry, { origin, media })
      : baseHead;
  // RFC-0033 §4: self-canonical in the locale, `lang`/`dir`, and the `hreflang` set from the group.
  const fallback = shownIn !== locale;
  const alternates =
    gated && !fallback && !notFound
      ? // RFC-0034 §6: language editions published by other sites of the project, on their hosts.
        await alternatesFor(source, gated, origin, await peerEditions(options.config, gated))
      : [];
  const localized = localizeHead(head, site, {
    locale: shownIn,
    origin,
    alternates,
    ...(gated?.translation ? { translation: gated.translation } : {}),
  });
  const feeds = [
    ...localized.feeds,
    ...[...new Set(listedCollections(resolved))].flatMap(
      (c) => collectionFeedLink(site, c, origin, locale) ?? [],
    ),
  ];
  // RFC-0056 §2: tell agents only what the site serves (`llms.txt`, site search).
  const llms = llmsHref(options.config, site, shownIn, origin);
  // RFC-0056 §5: the origin-trial token for this host, on visitor pages only (never a preview).
  const originTrial = media.preview
    ? undefined
    : originTrialFor(originTrialSetting(), {
        request: astro.url.hostname,
        primary: new URL(origin).hostname,
      });
  const meta = {
    ...(searchAvailable(options.config, source)
      ? withSearchAction(localized, searchUrlTemplate(site, shownIn, origin))
      : localized),
    feeds,
    ...(llms ? { llms } : {}),
    ...(originTrial ? { originTrial } : {}),
    ...(fallback || notFound ? { robots: "noindex,follow" } : {}),
  };
  astro.response.headers.set("content-language", shownIn);
  // The pairing's fonts as a Link header too (Early Hints), not only as <link rel=preload> in <head>.
  const pairing = themeVariables(site, options.themeSettings).attributes["data-ch-type-pairing"];
  const preloads = options.PAIRING_PRELOADS?.[pairing ?? ""] ?? [];
  if (preloads.length)
    astro.response.headers.set("link", (options.fontLinkHeader ?? fontLinkHeader)(preloads));
  return { meta, alternates, fallback, fonts: preloads };
}
