---
"@cloudhal/cli": minor
"create-cloudhal": minor
---

New projects use the thin layout (RFC-0050 phase D). The blog starter that `cloudhal init` and `npm create cloudhal` copy keeps only its theme: `src/theme.ts` (`defineTheme` with the templates, section components and block components), `src/settings.ts` (the design settings and the data hooks `ARCHIVE_PAGE_SIZE`, `NAV_CATEGORIES`, `RELATED_POSTS` and `collectionIndex`, moved from `theme.ts`), its components, words, fonts, block types and the theme's own CSS. `astro.config.mjs` switches on kit mode, so `@cloudhal/astro-renderer` serves the routes, the endpoints, the layout and the locale middleware, and its `platform.css` styles Cloudhal's markup. `src/pages/`, `src/middleware.ts` and 17 stylesheets in `src/styles/features/` are gone; `global.css` imports the tokens from `@cloudhal/astro-renderer/styles/tokens.css`. New sites render the same pages as before, pixel for pixel, with a compiled stylesheet about 45% smaller.

**Existing projects keep working unchanged.** Their own routes, layout and stylesheets stay where they are, `upgrade` never writes them, and `cloudhal deploy` builds them as they are. The starter index keeps the removed paths with their hooks, so `cloudhal info` and `cloudhal doctor` treat them as before.

- `deploy --release` refuses a project with its own routes as before; the message now says it has the older release layout and to deploy it with `cloudhal deploy`.
- The managed block in `AGENTS.md` lists only the thin starter's platform files (with a line for an older project's copies); the marker stays `v=1`. The `cloudhal-site-upgrade` skill names the same files.
- The template sync removes the template's routes, middleware and package stylesheets, and its pull request says why.
