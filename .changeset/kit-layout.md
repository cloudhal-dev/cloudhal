---
"@cloudhal/astro-renderer": minor
---

New `@cloudhal/astro-renderer/components/KitLayout.astro` (RFC-0050 §3): the page layout of the platform kit. A theme's catch-all route spreads `view.layout` (`loadView`) into it, and it draws the document and head, the announcement and consent bars, the header with its phone menu, the reading column with the preview and translation notices, the footer, toasts and the search modal, with the prefs, chrome and search scripts each page needs. The site's Content-Security-Policy is unchanged. Slots: `head`, `header` (replaces the header), `before-main`, the default slot, `footer-region`, `footer` (replaces the footer) and `body-end`. The header, footer, `MenuPanel`, `NavLink`, `NavMenu` and `SearchDialog` ship as components next to it. The markup uses only `.ch-*` classes and `data-ch-*` attributes. The markup contract the scripts rely on is documented in `src/kit-layout.ts` (`./kit-layout`: the props, `kitModel`, `safeHref`).

- **`virtual:cloudhal/theme-styles`** (served by `cloudhal()`): `KitLayout` imports the project's `src/styles/global.css` through it in `cloudhal dev`, the static build and the Site Worker build. A project without that file gets an empty module and one build warning, and the page then has `platform.css` only.
- **The kit's words** (`./kit-words`: `kitStrings`, `kitLocale`, `KitStrings`): the chrome, consent, notice and search-modal words, as a catalog in every Studio language. English is written by hand; the other languages are machine drafts from `pnpm i18n:import` awaiting review. The precedence is the site's `strings` setting, then the theme's `strings.ts`, then this catalog. `ThemeView.t` is now `KitStrings & ThemeStrings`, so a theme's `strings` only needs its own words plus `notFoundTitle`, `yes` and `no`.
- **New `platform.css` rules**, replacing the utilities of the starter's old `Base.astro`:
  - `:root { --ch-measure: 48rem }`
  - `.ch-body`, the reading column `.ch-main` (`--ch-measure` wide), `.ch-sr-only`, `.ch-gate-notice`, `.ch-translation-notice`
  - the menu link states `.ch-header__current`, `.ch-header__link`, `.ch-footer__current`, `.ch-footer__link`
  - `.ch-footer__legal-nav`
  - The live-surfaces radius rule also skips `.ch-sr-only` submit buttons.

  Old copies of the starter gain these rules and look the same: their markup has none of the new names except `.ch-body` and the two notices, and on those their own utilities set the same values in a higher layer. Checked as a static diff against the frozen 0.3.10, 0.4.0, 0.5.0 and 0.8.0 copies.
