# ADR-0056: Display and navigation primitives in catalog 1.2, path paging, one pagination renderer

- Status: Accepted
- Date: 2026-12-05 (decided by Halil). RFC-0055 was accepted on 2026-12-05 with every recommended answer (#424). Lands with rollout phase P5a.
- Related:
  - RFC-0055; #413 §2, §7.2 (P5) and §9. ADR-0053 (UI SDK is a structural reference; small pure ports under Apache-2.0), ADR-0054 (`PrimitiveSpec`, `data-slot`, quality matrix), ADR-0055 (intents and docs).
  - RFC-0051 / ADR-0051: every addition is a catalog minor; an older site Worker answers 409 `catalog_unsupported`.
  - RFC-0050 / ADR-0050: the kit (`KitLayout`, `./view`, kit strings) that `KitPagination` and `view.pagination` join.
- Sources:
  - The code at `origin/main` after #451: `packages/astro-renderer/src/{seo,archive,search,routing,kit-words}.ts`, `view/{index,types}.ts`, `kit-strings/en.ts`; `starters/blog/src/components/{Archive,Search}.astro`.
  - UI SDK at `2fe525fb`: `packages/core/src/components/pagination/pagination-range.ts`, `LICENSE` (Apache-2.0), `packages/core/package.json`.

## Context

Sites fake changelogs, ratings and progress in Markdown, paging exists only in theme templates (prev/next, with page-title words known in two languages), breadcrumbs come from two code paths that disagree, and RFC-0020's `Video` never shipped. RFC-0052 (specs, slots, matrix) and RFC-0051 D2 (the 409 for old Workers) make it safe to add components now.

## Decision

1. **Nine primitives and a sortable Table arrive as catalog 1.2**, each one RFC-0052 spec with intent and docs, server ARIA and `data-slot` parts before any script, no new `ch-` classes, closed props, `stability: "experimental"` in its first minor. Rollout P5a–P5h, one PR each.
2. **One pagination renderer** (`paginationHtml`, `packages/astro-renderer/src/kit-pagination.ts`) draws the kit's paging (archives and search, through `KitPagination.astro` and `ThemeView.pagination`) and, from P5b, the Pagination primitive. Its range is a port of UI SDK's `paginationRange`, `clampPage` and `pageCountOf` (`pagination-range.ts`), with the attribution header Apache-2.0 §4(b) asks for, a row in `THIRD_PARTY_NOTICES.md`, and that file copied into the package's `dist/`.
3. **Surface paging uses the path** (`/…/page/<n>`, like archives), canonical and capped by `SURFACE_LIMITS.pagedItems`; `/page/1` is a 301 and anything else a 404. `/search` keeps `?q=&page=` (never cached).
4. **Every word a renderer adds is a kit string**, plurals included: `kitPlural` (one top-level `plural`, `Intl.PluralRules`) and `RenderContext.plural`. The page-title words `PAGE_WORD` and `SEARCH_WORDS` become the kit's `paginationPage` and `searchResultsTitle`, in every registered language.
5. **Never**: Rating or Progress in structured data, video sound without a click, a `controls` video without a caption track.

## Alternatives considered

| Alternative | Pros | Cons | Why not |
|---|---|---|---|
| `?page=n` for surface paging | No routing change | Static builds can't page; cache keys depend on the zone | Path form, like archives |
| UI SDK's Pagination and Rating as dependencies | Less code | 21.5 KB gzip per entry, no server ARIA, beta churn | Port the pure range only |
| A separate kit pager and primitive pager | Each simple | Two markups for one pattern | One renderer |
| Native `<progress>`/`<meter>` | Free semantics | Vendor pseudo-elements; uneven `aria-valuetext` | Server-rendered ARIA |

## Consequences

- **Positive:** agents can place real components where they faked them; paging and page titles read right in 20 languages; the starter's archive keeps its look with one shared renderer.
- **Negative:** the catalog prompt grows (RFC-0054's tiers absorb it); `@cloudhal/astro-renderer` carries a notices file.
- **Risks:** ported code drifting from upstream fixes; the port is small, pinned to a commit and tested against upstream's documented example.
