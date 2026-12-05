/**
 * RFC-0055 §2 (P5a): the ported page range, the one pagination renderer the kit and the primitive
 * share, `ThemeView.pagination`, and §1.4's plural kit words.
 */
import { describe, expect, it } from "vitest";
import { paginationHtml } from "../src/kit-pagination.ts";
import { KIT_CATALOG } from "../src/kit-strings/catalog.ts";
import { kitPlural, pluralFor, pluralForms } from "../src/kit-words.ts";
import { clampPage, pageCountOf, paginationRange } from "../src/pagination-range.ts";
import { pageLabel } from "../src/seo.ts";
import { routePagination } from "../src/view/pagination.ts";

describe("paginationRange (ported from UI SDK)", () => {
  it("matches upstream's documented example", () => {
    expect(paginationRange({ page: 5, pageCount: 10 })).toEqual([
      1,
      "ellipsis-start",
      4,
      5,
      6,
      "ellipsis-end",
      10,
    ]);
  });

  it("keeps one length per page count, both ends, the current page and real gaps", () => {
    for (let pageCount = 1; pageCount <= 30; pageCount++) {
      const lengths = new Set<number>();
      for (let page = 1; page <= pageCount; page++) {
        const r = paginationRange({ page, pageCount });
        lengths.add(r.length);
        const nums = r.filter((x): x is number => typeof x === "number");
        expect(nums[0]).toBe(1);
        expect(nums.at(-1)).toBe(pageCount);
        expect(nums).toContain(page);
        expect([...nums].sort((a, b) => a - b)).toEqual(nums);
        // An ellipsis stands for two pages or more; one missing page is shown instead.
        r.forEach((x, i) => {
          if (typeof x === "number") return;
          const before = r[i - 1] as number;
          const after = r[i + 1] as number;
          expect(after - before).toBeGreaterThan(2);
        });
      }
      expect(lengths.size).toBe(1);
    }
  });

  it("clamps and counts", () => {
    expect(clampPage(Number.NaN, 5)).toBe(1);
    expect(clampPage(9, 5)).toBe(5);
    expect(pageCountOf(0, 10)).toBe(1);
    expect(pageCountOf(21, 10)).toBe(3);
    expect(paginationRange({ page: 1, pageCount: 0 })).toEqual([]);
  });
});

const links = (page: number, pages: number) => ({
  page,
  pages,
  href: (n: number) => (n === 1 ? "/tag/x" : `/tag/x/page/${n}`),
});

describe("paginationHtml (RFC-0055 §2)", () => {
  it("lists the pages as plain links, the current one marked, a disabled end as a span", () => {
    const html = paginationHtml(links(1, 3), { locale: "en" });
    expect(html).toContain(
      '<nav data-slot="pagination" data-variant="numbers" aria-label="Pages">',
    );
    expect(html).toContain(
      '<span data-slot="pagination-previous" data-disabled>Previous page</span>',
    );
    expect(html).toContain(
      '<a href="/tag/x" data-slot="pagination-item" aria-label="Page 1" aria-current="page" data-current>1</a>',
    );
    expect(html).toContain(
      '<a href="/tag/x/page/2" rel="next" data-slot="pagination-next">Next page</a>',
    );
    expect(html).not.toContain('href=""');
  });

  it("shows gaps hidden from screen readers, and nothing for one page", () => {
    expect(paginationHtml(links(5, 10), { locale: "en" })).toContain(
      '<span data-slot="pagination-ellipsis" aria-hidden="true">…</span>',
    );
    expect(paginationHtml(links(1, 1), { locale: "en" })).toBe("");
  });

  it("compact shows the status in the page's language; a theme's words win", () => {
    expect(paginationHtml(links(2, 7), { locale: "de", variant: "compact" })).toContain(
      '<span data-slot="pagination-status">Seite 2 von 7</span>',
    );
    const own = paginationHtml(links(2, 7), {
      locale: "en",
      variant: "compact",
      className: "ch-pagination",
      words: { label: "Pagination", previous: "← Newer", next: "Older →", status: "2/7" },
    });
    expect(own).toContain('<nav class="ch-pagination" data-slot="pagination"');
    expect(own).toContain('rel="prev" data-slot="pagination-previous">← Newer</a>');
    expect(own).toContain(">2/7</span>");
    expect(own).not.toContain('data-slot="pagination-item"');
  });

  it("escapes what it is given", () => {
    const html = paginationHtml(
      { page: 1, pages: 2, href: (n) => `/s?q="<x>"&page=${n}` },
      { locale: "en", words: { next: "<b>" } },
    );
    expect(html).toContain('href="/s?q=&quot;&lt;x&gt;&quot;&amp;page=2"');
    expect(html).toContain("&lt;b&gt;");
  });
});

describe("paged views and words", () => {
  it("pages archives and search, and nothing else", () => {
    const archive = { page: 2, pages: 3, root: "/tag/x" };
    const p = routePagination({ kind: "archive", archive } as never);
    expect(p && [p.page, p.pages, p.href(1), p.href(3)]).toEqual([2, 3, "/tag/x", "/tag/x/page/3"]);
    const search = { page: 1, pages: 4, query: "çay" };
    expect(routePagination({ kind: "search", search } as never)?.href(2)).toBe(
      "/search?q=%C3%A7ay&page=2",
    );
    expect(
      routePagination({ kind: "search", search: { ...search, pages: 1 } } as never),
    ).toBeUndefined();
    expect(routePagination({ kind: "page" } as never)).toBeUndefined();
  });

  it("titles paged pages with the kit's word in 20 languages", () => {
    expect(pageLabel("tr-TR", 3)).toBe("Sayfa 3");
    expect(pageLabel("ja", 3)).toBe("3 ページ");
    for (const locale of Object.keys(KIT_CATALOG))
      expect(pageLabel(locale, 3), locale).toContain(new Intl.NumberFormat(locale).format(3));
  });

  it("every plural kit message has an other and only its language's forms", () => {
    for (const [locale, { messages }] of Object.entries(KIT_CATALOG)) {
      const forms = pluralForms(messages.searchModal.count) as Record<string, string>;
      expect(forms.other, locale).toBeTypeOf("string");
      const known = new Intl.PluralRules(locale).resolvedOptions().pluralCategories as string[];
      expect(
        Object.keys(forms).filter((c) => !known.includes(c)),
        locale,
      ).toEqual([]);
    }
  });

  it("picks the plural form with Intl.PluralRules (RFC-0055 §1.4)", () => {
    const reviews =
      "{count, plural, one {# opinia} few {# opinie} many {# opinii} other {# opinii}}";
    expect([1, 2, 5, 22].map((n) => pluralFor(reviews, "pl", n))).toEqual([
      "1 opinia",
      "2 opinie",
      "5 opinii",
      "22 opinie",
    ]);
    expect(
      pluralFor("{count, plural, one {# of {max}} other {# of {max}}}", "en", 3, { max: "5" }),
    ).toBe("3 of 5");
    // A message that is no plural is its own `other`, with its arguments filled.
    expect(kitPlural("en", "paginationPage", 4, { n: "4" })).toBe("Page 4");
  });
});
