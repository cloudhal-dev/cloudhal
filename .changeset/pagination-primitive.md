---
"@cloudhal/core-ts": minor
"@cloudhal/astro-renderer": minor
"@cloudhal/cli": patch
---

Catalog 1.2 starts with the Pagination primitive and paged entry lists (RFC-0055 P5b).
- `Pagination` (`source`, `variant` numbers|compact, `siblings` 0–2, `align`; `experimental`) pages one `$source: entries` list of its surface. Checks: `source` names one of the surface's entry lists (the refusal lists them), and a page holds one Pagination. `SURFACE_LIMITS.pagedItems` is 1000. `CATALOG_VERSION` is 1.2.
- Page n of a page with a Pagination is `/…/page/<n>` (`/page/<n>` for the home page): it renders with scripts off and is self-canonical, titled " – Page n" in the page's language, and tagged with the site's list tag, so a publish purges every page. `/…/page/1` is a 301; padded numbers and pages past the list or past the cap are 404; a published page at the same path wins; static builds write every page.
- `loadPagedSources`, `pickEntries`' `offset`, `MediaContext.paging` and `RouteResult`'s `paged`. Previews draw page 1.
