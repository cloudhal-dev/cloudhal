/**
 * Ported from UI SDK (https://github.com/vercel-labs/ui) at 2fe525fb2823fa92d43477a264bb7a2186b25b2c,
 * packages/core/src/components/pagination/pagination-range.ts. Copyright the UI SDK authors,
 * Apache License 2.0 (see THIRD_PARTY_NOTICES.md). Modified by Cloudhal: house style, `boundaries`
 * fixed at 1, no default exports. Pure and Worker-safe.
 *
 * Which page numbers a pagination shows, and where the gaps go (RFC-0055 §2): the kit's paging of
 * archives and search, and the Pagination primitive.
 */

/** One entry of a pagination's range: a page number, or a gap before or after the current page's neighbours. */
export type PaginationRangeItem = number | "ellipsis-start" | "ellipsis-end";

export interface PaginationRangeOptions {
  /** The current page, from 1. Clamped to the range. */
  readonly page: number;
  /** How many pages there are. */
  readonly pageCount: number;
  /** How many pages show on each side of the current one (1 when left out). */
  readonly siblings?: number | undefined;
}

/** Pages always shown at each end. */
const ENDS = 1;

/** Counts are whole and never negative. */
const count = (value: number | undefined, fallback: number): number =>
  value !== undefined && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : fallback;

const span = (start: number, end: number): number[] =>
  Array.from({ length: end - start + 1 }, (_, i) => start + i);

/**
 * The pages to show, with an ellipsis for each gap. The list has the same length on every page of a
 * given count, so links never shift under the pointer while paging, and a gap of one page shows
 * that page instead: `paginationRange({ page: 5, pageCount: 10 })` is
 * `[1, "ellipsis-start", 4, 5, 6, "ellipsis-end", 10]`.
 */
export function paginationRange(options: PaginationRangeOptions): PaginationRangeItem[] {
  const total = count(options.pageCount, 0);
  const around = count(options.siblings, 1);
  if (total === 0) return [];
  const current = clampPage(options.page, total);
  // Both ends, the current page with its siblings, and two gaps.
  const slots = 2 * ENDS + 2 * around + 3;
  if (total <= slots) return span(1, total);
  // The window around the current page slides to stay clear of the ends, so the length never changes.
  const start = Math.min(Math.max(current - around, ENDS + 2), total - ENDS - 1 - 2 * around);
  const end = start + 2 * around;
  return [
    ...span(1, ENDS),
    start > ENDS + 2 ? "ellipsis-start" : ENDS + 1,
    ...span(start, end),
    end < total - ENDS - 1 ? "ellipsis-end" : total - ENDS,
    ...span(total - ENDS + 1, total),
  ];
}

/** A page number brought within 1 and `pageCount`. Anything that isn't a number is page 1. */
export function clampPage(page: number, pageCount: number): number {
  if (!Number.isFinite(page)) return 1;
  return Math.min(Math.max(Math.round(page), 1), Math.max(1, pageCount));
}

/** How many pages `total` items fill, `pageSize` to a page. Never less than 1. */
export function pageCountOf(total: number, pageSize: number): number {
  if (!Number.isFinite(total) || !Number.isFinite(pageSize) || pageSize <= 0) return 1;
  return Math.max(1, Math.ceil(total / pageSize));
}
