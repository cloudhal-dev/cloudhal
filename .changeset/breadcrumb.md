---
"@cloudhal/core-ts": minor
"@cloudhal/astro-renderer": minor
"@cloudhal/cli": patch
---

One trail per route and the Breadcrumb primitive (RFC-0055 P5c, catalog 1.2).
- `routeTrail` (`view/trail.ts`) builds every route's trail once: a page's is home, the published pages above it in its locale, then the page; an entry's is home, its section's terms, then the entry; an archive's is home, the term's ancestors, then the term. `ThemeView.trail` and `MediaContext.trail` carry it, and the head's `BreadcrumbList` is built from it, so the visible and structured trails can't disagree. JSON-LD keeps the site's name for home; the page shows the new kit word `breadcrumbHome`.
- `Breadcrumb` (`items`: 1–5 `{ label, href }` site paths, `separator` chevron|slash; `experimental`) draws the page's trail; with `items`, home, the items and the page, and the page's `BreadcrumbList` follows them. One per page, page surfaces only (refused in article bodies). The new prop format `path` takes site paths only (`/docs`, never `//`), `isSitePath` in `@cloudhal/core-ts/blocks`.
- `defineTheme({ breadcrumbs: { pages: true } })` adds the breadcrumbs part to pages whose trail has three steps or more (and no Breadcrumb of their own); entries keep theirs. The starter opts in. `KitBreadcrumb.astro` draws the part for a theme without a `breadcrumbs` template. Kit strings `breadcrumb` and `breadcrumbHome` in every language; the starter's own `breadcrumb` word goes. Separators are CSS, so screen readers never read them, and the chevron turns in RTL.
