---
"@cloudhal/astro-renderer": minor
"@cloudhal/cli": patch
---

New subpath `@cloudhal/astro-renderer/view` (RFC-0050 phase A): the platform half of a theme's catch-all route. `getStaticPaths({ config, ARCHIVE_PAGE_SIZE })` lists the static build's paths, and `loadView(Astro, options)` answers a request with a `ThemeView` (the route, the menus and chrome, media, the localized head, the layout's props, the theme's words and the route's data) or with the `Response` that answers it instead: the not-published page, the locale 301, a site redirect, the 410. Response headers and cache tags are set exactly as the starter's route set them. Existing exports, including `./kit`, are unchanged.

The blog starter's `src/pages/[...path].astro` now calls `loadView` (122 lines instead of 484) and renders the same HTML, apart from the stylesheet's hashed file name: the compiled stylesheet loses one unused rule, Tailwind's `filter` utility, which Tailwind's source scan had picked up from the old route's `.filter(…)` calls. Existing projects keep their own route and need no change.
