# Kit-mode fixture: a thin project (RFC-0050 phase D1)

`src/` and `astro.config.mjs` stand for a thin project: no route, layout or endpoint files, and no
copies of the platform CSS. `astro.config.mjs` is the starter's with `kit` switched on, so the
package injects the catch-all route, the endpoints and the locale middleware. The theme keeps:

- `src/theme.ts`: `defineTheme` with the templates, section and block components;
- `src/settings.ts`: the design settings and the data hooks (`ARCHIVE_PAGE_SIZE`, …);
- `src/blocks.ts`, `src/strings.ts`, `src/fonts.ts`, `src/icons.ts`: the theme's data;
- `src/components/`: the starter's templates, unchanged, and the `promo-hero` block, whose type
  declares `overlaysHeader: "inverse"` (the custom-hero case, RFC-0050 §7);
- `src/styles/global.css`: the theme's own CSS only.

`test/kit-mode.test.ts` copies it over a project from `cloudhal init`, builds it and compares the
pages with the starter's.
