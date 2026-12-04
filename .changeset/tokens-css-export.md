---
"@cloudhal/astro-renderer": minor
---

New export `@cloudhal/astro-renderer/styles/tokens.css` (RFC-0050 decision 2): the design tokens a theme imports from its `global.css`, after Tailwind and its fonts. It holds the `@theme` colour remap onto the site's `--ch-*` variables, the font pairings, the body and the rich-text link rule, as the blog starter's `src/styles/features/tokens.css` had them. The thin blog starter imports it; existing projects keep their own copy and need no change.
