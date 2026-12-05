/**
 * RFC-0055 §2: one pagination renderer for the kit's paging (archives and search, through
 * `KitPagination.astro` and `ThemeView.pagination`) and, later, the Pagination primitive.
 *
 *   nav[data-slot=pagination][aria-label] > ul[data-slot=pagination-list] > li…
 *     a[data-slot=pagination-previous][rel=prev]   (a span[data-disabled] on the first page)
 *     a[data-slot=pagination-item]                  (the current one aria-current=page, data-current)
 *     span[data-slot=pagination-ellipsis][aria-hidden=true]
 *     span[data-slot=pagination-status]             (`compact`: "Page 2 of 7" instead of the numbers)
 *     a[data-slot=pagination-next][rel=next]        (a span[data-disabled] on the last page)
 *
 * Plain links: nothing needs JavaScript. Every word the renderer adds is a kit word in the page's
 * language; a theme may pass its own (`words`), which win. Pure and Worker-safe.
 */
import { kitWord } from "./kit-words.ts";
import { clampPage, paginationRange } from "./pagination-range.ts";
import { escapeHtml } from "./status-html.ts";

/** A paged view: this page, how many there are, and the URL of each (`ThemeView.pagination`). */
export interface PaginationLinks {
  readonly page: number;
  readonly pages: number;
  href(page: number): string;
}

/** A theme's own words for the parts it already had (`newer`, `older`, `pageOf`). */
export interface PaginationWords {
  /** The landmark's accessible name. */
  readonly label?: string | undefined;
  readonly previous?: string | undefined;
  readonly next?: string | undefined;
  /** `compact`'s status line for this page. */
  readonly status?: string | undefined;
}

export interface PaginationOptions {
  readonly locale: string;
  /** `numbers` (the default) lists the pages; `compact` shows "Page 2 of 7". */
  readonly variant?: "numbers" | "compact" | undefined;
  /** Pages shown on each side of the current one (0–2; 1 when left out). */
  readonly siblings?: number | undefined;
  /** Where the links sit in their row (`data-align`); the Pagination primitive's `align`. */
  readonly align?: "start" | "center" | "end" | undefined;
  /** A theme's frozen class for the `nav` (the starter's `ch-pagination`). */
  readonly className?: string | undefined;
  readonly words?: PaginationWords | undefined;
}

/** The pagination's HTML; "" when there is one page or none. */
export function paginationHtml(links: PaginationLinks, options: PaginationOptions): string {
  const pages = Math.floor(links.pages);
  if (!Number.isFinite(pages) || pages <= 1) return "";
  const { locale, words = {} } = options;
  const page = clampPage(links.page, pages);
  const num = new Intl.NumberFormat(locale, { useGrouping: false });
  const n = (x: number) => num.format(x);
  const label = words.label ?? kitWord(locale, "pagination");
  const previous = words.previous ?? kitWord(locale, "paginationPrevious");
  const next = words.next ?? kitWord(locale, "paginationNext");
  const end = (slot: string, text: string, to: number | undefined, rel: string) =>
    to === undefined
      ? `<li><span data-slot="${slot}" data-disabled>${escapeHtml(text)}</span></li>`
      : `<li><a href="${escapeHtml(links.href(to))}" rel="${rel}" data-slot="${slot}">${escapeHtml(text)}</a></li>`;
  const middle =
    options.variant === "compact"
      ? [
          `<li><span data-slot="pagination-status">${escapeHtml(
            words.status ?? kitWord(locale, "paginationStatus", { n: n(page), total: n(pages) }),
          )}</span></li>`,
        ]
      : paginationRange({ page, pageCount: pages, siblings: options.siblings }).map((item) =>
          typeof item !== "number"
            ? '<li><span data-slot="pagination-ellipsis" aria-hidden="true">…</span></li>'
            : `<li><a href="${escapeHtml(links.href(item))}" data-slot="pagination-item" aria-label="${escapeHtml(
                kitWord(locale, "paginationPage", { n: n(item) }),
              )}"${item === page ? ' aria-current="page" data-current' : ""}>${n(item)}</a></li>`,
        );
  const cls = options.className ? ` class="${escapeHtml(options.className)}"` : "";
  const align = options.align ? ` data-align="${options.align}"` : "";
  return [
    `<nav${cls} data-slot="pagination" data-variant="${options.variant ?? "numbers"}"${align} aria-label="${escapeHtml(label)}">`,
    '<ul data-slot="pagination-list">',
    end("pagination-previous", previous, page > 1 ? page - 1 : undefined, "prev"),
    ...middle,
    end("pagination-next", next, page < pages ? page + 1 : undefined, "next"),
    "</ul></nav>",
  ].join("");
}
