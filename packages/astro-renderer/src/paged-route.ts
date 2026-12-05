/**
 * RFC-0055 §2's paged pages: `/blog/page/<n>` for a published page at `/blog` that holds a
 * Pagination. A published page at the full path wins (`resolveRoute` asks first); `n` must be
 * canonical (`2`, not `02`); `/…/page/1` is the base's duplicate (a 301); a page past the list or
 * past `SURFACE_LIMITS.pagedItems` is a 404, so the paths a crawler can reach are finite.
 */
import type { Page } from "@cloudhal/core-contracts";
import type { GraphSource } from "./source.ts";
import { pagedPageCount, pagedPath, pagedSourceOf, parsePagedPath } from "./surfaces/paging.ts";
import { loadSourceLists } from "./surfaces/tree.ts";

export type PagedRoute =
  | { readonly kind: "page"; readonly page: Page; readonly paged: number }
  | { readonly kind: "first"; readonly base: string }
  | { readonly kind: "past" };

/** How many pages the paged source of `page` has (1 for a page without one). */
export async function pagedPagesOf(source: GraphSource, page: Page): Promise<number> {
  const pager = pagedSourceOf(page.sections);
  if (!pager) return 1;
  const section = page.sections.find((s) => s.id === pager.section);
  const lists = await loadSourceLists(source, section ? [section] : []);
  const list = lists[pager.section]?.find((l) => l.key === pager.key);
  return pagedPageCount(list?.entries.length ?? 0, pager.limit);
}

/** What `path` is as a page of a paged page in `locale`, if it is one. */
export async function resolvePagedPage(
  source: GraphSource,
  path: string,
  locale: string,
): Promise<PagedRoute | undefined> {
  const at = parsePagedPath(path);
  if (!at) return undefined;
  const page = await source.pageByPath(at.base, locale);
  if (!page || !pagedSourceOf(page.sections)) return undefined;
  if (at.page === 1) return { kind: "first", base: at.base };
  return at.page > (await pagedPagesOf(source, page))
    ? { kind: "past" }
    : { kind: "page", page, paged: at.page };
}

/**
 * The static build's paged paths for these pages: `/…/page/2` to the last, and `/…/page/1` (a
 * meta-refresh to the base). Paths a published page already has are left to that page.
 */
export async function pagedStaticPaths(
  source: GraphSource,
  pages: readonly Page[],
  taken: ReadonlySet<string>,
): Promise<string[]> {
  const out: string[] = [];
  for (const page of pages) {
    if (!pagedSourceOf(page.sections)) continue;
    const count = await pagedPagesOf(source, page);
    // n = 1 is the base's duplicate, written as a meta-refresh to it
    const first = page.path === "/" ? "/page/1" : `${page.path}/page/1`;
    for (let n = 1; n <= count; n++) {
      const p = n === 1 ? first : pagedPath(page.path, n);
      if (!taken.has(p)) out.push(p);
    }
  }
  return out;
}
