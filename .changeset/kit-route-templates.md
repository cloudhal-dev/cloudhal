---
"@cloudhal/astro-renderer": patch
---

Kit mode draws an older starter's templates when `src/theme.ts` names none (RFC-0050 §8.4): a `theme.ts` that never mentions `templates` gets the files the older catch-all route imported by path (`src/components/{Article,Breadcrumbs,PostTerms,RelatedPosts,Archive,Search,NotFound}.astro`, those that exist). So a project that `cloudhal upgrade --files` moves to kit mode renders its articles, archives, search and 404 pages as before, without an edit to `theme.ts`. A theme that sets `templates` (with `defineTheme` or as a named export) is unchanged.
