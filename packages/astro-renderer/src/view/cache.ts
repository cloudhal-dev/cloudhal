/**
 * The route's own data and the response's edge-cache tags (`cache-tags.ts`): next to the site
 * tag (published responses on Cloudflare only), so a publish purges only the responses that show
 * what changed. The tags a purge must reach come first; the header's categories and the menus
 * last. Also the embed header for video players (RFC-0015 §4).
 */
import type { ContentEntry } from "@cloudhal/core-contracts";
import { addCacheTags, listCacheTag, nodeCacheTag, termCacheTag } from "../cache-tags.ts";
import { EMBED_HEADER, usesEmbeds } from "../embed-client.ts";
import { contentListEntries } from "../entry-query.ts";
import type { RenderedFields } from "../fields.ts";
import type { MediaContext } from "../media.ts";
import { loadPagedSources, pagedLinks, type SurfacePaging } from "../surfaces/paging.ts";
import { loadSurfaceSources, surfaceSources } from "../surfaces/tree.ts";
import { type EntryTaxonomy, entryTaxonomy, relatedEntries } from "../taxonomy.ts";
import type { ViewMenus } from "./menus.ts";
import type { Resolved } from "./resolve.ts";
import type { SurfaceSourceMap, ViewAstro, ViewStrings } from "./types.ts";

export interface RouteData {
  readonly entries: Record<string, ContentEntry[]>;
  readonly surfaces: SurfaceSourceMap;
  readonly regionSources: SurfaceSourceMap;
  readonly terms: EntryTaxonomy;
  readonly related: ContentEntry[];
  readonly fields: RenderedFields | undefined;
  /** RFC-0055 §2: the page's paged source and its Pagination's links (`MediaContext.paging`). */
  readonly paging?: SurfacePaging | undefined;
}

export interface RouteDataInput {
  readonly resolved: Resolved;
  readonly menus: ViewMenus;
  readonly media: MediaContext;
  readonly t: Pick<ViewStrings, "yes" | "no">;
  readonly relatedPosts: number | undefined;
}

/** Loads the route's data, tags the response and marks a page with video players. */
export async function loadRouteData(astro: ViewAstro, input: RouteDataInput): Promise<RouteData> {
  const { resolved, menus, media, t } = input;
  const { source, site, route, locale } = resolved;
  const tags: string[] = [];
  let entries: Record<string, ContentEntry[]> = {};
  let surfaces: SurfaceSourceMap = {};
  let terms = entryTaxonomy(undefined, { tags: [] });
  let related: ContentEntry[] = [];
  let fields: RenderedFields | undefined;
  let paging: SurfacePaging | undefined;
  if (route.kind === "page") {
    tags.push(nodeCacheTag(route.page.id));
    // Lists of the site's entries change with any entry: the site's list tag covers them.
    if (
      route.page.sections.some(
        (s) => s.kind === "contentList" || (s.kind === "surface" && surfaceSources(s).length > 0),
      )
    )
      tags.push(listCacheTag(site.id));
    // Generated UI (RFC-0020 §3): entry sources load from the same source as the page; a paged
    // one (RFC-0055 §2) from this page's first entry. Every page carries the site's list tag, so
    // any publish purges them all.
    const paged = await loadPagedSources(source, route.page.sections, route.paged ?? 1);
    surfaces = paged.sources;
    if (paged.paged)
      paging = {
        section: paged.paged.section,
        key: paged.paged.key,
        links: pagedLinks(route.page.path, route.paged ?? 1, paged.paged.pages),
      };
    // Each collection's newest entries; a section with a `filter` (RFC-0002 §5) or `where`/`orderBy`
    // (RFC-0042 §4) lists its own, keyed by section id.
    entries = await contentListEntries(source, route.page.sections, locale);
  } else if (route.kind === "entry") {
    terms = entryTaxonomy(menus.index, route.entry);
    related = relatedEntries(route.entry, menus.all, menus.index, input.relatedPosts ?? 0);
    // RFC-0041 §9: typed fields in the entry's language; values read from the original tag it too.
    fields = await source.entryFields?.(route.entry, { media, words: { yes: t.yes, no: t.no } });
    const group = route.entry.translation?.group;
    if (group && Object.values(fields ?? {}).some((f) => f.fromOriginal))
      tags.push(nodeCacheTag(group));
    tags.push(
      nodeCacheTag(route.entry.id),
      // the related posts it links to: a retitled or removed one purges this page too
      ...related.map((e) => nodeCacheTag(e.id)),
      ...terms.groups.flatMap((g) => g.terms.map((s) => termCacheTag(s.id))),
      ...terms.trail.map((s) => termCacheTag(s.id)),
    );
  } else if (route.kind === "archive") {
    tags.push(
      // which entries the archive lists (and how many pages it has) changes with its membership
      listCacheTag(route.archive.term.id),
      termCacheTag(route.archive.term.id),
      ...route.archive.trail.map((s) => termCacheTag(s.id)),
      ...route.archive.entries.map((e) => nodeCacheTag(e.id)),
    );
  }
  tags.push(...menus.cacheTags);
  // RFC-0025 §2: the footer's surface region loads its entry sources like a page's surfaces.
  const region = menus.chrome.footer.region;
  const regionSources = region ? await loadSurfaceSources(source, [region]) : {};
  if (region && surfaceSources(region).length > 0) tags.push(listCacheTag(site.id));
  addCacheTags(astro.response.headers, tags);

  // Video players (RFC-0015 §4): the Site Worker allows their frames on this page only.
  if (
    (route.kind === "page" && usesEmbeds({ sections: route.page.sections })) ||
    (route.kind === "entry" &&
      route.entry.body.format === "markdown" &&
      usesEmbeds({ markdown: route.entry.body.value }))
  )
    astro.response.headers.set(EMBED_HEADER, "1");
  return {
    entries,
    surfaces,
    regionSources,
    terms,
    related,
    fields,
    ...(paging ? { paging } : {}),
  };
}
