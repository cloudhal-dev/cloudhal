/**
 * RFC-0055 §2: paged entry sources. A page's Pagination pages one `$source` list of its surface by
 * path, the way archives page: page n of `/blog` is `/blog/page/<n>`, `/blog/page/1` is a 301 to
 * `/blog`, and a padded number, a page past the list or past `SURFACE_LIMITS.pagedItems` is a 404.
 * Pure and Worker-safe; `routing.ts` resolves the paths, `tree.ts` offsets the list.
 */
import type { Section, SurfaceSection } from "@cloudhal/core-contracts";
import { SURFACE_LIMITS } from "@cloudhal/core-ts/surfaces";
import type { PaginationLinks } from "../kit-pagination.ts";
import { pageCountOf } from "../pagination-range.ts";
import { archivePagePath } from "../taxonomy.ts";
import {
  loadSourceLists,
  pickEntries,
  type SurfaceEntryCard,
  type SurfaceEntrySource,
  surfaceSources,
} from "./tree.ts";

/** The one paged source of a page: its surface, data key and query (`surfaceSources`). */
export interface PagedSource {
  readonly section: string;
  readonly key: string;
  readonly collection: string;
  readonly filter?: string;
  readonly sort: string;
  /** Entries a page shows: the query's `limit`. */
  readonly limit: number;
}

/** What a page's paged source draws: which surface and key, and the page's links. */
export interface SurfacePaging {
  readonly section: string;
  readonly key: string;
  readonly links: PaginationLinks;
}

/**
 * The page's paged source: the first Pagination whose `source` (as written) names an entry list
 * of its own surface. The page writer allows one Pagination per page (`checkPagePagination`).
 */
export function pagedSourceOf(sections: readonly Section[]): PagedSource | undefined {
  for (const s of sections) {
    if (s.kind !== "surface") continue;
    const section = s as SurfaceSection;
    const pager = section.components.find((c) => c.component === "Pagination");
    const key = pager?.props?.source;
    if (typeof key !== "string") continue;
    const q = surfaceSources(section).find((x) => x.key === key);
    if (q) return { section: section.id, ...q };
  }
  return undefined;
}

/** Pages a paged source has: at least 1, at most what `pagedItems` reaches. */
export function pagedPageCount(total: number, limit: number): number {
  return Math.min(
    pageCountOf(total, limit),
    Math.max(1, Math.ceil(SURFACE_LIMITS.pagedItems / limit)),
  );
}

/** `/blog/page/3` → `{ base: "/blog", page: 3 }`; the home page's pages are `/page/<n>`. */
export function parsePagedPath(path: string): { base: string; page: number } | undefined {
  const at = path.lastIndexOf("/page/");
  if (at < 0) return undefined;
  const n = path.slice(at + 6);
  // Canonical numbers only (`2`, never `02` or `0`), as archives parse them (`archive.ts`).
  if (!/^[1-9]\d{0,5}$/.test(n)) return undefined;
  return { base: at === 0 ? "/" : path.slice(0, at), page: Number(n) };
}

/** Page n of the page at `base` (`base` itself for page 1). */
export function pagedPath(base: string, page: number): string {
  return base === "/" ? (page <= 1 ? "/" : `/page/${page}`) : archivePagePath(base, page);
}

/** The links a Pagination on page `page` of `pages` draws, under `base`. */
export function pagedLinks(base: string, page: number, pages: number): PaginationLinks {
  return { page, pages, href: (n) => pagedPath(base, n) };
}

/** A page's entry sources with its paged source on page `page` (`loadSurfaceSources`, offset). */
export interface PagedSources {
  readonly sources: Record<string, Record<string, SurfaceEntryCard[]>>;
  /** The paged source's place and size; undefined on a page without a Pagination. */
  readonly paged?: {
    readonly section: string;
    readonly key: string;
    readonly total: number;
    readonly pages: number;
  };
}

/**
 * Loads the page's entry sources like `loadSurfaceSources`, the paged one from page `page`'s
 * first entry, and counts its pages (capped by `pagedItems`). A page past the last shows nothing;
 * the route answers 404 before it gets here (`resolveRoute`).
 */
export async function loadPagedSources(
  source: SurfaceEntrySource,
  sections: readonly Section[],
  page = 1,
): Promise<PagedSources> {
  const site = sections.some((s) => s.kind === "surface") ? await source.site() : undefined;
  const lists = await loadSourceLists(source, sections);
  const pager = pagedSourceOf(sections);
  let paged: PagedSources["paged"];
  const sources = Object.fromEntries(
    Object.entries(lists).map(([id, ls]) => [
      id,
      Object.fromEntries(
        ls.map((l) => {
          if (pager?.section !== id || pager.key !== l.key)
            return [l.key, pickEntries(l.entries, l.query, site)];
          const pages = pagedPageCount(l.entries.length, l.query.limit);
          paged = { section: id, key: l.key, total: l.entries.length, pages };
          const offset = page > pages ? l.entries.length : (page - 1) * l.query.limit;
          return [l.key, pickEntries(l.entries, l.query, site, offset)];
        }),
      ),
    ]),
  );
  return { sources, ...(paged ? { paged } : {}) };
}
