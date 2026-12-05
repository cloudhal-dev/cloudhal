---
"@cloudhal/astro-renderer": minor
"@cloudhal/cli": patch
---

One pagination for the kit's archives and search, and page titles in every language (RFC-0055 P5a).
- `KitPagination.astro` (`./components/KitPagination.astro`) and `paginationHtml` draw `nav[data-slot=pagination]` with plain links, the current page marked, disabled ends as spans and a `compact` variant ("Page 2 of 7"); `ThemeView.pagination` (`{ page, pages, href(n) }`) is set on archives and search.
- The page range is ported from UI SDK under Apache-2.0 (`pagination-range.ts`); the package's `dist/` carries `THIRD_PARTY_NOTICES.md`.
- Kit strings gain `pagination`, `paginationPrevious`, `paginationNext`, `paginationPage`, `paginationStatus` and `searchResultsTitle` in 20 languages; " · Page 3" and "Search: …" titles use them, so they are no longer English or Turkish only.
- `kitPlural(locale, key, count, params)` and `RenderContext.plural` pick a kit message's plural form with `Intl.PluralRules`.
- The starter's archive and search pages use `KitPagination` with their own words and look.
