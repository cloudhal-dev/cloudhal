# @cloudhal/astro-renderer

## 0.14.0

### Minor Changes

- e868322: Catalog 1.1's other P3 upgrades (RFC-0052 §6, #413 P3b). Content without the new props draws as before, with two deliberate exceptions noted below.
  
  - **Accordion `exclusive`:** its Disclosures' `<details>` share `name="<the Accordion's scoped id>"`, the browser's own exclusive accordion.
  - **Divider `decorative`:** `role="none"`.
  - **Dialog and Drawer `description`:** a `<p data-slot="dialog-description">` (or `drawer-description`) under the header, named by the dialog's `aria-describedby`.
  - **Select `placeholder`:** a first `<option value="" disabled>`, selected while the value is none of the options.
  - **Slider `valueText`:** the input's `aria-valuetext`, and what the output shows; a bound one follows the data through the runtime.
  - **Field helper:** TextField and NumberField `error` draw a `text-field-error`/`number-field-error` part while the field is invalid, after the help in `aria-describedby`. With a bound `invalid`, the part is always there and the runtime keeps its text, empty while valid. `fieldExtras` also returns `error`.
  - **Button `pending`:** declared for runtimes (RFC-0053). `platform.css` gives `[data-slot="button"][data-pending]` a progress cursor, and the kit catalog gains `sending` (English only until the next `pnpm i18n:import`).
  - **Carousel:** each marker link is now the `carousel-marker` part (`data-slot="carousel-marker"`, a change to every carousel's HTML). The carousel module moves to `runtime-src/carousel.ts` and is served as `/_cloudhal/carousel.4.js`, with `carousel.1`–`3` kept as aliases. It now also marks the current marker with `data-current` beside `aria-current="true"`. The server marks none current, since without the module the reader scrolls freely.
  - **Static Slider fix (#413 P2d):** a Slider whose value is bound to no data showed its first value forever. The new `slider` module (`/_cloudhal/slider.1.js`, 296 bytes gzip) moves its output with the input and keeps `aria-valuetext` equal to the output. It loads only for such Sliders and for those with `valueText`, so surfaces with a static Slider gain one script tag.
  
  `platform.css` styles the new parts by slot under `:where(.ch-surface, .ch-kit)`. Old theme copies gain only these rules, which match markup they never drew.
- bd85cec: RFC-0052 P1b: every surface primitive renders through `defineRenderer`, and each part it writes carries `data-slot="<slot>"` or `"<slot>-<part>"` from its spec (302 attributes on the catalog gallery). Nothing else in the HTML changes: classes, tags, attribute order, text and ARIA are byte-identical once the slots are removed. `slotAttrs(spec, part, { state, ids })` gives theme overrides the same attributes. Heading and Text specs gain their split-reveal parts (`split`, `word`, `char`).
- 7755c12: One pagination for the kit's archives and search, and page titles in every language (RFC-0055 P5a).
  - `KitPagination.astro` (`./components/KitPagination.astro`) and `paginationHtml` draw `nav[data-slot=pagination]` with plain links, the current page marked, disabled ends as spans and a `compact` variant ("Page 2 of 7"); `ThemeView.pagination` (`{ page, pages, href(n) }`) is set on archives and search.
  - The page range is ported from UI SDK under Apache-2.0 (`pagination-range.ts`); the package's `dist/` carries `THIRD_PARTY_NOTICES.md`.
  - Kit strings gain `pagination`, `paginationPrevious`, `paginationNext`, `paginationPage`, `paginationStatus` and `searchResultsTitle` in 20 languages; " · Page 3" and "Search: …" titles use them, so they are no longer English or Turkish only.
  - `kitPlural(locale, key, count, params)` and `RenderContext.plural` pick a kit message's plural form with `Intl.PluralRules`.
  - The starter's archive and search pages use `KitPagination` with their own words and look.
- c86686e: RFC-0052 §6 (#413 P3a): the markup version switch and Tabs v2. `defineTheme({ markup: 2 })` (or a named `markup` export of `src/theme.ts`) renders surfaces in markup 2; anything but 1 or 2 is refused, and a theme that leaves it out stays on markup 1, byte for byte. Kit mode passes the version to every surface on the page. Feeds and `llms.txt` stay on markup 1. The site Worker's `/__cloudhal/features` reports it as `catalog.markup`.
  
  In markup 2, Tabs draw as a real tablist: `[data-slot="tabs-list"][role="tablist"]` (named by the new `label` prop), `<button role="tab">` with `aria-selected`, a roving `tabindex` and `aria-controls`, and `[role="tabpanel"]` panels labelled by their tab, the unselected ones `hidden="until-found"`. The radios and the 24-panel CSS selector are gone. The new `tabs` module (`/_cloudhal/tabs.1.js`, 841 bytes gzip) loads only on markup-2 surfaces with Tabs. It adds automatic activation with the arrows (Left and Right swapped right to left), Home and End with wrapping, clicks, `beforematch` (find-in-page and fragment links select the tab), and an indicator bar placed through `--ch-active-tab-inline-start`/`-inline-size`. Until it binds, the list carries `data-ch-pending`. Without scripting, `@media (scripting: none)` hides the list and shows every panel under its own label. `platform.css` styles the parts by `data-slot` under `:where(.ch-surface, .ch-kit)`; older theme copies gain only these rules.
- 68a935f: RFC-0052 §5 (#413 P3c): a theme's own component for a surface node (`defineTheme({ blocks: { Tabs: MyTabs } })`) gets two more props, typed as `SurfaceOverrideProps` in `@cloudhal/astro-renderer/surfaces`: `slots(part, n?)`, a part's attributes to spread (`<div {...slots("list")}>`; `data-slot`, role, ARIA and presence states as Cloudhal's own markup writes them in the page's markup version, from the primitive's spec), and `t(key, params?)`, the kit's words in the page's language. In previews only, an override of a primitive whose runtime module binds by slot is preceded by an inert `<template data-ch-expects="tabs tabs-list tabs-panel tabs-tab" data-ch-for="<id>" data-component="Tabs">`, which `render_page` checks; the site's HTML is unchanged.

### Patch Changes

- d53298d: The platform's icon buttons (dialog and drawer close, lightbox navigation, announcement close, carousel arrows) draw a 2 px focus ring in the text colour. Chrome's default ring measured too faint on dark surfaces in the new Chrome accessibility tier (#413 P2d). A carousel arrow at either end is now dimmed by its colour instead of `opacity`, which faded its focus ring too. Older theme copies gain the ring and the dimmed colour.
- dcaf4d7: RFC-0052 P2b: one registry of the `/_cloudhal/` modules (`src/client-modules/registry.ts`), which `cloudhal dev` and builds both serve, with `lock.json` pinning each module's version and code hash, checked by `node scripts/runtime-modules.ts --check`. No served path or byte changes.
- Updated dependencies [e868322]
- Updated dependencies [c86686e]
- Updated dependencies [c83a7ac]
- Updated dependencies [71f55df]
- Updated dependencies [bd85cec]
- Updated dependencies [ab981e3]
- Updated dependencies [68a935f]
- Updated dependencies [14f6ddc]
- Updated dependencies [48b8f9a]
  - @cloudhal/core-ts@0.14.0
  - @cloudhal/comments@0.14.0
  - @cloudhal/analytics@0.14.0
  - @cloudhal/core-contracts@0.14.0
  - @cloudhal/storage@0.14.0

## 0.13.0

### Minor Changes

- 8224972: RFC-0051 §3: the site Worker's `/__cloudhal/features` adds `catalog: { version, hash }`, and a new `GET /__cloudhal/catalog` on the same purge token answers the catalog manifest (`no-store`). Both live in `src/catalog-route.ts`. The theme's block types come from `virtual:cloudhal/theme-data`'s `blockTypes` (`src/blocks.ts`), which the integration serves with or without kit mode; the manifest is built once per isolate. A theme whose data does not load keeps `features` answering without `catalog` (the admin then counts the Worker as catalog 1.0) and gets a 500 from the catalog route.
- 2ba1204: New `@cloudhal/astro-renderer/components/KitLayout.astro` (RFC-0050 §3): the page layout of the platform kit. A theme's catch-all route spreads `view.layout` (`loadView`) into it, and it draws the document and head, the announcement and consent bars, the header with its phone menu, the reading column with the preview and translation notices, the footer, toasts and the search modal, with the prefs, chrome and search scripts each page needs. The site's Content-Security-Policy is unchanged. Slots: `head`, `header` (replaces the header), `before-main`, the default slot, `footer-region`, `footer` (replaces the footer) and `body-end`. The header, footer, `MenuPanel`, `NavLink`, `NavMenu` and `SearchDialog` ship as components next to it. The markup uses only `.ch-*` classes and `data-ch-*` attributes. The markup contract the scripts rely on is documented in `src/kit-layout.ts` (`./kit-layout`: the props, `kitModel`, `safeHref`).
  
  - **`virtual:cloudhal/theme-styles`** (served by `cloudhal()`): `KitLayout` imports the project's `src/styles/global.css` through it in `cloudhal dev`, the static build and the Site Worker build. A project without that file gets an empty module and one build warning, and the page then has `platform.css` only.
  - **The kit's words** (`./kit-words`: `kitStrings`, `kitLocale`, `KitStrings`): the chrome, consent, notice and search-modal words, as a catalog in every Studio language. English is written by hand; the other languages are machine drafts from `pnpm i18n:import` awaiting review. The precedence is the site's `strings` setting, then the theme's `strings.ts`, then this catalog. `ThemeView.t` is now `KitStrings & ThemeStrings`, so a theme's `strings` only needs its own words plus `notFoundTitle`, `yes` and `no`.
  - **New `platform.css` rules**, replacing the utilities of the starter's old `Base.astro`:
    - `:root { --ch-measure: 48rem }`
    - `.ch-body`, the reading column `.ch-main` (`--ch-measure` wide), `.ch-sr-only`, `.ch-gate-notice`, `.ch-translation-notice`
    - the menu link states `.ch-header__current`, `.ch-header__link`, `.ch-footer__current`, `.ch-footer__link`
    - `.ch-footer__legal-nav`
    - The live-surfaces radius rule also skips `.ch-sr-only` submit buttons.
  
    Old copies of the starter gain these rules and look the same: their markup has none of the new names except `.ch-body` and the two notices, and on those their own utilities set the same values in a higher layer. Checked as a static diff against the frozen 0.3.10, 0.4.0, 0.5.0 and 0.8.0 copies.
- 62211e1: Kit mode (RFC-0050 §5, phase D1): `cloudhal({ kit: { routes: { rss, llms, search, sitemap, robots } } })` in `astro.config.mjs` lets a thin project drop its route, layout and endpoint files. Without `kit`, nothing changes: no route, middleware or module is added.
  
  - **Routes.** The catch-all `/[...path]` is always injected; each switch set to `true` injects its endpoint and its per-path twin (`/rss.xml` and `/[...path]/rss.xml`, `/llms.txt` and `/[...path]/llms.txt`, `/search.json` and `/[...path]/search.json`; `/sitemap.xml` and `/robots.txt` have no twin). They are the starter's files, moved into the package, and are prerendered in a static build only (`prerender: !(cloudflare || dev)`). A project route with the same pattern (parameter names aside: `[...slug]` is `[...path]`) fails the build with a message naming both files. The locale middleware is added at `order: "post"` and now runs once per request even when a project registers it too.
  - **Theme modules.** `virtual:cloudhal/theme-data` (the exports of `src/blocks.ts`, `fonts.ts`, `icons.ts`, `strings.ts` and `settings.ts`, which wins) is all the endpoints import; `virtual:cloudhal/theme` (`src/theme.ts`) only the catch-all route. Their types are in `astro-env.d.ts`.
  - **Theme hooks.** `defineTheme({ templates, components, blocks, layout, head, bodyEnd, statusPage })` from `@cloudhal/astro-renderer/view` is the optional default export of `src/theme.ts`; it throws on an unknown name. Today's named exports work too. Templates (`breadcrumbs`, `entry`, `postTerms`, `relatedPosts`, `archive`, `search`, `notFound`) get exactly the props the starter's route passed them, plus `view`. Data hooks (`ARCHIVE_PAGE_SIZE`, `NAV_CATEGORIES`, `RELATED_POSTS`, `collectionIndex`) are read from `settings.ts` first, then from `theme.ts`. `head` and `bodyEnd` are drawn at the end of `<head>` and `<body>`; the site's Content-Security-Policy is unchanged, so an inline `<script>` in them is left out with a warning (bundled scripts and JSON data blocks pass). The status pages' hook is read from `defineTheme`'s `statusPage` as well as from a named `statusPage` export.
  - **Custom heroes.** `loadView` takes the theme's `blockTypes`, so a page that opens on a theme block whose type declares `overlaysHeader` (`@cloudhal/core-ts`) gets the transparent header. The kit route passes them; an existing route that does not keeps a solid header there, as before.
  
  `platform.css` no longer depends on `!important`, which its cascade layer drops: the slide page transition, the carousel's smooth scrolling and the search dialog's and overlays' transitions apply only without reduced motion, a hidden pause control stays hidden, and the reader's pause stops every loop. Under `prefers-reduced-motion: reduce` a project with no CSS of its own besides Tailwind now gets no transition, animation or smooth scrolling from the platform. Pages of existing sites render the same.
- 3b7502d: New `@cloudhal/astro-renderer/styles/platform.css` (RFC-0050 §4): the CSS for the markup and scripts of the renderer (surfaces, blocks, motion, carousels, overlays, the chrome and its menus, the search dialog, comments, icons, languages, and the package-markup rules of the prose, article and search styles), precompiled with Tailwind 4.3 into the nested cascade layer `components.cloudhal`. It declares Tailwind's layer order itself (`@layer properties; @layer theme, base, components, utilities;`), so in either load order it sits above Tailwind's preflight and below its utilities; a project's unlayered CSS always wins, and it uses no `!important`.
  
  **Visible change for existing sites:** `cloudhal()` now injects it into every page (`injectScript("page-ssr")`), old copies of the starter included. A copy's own unlayered rules win property by property, so it only fills in what the copy lacks. Checked against every released starter (a static diff of selectors and properties): copies from 0.3.4 to 0.11.0 each gain one rule, and 0.12.0 copies gain nothing. On screens narrower than 768 px, a scrollytelling section's sticky panel (`.ch-scrolly > :first-child`) now keeps the height of its tallest card so far (`min-height: var(--ch-scrolly-panel-h, 0px)`, #288), so a shorter card no longer moves the steps. A value an old copy already declares is not changed. The cost is a second stylesheet of rules the copy mostly has (about 15 KB gzipped in the built stylesheet). `cloudhal({ platformCss: false })` in `astro.config.mjs` turns the injection off; as for any edit to that file, `deploy --release` then refuses the project. The site's Content-Security-Policy is unchanged.
- 7d1188f: New subpath `@cloudhal/astro-renderer/view` (RFC-0050 phase A): the platform half of a theme's catch-all route. `getStaticPaths({ config, ARCHIVE_PAGE_SIZE })` lists the static build's paths, and `loadView(Astro, options)` answers a request with a `ThemeView` (the route, the menus and chrome, media, the localized head, the layout's props, the theme's words and the route's data) or with the `Response` that answers it instead: the not-published page, the locale 301, a site redirect, the 410. Response headers and cache tags are set exactly as the starter's route set them. Existing exports, including `./kit`, are unchanged.
  
  The blog starter's `src/pages/[...path].astro` now calls `loadView` (122 lines instead of 484) and renders the same HTML, apart from the stylesheet's hashed file name: the compiled stylesheet loses one unused rule, Tailwind's `filter` utility, which Tailwind's source scan had picked up from the old route's `.filter(…)` calls. Existing projects keep their own route and need no change.
- a4d8e42: New export `@cloudhal/astro-renderer/styles/tokens.css` (RFC-0050 decision 2): the design tokens a theme imports from its `global.css`, after Tailwind and its fonts. It holds the `@theme` colour remap onto the site's `--ch-*` variables, the font pairings, the body and the rich-text link rule, as the blog starter's `src/styles/features/tokens.css` had them. The thin blog starter imports it; existing projects keep their own copy and need no change.
- 19d3756: RFC-0051 §4, phase C: content that no longer fits the catalog is shown, not silently left out. Surface components, component sections, `::` directives, body ```` ```surface ```` fences, markdown field values and the footer region migrate at read time, then each node that still does not draw becomes:
  - in a preview (`media.preview`: signed preview links, `preview.ts` documents), a labelled placeholder in its place, `<div class="ch-dropped" data-ch-dropped="<id>" data-reason="<reason>" role="note">`, with the kit's words (new `dropped` strings in every language) and what did not check; styles in `platform.css`;
  - on the live site, an inert `<template data-ch-dropped="<id>" data-reason="<reason>"></template>` carrying the reason code only, and one `cloudhal.block_drop` JSON line through `console.warn`, de-duplicated per isolate (at most 256 keys).
  
  `MediaContext.drop` (`{ where?, path? }`) places drops; `Sections` takes `where` (the footer region passes `"footer"`). The old `.ch-surface-problem` box for a broken fence is replaced by these placeholders.

### Patch Changes

- f50db86: A theme block type that declares a built-in's name no longer breaks rendering (RFC-0051 §2): the built-in's type and component draw it, and one `cloudhal.block_name_conflict` line is logged. `themeComponents` drops the theme's component for such a type; a component that only restyles a built-in, without declaring a type, still applies.
- a429cc5: Kit mode draws an older starter's templates when `src/theme.ts` names none (RFC-0050 §8.4): a `theme.ts` that never mentions `templates` gets the files the older catch-all route imported by path (`src/components/{Article,Breadcrumbs,PostTerms,RelatedPosts,Archive,Search,NotFound}.astro`, those that exist). So a project that `cloudhal upgrade --files` moves to kit mode renders its articles, archives, search and 404 pages as before, without an edit to `theme.ts`. A theme that sets `templates` (with `defineTheme` or as a named export) is unchanged.
- b0a0e9f: Overlays are easier to use with a keyboard and on right-to-left pages (#413 P0). The overlay module is now `overlay.2.js`, and `overlay.1.js` serves the same code, so cached pages get the fixes too.
  
  - Tooltips meet WCAG 1.4.13 in browsers without `interestfor`. The pointer can move onto a tooltip, the tooltip stays while its trigger is hovered or focused, and Escape pressed anywhere hides it.
  - Escape always closes a dialog. `dismiss: "explicit"` now only turns off closing by a backdrop click, and renders as `closedby="closerequest"`.
  - Popovers and site menus are placed with logical `position-area` values, so `start` and `end` follow the reading direction. The fallback placement mirrors on right-to-left pages too.
  - A lightbox's arrow keys follow the reading direction, and its thumbnails announce that they open a dialog.
- a788644: Page words the renderer wrote in Turkish or English only (dialog close, lightbox, carousel slides and controls, the chart's data button, the no-JavaScript note, the motion pause button, footnotes and the preview's skip link) now come from the kit catalog in all 20 languages, with a new `kitWord(locale, key, params)` helper. The translations other than English and Turkish are AI drafts awaiting review. The platform CSS uses logical properties throughout (quotes, lists, callouts, comments, tables, the skip link), so pages mirror on right-to-left languages; a test keeps both from regressing.
  
  Projects on an old theme copy (before the thin starter) keep their look in left-to-right languages. In right-to-left languages their copy's left-side rules stay and `platform.css` adds the start side, so quotes, callouts, comment replies and testimonials show a rule on both sides until the theme takes the platform CSS with `cloudhal upgrade --files`.
- 4759626: Every first-party module under `/_cloudhal/` is now listed in one test with a gzip budget and a reason for each place it writes markup, sets a URL or navigates (#413 P0). It adds budgets for `surface`, `chart` and `embed`, which had none. Nothing changes at run time.
- fdbbadf: Tabs, Toggle and Slider fixes for accessibility and no-JavaScript use (#413 P0):
  
  - Tabs switch between up to 24 panels without JavaScript. Before, the CSS stopped at 8 panels, and previews stopped at 4. Past 24, every panel shows, so no content is lost.
  - A Toggle without a `label` no longer renders an unnamed `role="radiogroup"`. ARIA requires a name for that role.
  - A Slider's shown value is hidden from assistive technology, so the slider's accessible name stays its label. The range input already announces its value.
- Updated dependencies [ea0f13d]
- Updated dependencies [8987113]
- Updated dependencies [c639669]
- Updated dependencies [16505fa]
- Updated dependencies [9220769]
- Updated dependencies [c2ee0b1]
- Updated dependencies [89d9c2b]
- Updated dependencies [82a8f99]
- Updated dependencies [c9b03e4]
- Updated dependencies [15ac095]
- Updated dependencies [9592a16]
  - @cloudhal/core-ts@0.13.0
  - @cloudhal/core-contracts@0.13.0
  - @cloudhal/comments@0.13.0
  - @cloudhal/analytics@0.13.0
  - @cloudhal/storage@0.13.0

## 0.12.0

### Minor Changes

- f215f7d: RFC-0045 rollout step 8.0: hardening and the capability for listings and structured data by reference (see the RFC's "Amended in 8").
  
  - **`list_field_type` (422).** A field whose type takes no operator can no longer be newly listed in `listFields`. That is a repeater, always, and a reference until listings by reference arrive (8a). Before, any field was accepted and got rows that no query could read. A type change of a listed field into one of these types is refused the same way.
  - **Existing listings are kept.** A collection that already lists a repeater or a reference keeps it through unrelated writes, and bundles that hold one import as they are. `cloudhal import --dry-run` and Studio's "Listing fields" now name such fields, and Studio's picker no longer offers them.
  - **`fields: 3`, defined but not reported yet.** `FieldTypeSupport.supported(siteId, version)` takes a version: `REFERENCE_TYPES_VERSION` (2, the default) for the two types, `REFERENCE_LISTINGS_VERSION` (3) for step 8. The admin Worker keeps the highest version per site Worker (`SiteConfirmations.fields` now holds numbers). The site Worker still reports `fields: 2`; the last step-8 PR raises it.
  - **`reference_listings_unsupported` (409).** One gate (`references/listing-gate.ts`) refuses a reference list field, and a `contentList` condition or order on a reference field, unless the site's renderer reports 3. It runs on site writes, page writes, field operations and bundles (import, push, pull, restore). Interactive writes refuse only what they add; bundles count every use. Node and the playground (`FIELDS_SUPPORTED`) accept every version.
  - **Nothing changes on Cloudflare yet.** A site Worker at 2 keeps taking reference and repeater fields; step 8's listings stay refused there until the release that enables them.
- 1f2efea: RFC-0045 rollout step 8a: listings by reference (see the RFC's "Amended in 8a").
  
  - **A reference field can be a listing field.** Its conditions are `eq`, `ne`, `in`, `set` and `unset` on translation group ids, with a multiple select's meaning for a multiple reference (contains, contains any). There is no ordering and no `all`. The values come from `resolveFields`, so a translation filters by its original's non-localized reference.
  - **Member ids read as their group's** in every query path: the store's `queryContentEntries` (API `GET …/entries?where=`, MCP `list_entries`), `contentList` sections (stored as group ids on page writes) and the renderer's `queryEntries`/`contentList`.
  - **Rebuild:** `entry_list_values` rows hold reference group ids now, and the list fingerprint's format is 3, so every listed collection is rebuilt once by `lists.backfill` (Cloudflare) or at start-up (`rebuildListValues`, Node). Until then listings answer from the in-memory evaluator.
  - **Studio:** a content list condition on a reference picks its entries with the entry picker. A collection list shows a reference column as titles and filters it by a chosen entry. The "Listing fields" warning now names repeaters only.
  - **On Cloudflare nothing changes yet:** the site Worker still reports `fields: 2`, so reference listing fields and conditions on them stay refused (`reference_listings_unsupported`) until the release that enables step 8.
- 0fb2f95: RFC-0045 rollout step 8b: structured data from references (see the RFC's "Amended in 8b").
  
  - **Contract:** a fifth structured-data source, `ReferenceValueSource` (`{ "kind": "reference", "field": "venue", "property": "title" }` or `"targetField": "city"`), and the `ReferenceValueProperty` enum (`title`, `url`, `summary`).
  - **Event.location from a venue entry:** a preset can read the entry a single, one-target reference field names. That is the member the page shows (its language, the site's fallback, published and not gated), with a translation's non-localized fields read from its original. Without one, its properties are left out, and a missing required one keeps the `BlogPosting`.
  - **Checks:** `structured_data_invalid` when the source names a field that is not such a reference, gives both or neither of `property`/`targetField`, or reads a card property or target field the path does not take. Field operations on the target's field see the presets that read it (rename follows, remove and an unfitting retype are refused).
  - **Previews:** MCP `preview_structured_data` and Studio's preview read the working copy's published referenced entries.
  - **Studio:** the structured-data card offers "From Venue: Title", "From Venue: City" and the like.
  - **On Cloudflare nothing changes yet:** the site Worker still reports `fields: 2`, so a write that adds a reference source is refused (`reference_listings_unsupported`) until the release that enables step 8.
- e8eabce: RFC-0045 rollout step 8c: filter by a referenced entry's field, and listings and structured data by reference enabled on Cloudflare (see the RFC's "Amended in 8c").
  
  - **One hop through a reference:** a listing condition can name `<reference>.<field>`, as in `{"field":"venue.city","op":"eq","value":"Istanbul"}`.
    - The reference must be a listed one with one target collection. The field must be a listing field of that collection (not a reference), and its type's operators apply. The condition counts toward the four.
    - The venue that counts is the one the view shows, in the entry's language (the default language's under `default-with-notice`). On the site that means published and not gated; in Studio, the API and `list_entries`, any member that is not archived.
    - No venue means no match, `ne` and `unset` included.
    - It is answered by a join over `entry_list_values`, so a venue's edit shows in the next listing. Sorting by a referenced field is not offered.
  - **Contract:** `FieldCondition.field` accepts one dot.
  - **Guards:** while a section filters through a reference, unlisting, removing or retyping the target's field or the reference is refused (`list_field_in_use`), as is pointing the reference at other collections. A rename of either rewrites the condition.
  - **Enabled on Cloudflare:** the site Worker now reports `fields: 3`. Once it is deployed (`cloudhal deploy`), its sites accept:
    - reference listing fields and `contentList` conditions on them (8a);
    - `ReferenceValueSource` presets (8b);
    - one-hop conditions.
  
    A site still served by an older site Worker answers `409 reference_listings_unsupported`. Node and the playground take them as before.
  - **Not yet:** Studio's condition builder offers no one-hop fields; agents and the API write them, and Studio keeps them.
- 42ee52a: Observability for self-host (#293; RFC-0047 §7a).
  - **Traces.** `OTEL_EXPORTER_OTLP_ENDPOINT` takes `https://` too, and `OTEL_EXPORTER_OTLP_HEADERS` adds a backend's headers. Every export carries `x-cloudhal-instance` and `x-cloudhal-version` headers for the collector to turn into resource attributes.
  - **Metrics.** The admin Worker gains `GET /api/metrics` (Prometheus text). It is off unless `CLOUDHAL_METRICS_TOKEN` is set, and then answers only that bearer token. It covers requests of the admin and site Workers (the site's through `/__cloudhal/metrics`), publish durations, scheduler lag and health, and store errors.
  - **Supporting changes.** `D1Driver` takes an `onError` hook, and `@cloudhal/core-ts` exports the per-isolate counters (`RequestMetrics`, `Histogram`).
  - **Recipes.** The compose file gains an `otel` profile (an OpenTelemetry Collector with `otel-collector.yaml`), Caddy no longer serves `/api/metrics` publicly, and the Helm chart gains `otel.headersSecret` and `metrics.enabled`.

### Patch Changes

- 1cde17d: Spanish status pages read the way a native speaker decided (#355): impersonal phrasing instead of tú, and "Disponible de nuevo: {time}" for the return time. Studio's Spanish uses the same reviewer's wording for the consent screen, connected agents, collections and listings.
- ec7ea96: Swedish (`sv`, Svenska): Studio and the site status pages in Swedish, an AI translation awaiting review on Weblate. Studio's language menu lists it under "Machine translated".
- 3bde876: Studio previews show their images again when Studio and the site are on different hosts (#383). Preview HTML pointed blob images at the site's `/media/…` path, which only the site's host serves; Studio answered it with its own HTML. Previews now name a short-lived signed URL that Studio serves itself, `GET /api/sites/:siteId/preview-media/:assetId/<slug>.<ext>?v=…&exp=…&sig=…`: HMAC-SHA256 over the site, asset, SHA-256 prefix and expiry, with a key derived (HKDF) from `CLOUDHAL_PREVIEW_SECRET` or else `BETTER_AUTH_SECRET`. The signature is the credential, because the sandboxed preview sends no session cookie and has an opaque origin (the route answers `Cross-Origin-Resource-Policy: cross-origin`). Expiries are bucketed to 6 hours, so re-renders keep the same URL and the browser cache hits. Covers, section images, `asset:` references, Markdown `/media/…` images and drafts' never-published uploads are all rewritten; external images keep their URL. A taken-down file answers 410. The playground routes these URLs to their session without the cookie.
- 0842229: Scroll stories on phones (#288): where the theme stacks a `Scrolly`'s sticky panel above the steps, the current step is now the one the reader sees below the panel, not the one passing beneath it. The motion module (now `/_cloudhal/motion.5.js`, with `motion.4.js` as an alias) measures the panel and puts the line in the middle of the screen below it; beside the steps (wide screens) the band is unchanged. It also writes the panel's tallest height to `--ch-scrolly-panel-h`, which the blog starter uses as the stacked panel's `min-height`, so a shorter card no longer pulls the steps up. Themes created before this get the new line on upgrade without a CSS change; copying the one-line `min-height` rule from the starter's `motion-scroll.css` adds the steadier panel.
- Updated dependencies [71e377e]
- Updated dependencies [4360189]
- Updated dependencies [ae08828]
- Updated dependencies [3bde876]
- Updated dependencies [f215f7d]
- Updated dependencies [1f2efea]
- Updated dependencies [0fb2f95]
- Updated dependencies [e8eabce]
- Updated dependencies [c0e8651]
- Updated dependencies [fd496b4]
- Updated dependencies [4e175b1]
- Updated dependencies [42ee52a]
- Updated dependencies [b16a16e]
  - @cloudhal/core-ts@0.12.0
  - @cloudhal/storage@0.12.0
  - @cloudhal/core-contracts@0.12.0
  - @cloudhal/comments@0.12.0
  - @cloudhal/analytics@0.12.0

## 0.11.0

### Patch Changes

- f4eee27: `@astrojs/cloudflare` 14.4.9 with wrangler 4.168. The integration's `@cloudflare/vite-plugin` 1.70 refuses an older wrangler at build time, so the starter's wrangler range is now `^4.168.0`. The tree's Vite is one 8.3.8, so Astro and the integration's plugin run the same Vite.
- Updated dependencies [74ba722]
- Updated dependencies [5f4ce1b]
- Updated dependencies [107365c]
  - @cloudhal/core-ts@0.11.0
  - @cloudhal/storage@0.11.0
  - @cloudhal/comments@0.11.0
  - @cloudhal/analytics@0.11.0
  - @cloudhal/core-contracts@0.11.0

## 0.10.1

### Patch Changes

- @cloudhal/analytics@0.10.1
  - @cloudhal/comments@0.10.1
  - @cloudhal/core-contracts@0.10.1
  - @cloudhal/core-ts@0.10.1
  - @cloudhal/storage@0.10.1

## 0.10.0

### Patch Changes

- 4cb3ac6: The `cloudflare` target no longer bakes `dataDir` into `virtual:cloudhal/config` (#239, RFC-0046 §11b). The Site Worker reads D1 and R2 through its bindings and never read the field. The baked value was the build machine's absolute data path, so a release bundle built in CI would have carried that path to every deployment. Node targets (`cloudhal dev`, static builds) keep it.
  
  The virtual module is now typed as `VirtualCloudhalConfig`, with `dataDir` optional; the type is exported, and the starter's `env.d.ts` uses it. Theme code that reads `dataDir` must handle its absence on the Cloudflare Site Worker.
- f41802b: `cloudhal deploy --release` installs the signed release of the CLI's own version instead of building the project (RFC-0046 §11b, #227).
  
  - **Trust lists.** On every run it fetches the signed key list and yank list from cloudhal.dev and verifies them against the pinned root. It never falls back to an older copy. It keeps a yank memory in `~/.cloudhal/release-trust.json`, so a rolled-back list, a replayed key list or a revoked yank key is refused.
  - **Before the root ceremony** no root is pinned, so the command refuses and names the ceremony.
  - **The release.** The release must be published (not a draft) and carry a bundle; `v0.8.0` and older have none. The CLI verifies it with `@cloudhal/release-verify`: the keys reduced by both lists, yanked versions refused, and every file checked against its digest.
  - **The attestation.** It checks the build-provenance attestation with `gh`. `--allow-single-factor` continues on the release key alone when `gh` is unavailable; a failed attestation is always refused.
  - **The project.** Its theme files must equal the CLI's own starter, unless `--discard-local-theme` is given. Its `cloudhal.json` build keys must match the starter's, a key the CLI does not know is refused, and the installed wrangler must be at least the bundle's.
  - **Refused projects.** Projects attached to another installation, multi-site projects and Workers Builds are refused.
  - **Deploying.** The verified files are extracted into a fresh `.cloudhal/deploy/release/<version>/`. Both Workers are then deployed with `no_bundle` wrangler configs that upload exactly those bytes.
  - **Offline and dry runs.** `--from <dir>` installs offline from the assets and both lists, and `--release --dry-run` stops before wrangler.
  
  The CLI now depends on `@cloudhal/release-verify`.
  
  `@cloudhal/release-verify` now typechecks under every consumer's lib settings: WebCrypto inputs are `ArrayBuffer`-backed views, and the gzip pipe is typed through explicitly. `@cloudhal/astro-renderer` names the Site Worker's single-site choice `singleSiteId`, so a test holds that `CLOUDHAL_SITE_ID` overrides the built id.
- Updated dependencies [61825b8]
- Updated dependencies [74d7098]
  - @cloudhal/core-contracts@0.10.0
  - @cloudhal/core-ts@0.10.0
  - @cloudhal/storage@0.10.0
  - @cloudhal/analytics@0.10.0
  - @cloudhal/comments@0.10.0

## 0.9.0

### Minor Changes

- 41d783a: RFC-0045 rollout step 3a: the renderer resolves reference and repeater fields. Both types stay refused on every write path until rollout step 7, so nothing changes for existing sites.
  
  - **`@cloudhal/astro-renderer`.**
    - `entryFields` resolves a reference to cards (`RenderedField.references`: `ReferencedEntry` with group id, id, collection, locale, slug, title, summary, the graph `path` to link with (the locale middleware localizes it), the canonical `url`, cover image and `fromFallbackLocale`), in stored order, by `pickMember`'s locale rule among the members the source's view shows, gates included. `depth: 2` adds each card's own fields, with their references as cards without fields. Resolution is breadth-first over a visited set of groups, one `groupMembers` call per level, and spends the request's 200 targets (`PlaceholderBudget.references`; `placeholderBudget()` includes it); past the budget the rest resolve to nothing, with one `console.warn` per request.
    - A repeater renders its items' sub-fields (`RenderedField.items`), like fields; empty items are left out.
    - An unresolved target leaves nothing behind: no id, no title, no empty item. `value` keeps only the resolved group ids.
    - `GraphSource.groupMembers?` and `GraphSource.referencedBy?` on `SnapshotSource` (in memory: gate-independent indexes built once per snapshot, filtered per view) and `LiveSource` (one `entry_refs` read expanded by the `shared` rule, each candidate resolved like the snapshot's index). `referencedBy` lists entries whose resolved values name the group, exactly as each page resolves them (a translation reads its original only while the view shows it), newest first with ties by id, at most 100.
    - `GraphSource.conversionEntries?` builds the entry maps of a text ↔ reference conversion while one runs (rollout step 4 adds the conversions).
    - `EntryFields.astro` draws references as links (`lang` on a fallback-locale card, a `ul.ch-references` for several) and repeaters as an `ol.ch-items` of nested `dl`s. Old theme copies get both with no change of their own.
    - The site Worker's `GET /__cloudhal/features` answers `{ "gates": 2, "fields": 2 }`.
  - **`@cloudhal/core-ts`.** `getGroupMembers` and `referrerCandidates` (the live renderer's reads, by `site_id`); `conversionEntries`, `conversionTargets`, `conversionCollections` and `foldText` in `./fields`; `resolveFields` takes an optional fourth argument with the conversion maps (`ConvertContext.entries`).

### Patch Changes

- Updated dependencies [3b8e846]
- Updated dependencies [41d783a]
- Updated dependencies [9aa67d3]
- Updated dependencies [bb43a16]
- Updated dependencies [dda55ee]
- Updated dependencies [3678855]
- Updated dependencies [4a5633d]
  - @cloudhal/core-contracts@0.9.0
  - @cloudhal/core-ts@0.9.0
  - @cloudhal/analytics@0.9.0
  - @cloudhal/comments@0.9.0
  - @cloudhal/storage@0.9.0

## 0.8.0

### Patch Changes

- Updated dependencies [dc519c0]
- Updated dependencies [b6cf70f]
- Updated dependencies [d107895]
  - @cloudhal/core-ts@0.8.0
  - @cloudhal/core-contracts@0.8.0
  - @cloudhal/storage@0.8.0
  - @cloudhal/comments@0.8.0
  - @cloudhal/analytics@0.8.0

## 0.7.3

### Patch Changes

- 403043b: Turkish: the strings added since the last review (the OAuth consent screen, Connected agents, the setup-link sign-up text, the Ended badge, the Build chat playground hint and the site status pages, #112) are reviewed and approved by the owner. 22 of 93 change: Connected agents says an agent "never" goes beyond your role again ("senin rolünü asla aşmaz"), "revoke" is "iptal et" as everywhere else, "operator" is "işletmeci" so it is not read as the Yönetici role, the setup-link text names the Sahip role, the consent title needs no suffix on the app's name, the invite page says "Çıkış yap" like its button, and the maintenance page says "Tahmini dönüş: {time}" and "Sabrınız için teşekkür ederiz".
- Updated dependencies [5cb0a5d]
  - @cloudhal/core-ts@0.7.3
  - @cloudhal/comments@0.7.3
  - @cloudhal/analytics@0.7.3
  - @cloudhal/core-contracts@0.7.3
  - @cloudhal/storage@0.7.3

## 0.7.2

### Patch Changes

- 6de8d67: Corrections to the machine-drafted translations of collections, typed fields, listings, the OAuth consent screen, Connected agents, the setup-link sign-up text and the site status pages (#112), in all 18 non-English languages. The fixes cover changed meaning, security wording that had softened, mixed terms and mixed register. Examples: Indonesian said "not yet verified" for a self-registered agent, Polish dropped "you" from the loopback warning, and Japanese and Korean lost "never" in "never beyond your role". Korean used a formal register in the new screens while the rest of Studio uses its polite-informal one. Nothing else changes, and the languages remain AI drafts awaiting review by people who speak them.
- Updated dependencies [060a9c8]
  - @cloudhal/core-ts@0.7.2
  - @cloudhal/comments@0.7.2
  - @cloudhal/analytics@0.7.2
  - @cloudhal/core-contracts@0.7.2
  - @cloudhal/storage@0.7.2

## 0.7.1

### Patch Changes

- 24fe76b: Security fixes from the CodeQL backlog on `main`.
  
  - **Prototype pollution.** A2UI `updateDataModel` paths (`@cloudhal/core-ts/interop`) that name `__proto__`, `constructor` or `prototype` at any depth are now refused with an `InteropError` instead of being skipped, step into arrays by index only, and write own properties only; an input whose component id is one of those keys gets the data key `<id>-value`. Surface pointers the page writes through (an input's `value`/`checked`, a Scrolly's `step`, a Button action's `path`) may not name those keys (a `checkSurface` issue); read bindings still may. The Build eval's sample inputs never write through them, and `set_chrome` and `update_entry`'s `fields` merge patch refuse them as keys. `RESERVED_KEYS` and `isReservedKey` are new in `@cloudhal/core-ts/names`.
  - **Plain text from HTML.** `htmlText` (meta and feed descriptions, JSON-LD, table-of-contents labels) is plain text: `&lt;script&gt;` in markdown is the text `<script>`, as before, and every place it goes escapes it (now tested sink by sink). Tags are dropped with a linear scan, and entities are decoded once (`&amp;#60;` is the text `&#60;`, no longer `<`).
  - **Linear scans (AGENTS.md rule 13).** The svg sniff of uploads (exponential on `<!--` followed by many `--><!--`), the code-fence opener of surface bodies, the rich-text-to-text and text-to-rich-text field conversions, hostname normalization, the leading-H1 check of articles, the table of contents, the `::embed` check, the sender-address check (`isMailAddress`, new in `@cloudhal/api`; `MAIL_ADDRESS` in `@cloudhal/cloudflare/mail` is deprecated) and Studio's origin trim no longer backtrack. Each gives the old regex's answers; one intended difference: an svg comment ends at its first `-->`.
- Updated dependencies [24fe76b]
  - @cloudhal/core-ts@0.7.1
  - @cloudhal/comments@0.7.1
  - @cloudhal/analytics@0.7.1
  - @cloudhal/core-contracts@0.7.1
  - @cloudhal/storage@0.7.1

## 0.7.0

### Patch Changes

- Updated dependencies [6057871]
- Updated dependencies [d363160]
  - @cloudhal/storage@0.7.0
  - @cloudhal/core-ts@0.7.0
  - @cloudhal/analytics@0.7.0
  - @cloudhal/comments@0.7.0
  - @cloudhal/core-contracts@0.7.0

## 0.6.5

### Patch Changes

- b0ebd95: Slug and name trims run in one linear pass instead of `/^-+|-+$/g` (CodeQL js/polynomial-redos, #168). This covers `slugify`, `foldName` and `slugifyFilename` in core-ts (the new `trimChar` is exported from `@cloudhal/core-ts/names`), heading ids in astro-renderer, and Studio's option, media and entry slugs. Results are unchanged. These trims were already linear in practice, because a run of other characters was collapsed to one `-` first. These inputs were quadratic and are linear now: analytics' `datasetName` on a long run of `_` inside a deployment name; json-render component keys in `fromJsonRender` (`./interop`); trailing whitespace in directive blocks and on comment lines; trailing `/` in request paths (the playground guard and route matching in api, analytics paths, the renderer's link localizing and redirect splats, the docs Worker). The new `trimEndChar` is exported from `@cloudhal/core-ts/names` too.
  
  Also in 0.6.3, with no changeset at the time (#161): Studio's "Not published" badges and its "unknown" scheduler state show their status dot again. They used a Badge variant without a dot colour and rendered no dot.
- f4a1ee3: Status page fixes after RFC-0043 PR 1 (#167). The Site Worker no longer turns a 5xx the renderer or the theme answers on purpose into the `error` page: the starter's own `not-published` 503 for a request that reaches Astro (a `POST`, say) passes unchanged and logs nothing; only Astro's own 500 page (HTML, or its empty fallback when no 500 page renders) and thrown errors become the `error` page. A theme page that throws now gets that page with a reference and a `cloudhal: request failed` log line: the blog starter's catch-all route rethrows when Astro renders it as the error route, instead of answering its own 404 for the page's path (theme copies made from an earlier starter can add the same two lines at the top of `[...path].astro`). A store that cannot be read before rendering answers 503 `unavailable` with `Retry-After: 300`, as `/__cloudhal/health` reports it, instead of a 500; so does a multi-site Worker whose hostname map cannot be read (health `503 { ok: false }`, pages the English `unavailable` page). The `error` page uses the site's language and name when the request has already read the site, taken from the published snapshot (an unpublished rename never shows). An invalid preview token on a feed, sitemap, `llms.txt` or JSON path answers 410 instead of the published content, and no response says why a token failed any more (`x-cloudhal-preview-error` is now always `invalid`).
- Updated dependencies [b0ebd95]
- Updated dependencies [b0ebd95]
- Updated dependencies [c15218e]
  - @cloudhal/core-ts@0.6.5
  - @cloudhal/analytics@0.6.5
  - @cloudhal/comments@0.6.5
  - @cloudhal/storage@0.6.5
  - @cloudhal/core-contracts@0.6.5

## 0.6.4

### Patch Changes

- b073595: Status pages (RFC-0043 §1, #117). A site that cannot show its pages answers with one small, translated, self-contained page instead of plain text: `not-published` (503, `Retry-After: 3600`, `noindex`) before the first publish, `preview-expired` (410) for a preview link that does not verify, `unavailable` (503) for a Worker that serves no site, and `error` (500, with the `cf-ray` as a reference) when a render fails. The Site Worker answers them before Astro runs, every one `no-store` with its own CSP; `GET /__cloudhal/health` answers `{ "ok": true, "state": "published" | "not-published" }` in the admin's `/api/health` shape. The page is in the request's locale (host or path prefix, then the site default, then English) for every language Studio speaks, right to left where needed, through the same `pnpm i18n:export/import` flow as Studio's catalogs. A theme may restyle it with an optional `statusPage` export in `src/theme.ts` (`@cloudhal/astro-renderer/status-page`), which falls back to the built-in page on a throw, a slow answer or an oversized document and never runs for `error`; `cloudhal dev` draws each state at `/__cloudhal/status/<state>`. The blog starter's routes use `statusPage`/`statusPlain` as their own fallback. **Behaviour change:** an invalid or expired preview link now answers 410 instead of silently showing the published page.
- @cloudhal/analytics@0.6.4
  - @cloudhal/comments@0.6.4
  - @cloudhal/core-contracts@0.6.4
  - @cloudhal/core-ts@0.6.4
  - @cloudhal/storage@0.6.4

## 0.6.3

### Patch Changes

- 1dd79c2: Dependency updates from the November 2026 Dependabot sweep. `@cloudhal/astro-renderer`, `@cloudhal/cli` and `@cloudhal/cloudflare` use wrangler 4.152.0 (its `createTestHarness` runs Miniflare 5.20261019.2-beta, and `wrangler deploy` uploads source maps by default since 4.150). The Studio shipped in `@cloudhal/cli` is built with Tiptap 3.32.0 and `@codemirror/language` 6.13.1. The Rust crate validates with jsonschema 0.60.2, and the monorepo lints and formats with Biome 2.6.2 (Markdown and YAML formatting stay off).
- 7dddd88: `@cloudhal/astro-renderer`, `@cloudhal/cli` and `@cloudhal/cloudflare` use wrangler 4.158.0, and `@cloudhal/astro-renderer` uses `@astrojs/cloudflare` 14.4.4, which brings `@cloudflare/vite-plugin` 1.67 (its peer range is wrangler ^4.156.1, so the two move together). `@astrojs/cloudflare` 14.4 needs Astro 7.4, so projects move to Astro 7.4.7: the blog starter asks for it, and the `astro` peer range of `@cloudhal/astro-renderer` and `@cloudhal/cli` is now ^7.4.0 (was ^7.3.0). The blog starter asks for wrangler ^4.158.0.
- @cloudhal/analytics@0.6.3
  - @cloudhal/comments@0.6.3
  - @cloudhal/core-contracts@0.6.3
  - @cloudhal/core-ts@0.6.3
  - @cloudhal/storage@0.6.3

## 0.6.2

### Patch Changes

- d91ef8f: Dependency patch updates (#115). `@cloudhal/api` depends on Better Auth 1.7.12 and on exactly the versions it uses itself: `@better-auth/core` and `@better-auth/api-key` 1.7.12, `@better-auth/utils` 0.5.0 and `better-call` 1.4.4. `@cloudhal/cloudflare` asks for zod ^4.6.7 (GHSA-mrhx-c7xc-m3w5 is fixed in 4.6.6). `@cloudhal/core-ts` and `@cloudhal/astro-renderer` use marked ^18.1.1. `@cloudhal/core-ts` and `@cloudhal/schedules` use temporal-polyfill 1.0.6. `@cloudhal/astro-renderer` uses vite ^8.3.5. The Studio shipped in `@cloudhal/cli` is built with React 19.3.1, TanStack Router 1.170.46 and TanStack Query 5.104.5. marked 18.1.1 splits a few unusual markdown inputs differently: a blockquote ends before an unquoted line that follows a heading, rule or HTML block, and indented HTML blocks interrupt a paragraph. A stored body like that keeps rendering and shows virtual block ids until its next write.
- Updated dependencies [7223152]
- Updated dependencies [d91ef8f]
- Updated dependencies [970c8a1]
- Updated dependencies [f73d05a]
- Updated dependencies [6cb7945]
- Updated dependencies [f669266]
- Updated dependencies [786a455]
- Updated dependencies [8a30e30]
  - @cloudhal/core-ts@0.6.2
  - @cloudhal/storage@0.6.2
  - @cloudhal/analytics@0.6.2
  - @cloudhal/comments@0.6.2
  - @cloudhal/core-contracts@0.6.2

## 0.6.1

### Patch Changes

- 92c3867: Theme scripts work on deployed sites, and `render_page` says when they would not.
  
  - The `cloudhal()` integration no longer lets Astro inline a component's `<script>` (under 4 KB) into the page, where the Site Worker's `script-src 'self'` blocked it: script chunks always ship as files (`build.assetsInlineLimit`), other assets keep the project's own limit. A theme that set `vite.build.assetsInlineLimit` itself for this can drop it.
  - `cloudhal dev` sends the Site Worker's policy as `Content-Security-Policy-Report-Only` on pages without their own, so the browser console shows what a deploy would block without breaking Vite's dev client.
  - `render_page` and `cloudhal render` gain two checks: `surface-broken` (a body ```` ```surface ```` fence the preview cannot draw, or a component with an unknown block type or props that do not fit, named with the problem) and `script-blocked` (a script the page's CSP refused, inline or by URL; under `cloudhal dev`'s report-only policy, what a deploy would block).
- Updated dependencies [40dbfcb]
- Updated dependencies [028f396]
  - @cloudhal/core-ts@0.6.1
  - @cloudhal/comments@0.6.1
  - @cloudhal/analytics@0.6.1
  - @cloudhal/core-contracts@0.6.1
  - @cloudhal/storage@0.6.1

## 0.6.0

### Minor Changes

- 5aced9a: Per-collection feeds (RFC-0042 step 6, ADR-0044). Each collection with a permalink prefix has an RSS feed at `<prefix>/rss.xml` (and `/<locale><prefix>/rss.xml` or the locale's domain): its newest listed entries, so expiry and time gates apply as in the site feed, with the same cache tag and edge-cache cap; `feed: false` answers 404. The `cloudhal()` integration serves it from a middleware on every target, only where the theme's own routes answered 404, so a theme's own route wins and old theme copies gain the feeds; static builds write them because `staticPaths().feeds` now lists every collection feed path for the starter's `[...path]/rss.xml` route. New theme API `collectionFeedLink(site, collection, origin, locale?)` (`./seo`, `./collection-feeds`) gives the `<link rel="alternate">`; the blog starter adds it on entry pages and on pages that list a collection. Previews now list `contentList` sections with `where`/`orderBy` through the same evaluator as the site (`renderSectionHtml`'s new optional `listing` argument, passed by `renderPagePreview`), so an entry without the field's value no longer shows under "upcoming". New guide: `docs/guides/structured-data.md`.
- 3e93878: Collections stage 3 in the renderer (RFC-0042 step 3, ADR-0044). A collection's `expiry` gives every entry a derived gate (`min(availability.until, field date + grace)`; a date ends at the next day's start in the site's zone), applied by both published sources at render time: `unlist` keeps the entry's page but leaves `entries()`, `allEntries()`, term filters and archives, related posts, feeds, the sitemap, `llms.txt` and search (search rows' `gateUntil`); `hide` answers 404 like an expired `availability`. The gate index adds every derived instant and every value instant of date/datetime list fields, so the edge cache expires there without a purge; previews ignore derived gates and say "Ended on …". New theme APIs: `GraphSource.queryEntries` and `queryEntries(source, q)` (`./queries`) list a collection by its list fields (`where`, `orderBy`, `sort`, `filter`, `limit`, `offset`, `includeExpired`) with one evaluator on live and snapshot sources; `contentListEntries`; `GraphSource.routableEntries` (entries with a public URL, unlisted included); `withStructuredData` and `entryStructuredData` (`./seo`) replace the generic `BlogPosting` with the collection's JSON-LD preset when the entry has every required value. `ContentList.astro` honours `where`/`orderBy`, also for theme copies that pass a source's list. `entryHead` is unchanged, so old themes keep today's output; the blog starter calls `withStructuredData` and `contentListEntries`. The site Worker's `GET /__cloudhal/features` answers `{ "gates": 2 }`, and writers (store, API, MCP, bundle import) refuse a new or changed `expiry` with `409 gates_unsupported` until it does (`GateSupport.enforced(siteId, version)`, `EXPIRY_GATES_VERSION`). A live entry whose published change adds a derived gate or moves it earlier is never low risk in `auto` mode (`expiringEntries`, auto-check code `expires`, for publishes and releases). Sites without the new settings render as before.

### Patch Changes

- 4f3f520: Collections stage 3, step 4 (RFC-0042 §7 / ADR-0044): MCP.
  
  - **`list_collections`** returns, per collection, its `listFields` with each field's type, operators (`ops`) and whether it sorts, and, for a collection with a JSON-LD preset, `structuredData`: the type, every path it offers (required ones, "at least one of" groups, defaults, the field types, entry and site properties, constants and vocabulary each takes) and the preset's warnings.
  - **`update_collection`** takes `listFields`, `expiry` and `structuredData` (`null` removes one). The store's dry run checks them in `precheck`, so `unknown_field`, `invalid_expiry`, `structured_data_invalid`, `list_field_in_use` and `gates_unsupported` refuse the call, with paths, before a person is asked. The approval says what changes in words ("Events leave listings, feeds, the sitemap and search (their pages stay) 1 hour after "Ends at" (endsAt); 2 published entries are already past it", "structured data: Event, maps startDate ← field startsAt, …", vocabulary warnings), and the answer lists the preset's warnings. Policy is unchanged (`site:write`, a person holding `site:settings` approves in every mode).
  - **`list_entries`** takes `where`, `orderBy`, `limit` and `cursor`, run by core-ts's shared evaluator (`queryContentEntries`); with `limit` it answers `total` and `nextCursor`. Invalid queries are refused as `invalid_query` with their paths.
  - **`create_page` / `update_page`** check a changed `contentList` section's `where`/`orderBy` in `precheck` (`invalid_query`, `sections/0/where/1/value`).
  - **New read-only tool `preview_structured_data`** (`content:read`): the JSON-LD an entry's page emits under its collection's preset, built by the renderer's `entryStructuredData`, with the issues (no preset, a required value missing, over 32 KB) and the preset's warnings. 109 → 110 tools.
  - Hints for `invalid_query`, `structured_data_invalid`, `invalid_expiry`, `list_field_in_use` and `gates_unsupported` (expiry and `availability` alike), and a "Listings, expiry and structured data" paragraph in the server instructions.
  - `@cloudhal/astro-renderer`: new subpath `./structured-data` (`entryStructuredData`, `withStructuredData`), so tools use it without the package root.
- Updated dependencies [321e8be]
- Updated dependencies [3e93878]
- Updated dependencies [90d0828]
- Updated dependencies [84c6d94]
  - @cloudhal/core-contracts@0.6.0
  - @cloudhal/core-ts@0.6.0
  - @cloudhal/analytics@0.6.0
  - @cloudhal/comments@0.6.0
  - @cloudhal/storage@0.6.0

## 0.5.0

### Minor Changes

- 92d3362: Typed custom fields, step 6 (RFC-0041 §9 / ADR-0043): renderer and themes. Additive only: `entry.fields` still means exactly what is stored, and themes copied before this release build and render as before (a frozen 0.4.0 theme joins the compat test).
  
  - **`GraphSource.entryFields(entry, options?)`** on live and snapshot sources (and `entryFields(source, entry, options?)` from `@cloudhal/astro-renderer/fields` for any source): an entry's typed fields as a theme draws them, by key in definition order. Values are resolved by the language rules (a translation's empty localized field reads the original's, `fromOriginal`; non-localized fields come from the translation group's original; language editions own their values), labelled in the page's language and made safe: rich text as HTML from the article body's markdown pipeline (raw HTML escaped, `safeHref` on links), URLs through `safeHref` (dropped when unsafe), images as `<img>` attributes with the asset's alt in the page's language, everything else as formatted text. Also `renderFields`, `hasShownFields`, and `resolveFields`, `formatFieldValue`, `fieldLabel`, `fieldHelp`, `optionLabel` re-exported.
  - **`formatFieldValue(value, def, { locale, defaultLocale?, timeZone?, words? })`** in `@cloudhal/core-ts/fields`: a value as plain text with `Intl` (numbers, dates that never shift a day, instants in their own zone, option labels as a list, yes/no words).
  - **`EntryFields.astro`** in `@cloudhal/astro-renderer/components`: a plain, unstyled `<dl class="ch-fields">` of the fields that have a value, with `data-field` / `data-type` hooks for themes; nothing at all when none has one.
  - **Blog starter:** articles of collections with fields show a "Details" list under the cover (English, Turkish and Japanese words). Entries of collections without definitions render byte for byte as before.
  - New guide: `docs/guides/fields.md` (defining fields in Studio, MCP, the API and the CLI; operations; languages; theme API; security).

### Patch Changes

- Updated dependencies [672b993]
- Updated dependencies [cc263c3]
- Updated dependencies [92d3362]
- Updated dependencies [bd5af88]
  - @cloudhal/core-contracts@0.5.0
  - @cloudhal/core-ts@0.5.0
  - @cloudhal/analytics@0.5.0
  - @cloudhal/comments@0.5.0
  - @cloudhal/storage@0.5.0

## 0.4.0

### Minor Changes

- 3c4453e: First-class collections, step 2 (RFC-0040 / ADR-0042).
  - **Store:** the first entry of a new collection is refused (`path_conflict`, `reserved_path`) when its default prefix `/<collection>` overlaps another collection's permalink, a taxonomy archive, `/search` or a locale prefix. This closes the gap RFC-0038 left. A site update that declares a new collection runs the same check, and a declared collection that still has entries, or that a taxonomy names, cannot be undeclared (`collection_in_use`).
  - **API:** new routes under `/api/sites/:id/collections`:
    - `GET` (`content:read`) lists the registry;
    - `PUT /:key { settings, rev }` declares or changes a collection (`site:settings`), with `?dryRun=1`;
    - `DELETE /:key?rev=` undeclares an empty one.
  
    Creating an entry in a collection outside the registry is refused with `collection_undeclared` (422).
  - **Renderer:** RSS feeds leave out collections with `feed: false`, and `sitemap.xml` leaves out those with `sitemap: false`. The defaults are unchanged. `collectionLabel` and `collectionSettings` are re-exported from `./routing` for themes.
  - **MCP:** resetting a permalink with `set_collection_permalink` keeps the collection declared. Agents get hints for the new error codes.

### Patch Changes

- Updated dependencies [c287a09]
- Updated dependencies [3c4453e]
  - @cloudhal/core-contracts@0.4.0
  - @cloudhal/core-ts@0.4.0
  - @cloudhal/analytics@0.4.0
  - @cloudhal/comments@0.4.0
  - @cloudhal/storage@0.4.0

## 0.3.13

### Patch Changes

- 6a39c6d: Fix: sites whose theme was copied from the starter before 0.3.11 rendered empty pages (200 with no body). Their `EntryList` calls the renderer's old one-argument `entryPath(entry)` (and `.map(entryPath)`), which became `entryPath(site, entry)` in 0.3.11. `entryPath` accepts the old call again (deprecated; it ignores collection permalinks — pass the site to get them).
- Updated dependencies [6a39c6d]
  - @cloudhal/core-ts@0.3.13
  - @cloudhal/comments@0.3.13
  - @cloudhal/analytics@0.3.13
  - @cloudhal/core-contracts@0.3.13
  - @cloudhal/storage@0.3.13

## 0.3.12

### Patch Changes

- 84d1fc3: `@cloudhal/core-ts/locale-paths`: the locale URL helpers (`localeRouting`, `localizedPath`, `localeUrl`) move from the renderer into core-ts, browser-safe, with `itemUrl(site, origin, item)` for a page's or entry's public URL. `@cloudhal/astro-renderer/locales` re-exports them unchanged.
- Updated dependencies [84d1fc3]
  - @cloudhal/core-ts@0.3.12
  - @cloudhal/comments@0.3.12
  - @cloudhal/analytics@0.3.12
  - @cloudhal/core-contracts@0.3.12
  - @cloudhal/storage@0.3.12

## 0.3.11

### Patch Changes

- 55deb41: RFC-0038 step 1: `Site.collections.<key>.permalink` in the contracts (a template, `/blog/{slug}`; v1 is fixed segments plus `{slug}`), and `entryPath(site, entry)` / `entryAt(site, path)` in `@cloudhal/core-ts` (also `@cloudhal/core-ts/permalinks`). Every entry URL in the renderer, starter, API, MCP server, CLI and Studio now comes from them; with no `collections` set, every URL is the same as before. The renderer's one-argument `entryPath(entry)` is replaced by core's `entryPath(site, entry)` (re-exported from `@cloudhal/astro-renderer/routing`); themes pass the site, or `MediaContext.permalinks`.
- 4cd475d: Collection permalinks, step 3 (RFC-0038 §5): Studio's Site settings has a Collections section, one row per collection with the URL prefix before `/{slug}` and a real entry's address; saving goes through the site update, which writes the permanent redirect, and a path conflict shows on the row. The new MCP tool `set_collection_permalink` (`site:write`) moves a collection's URLs and always waits for a person, in every mode, with a prompt listing the old and new template, example entries' old and new URLs and the redirect; `dryRun: true` returns that plan without changing anything, and overlaps are refused before anyone is asked. `get_site` documents `collections`. `SiteGraphStore.updateSite(site, { dryRun: true })` runs every check without writing. A menu item for a collection links to a published page at the collection's permalink prefix when there is one, before the page that lists the collection. The blog starter's README describes collection permalinks. Only someone who may change site settings (`site:settings`) approves it: tool policies take a new `approverScopes`.
- Updated dependencies [55deb41]
- Updated dependencies [2d0a257]
- Updated dependencies [4cd475d]
  - @cloudhal/core-contracts@0.3.11
  - @cloudhal/core-ts@0.3.11
  - @cloudhal/analytics@0.3.11
  - @cloudhal/comments@0.3.11
  - @cloudhal/storage@0.3.11

## 0.3.10

### Patch Changes

- 46f59d5: The site Worker's responses carry `Vary: Host`, and redirect-host 301s never enter the edge cache (#62). Workers Cache keys by path, not hostname, so before this every host routed to one site Worker shared a cache entry per path: a `--redirect` host's 301 could be served on the site's own domain (a redirect loop), and the sites of a multi-site Worker could serve each other's cached pages.
- @cloudhal/analytics@0.3.10
  - @cloudhal/comments@0.3.10
  - @cloudhal/core-contracts@0.3.10
  - @cloudhal/core-ts@0.3.10
  - @cloudhal/storage@0.3.10

## 0.3.9

### Patch Changes

- 348a00a: `cloudhal domain set <host> --redirect www.<host>`: hosts that answer with a 301 to the site's domain (path and query kept), routed to the site Worker as Custom Domains on the next deploy (#49). `cloudhal domain remove redirects` drops them.
- @cloudhal/analytics@0.3.9
  - @cloudhal/comments@0.3.9
  - @cloudhal/core-contracts@0.3.9
  - @cloudhal/core-ts@0.3.9
  - @cloudhal/storage@0.3.9

## 0.3.8

### Patch Changes

- @cloudhal/analytics@0.3.8
  - @cloudhal/comments@0.3.8
  - @cloudhal/core-contracts@0.3.8
  - @cloudhal/core-ts@0.3.8
  - @cloudhal/storage@0.3.8

## 0.3.7

### Patch Changes

- @cloudhal/analytics@0.3.7
  - @cloudhal/comments@0.3.7
  - @cloudhal/core-contracts@0.3.7
  - @cloudhal/core-ts@0.3.7
  - @cloudhal/storage@0.3.7

## 0.3.6

### Patch Changes

- @cloudhal/analytics@0.3.6
  - @cloudhal/comments@0.3.6
  - @cloudhal/core-contracts@0.3.6
  - @cloudhal/core-ts@0.3.6
  - @cloudhal/storage@0.3.6

## 0.3.5

### Patch Changes

- @cloudhal/analytics@0.3.5
  - @cloudhal/comments@0.3.5
  - @cloudhal/core-contracts@0.3.5
  - @cloudhal/core-ts@0.3.5
  - @cloudhal/storage@0.3.5

## 0.3.4

### Patch Changes

- @cloudhal/analytics@0.3.4
  - @cloudhal/comments@0.3.4
  - @cloudhal/core-contracts@0.3.4
  - @cloudhal/core-ts@0.3.4
  - @cloudhal/storage@0.3.4

## 0.3.3

### Patch Changes

- @cloudhal/analytics@0.3.3
  - @cloudhal/comments@0.3.3
  - @cloudhal/core-contracts@0.3.3
  - @cloudhal/core-ts@0.3.3
  - @cloudhal/storage@0.3.3

## 0.3.2

### Patch Changes

- @cloudhal/analytics@0.3.2
  - @cloudhal/comments@0.3.2
  - @cloudhal/core-contracts@0.3.2
  - @cloudhal/core-ts@0.3.2
  - @cloudhal/storage@0.3.2

## 0.3.1

### Patch Changes

- Updated dependencies [4a46df0]
  - @cloudhal/storage@0.3.1
  - @cloudhal/analytics@0.3.1
  - @cloudhal/comments@0.3.1
  - @cloudhal/core-ts@0.3.1
  - @cloudhal/core-contracts@0.3.1

## 0.3.0

### Minor Changes

- a28c22e: New `@cloudhal/cloudflare/playground` (RFC-0036): `createPlaygroundWorker({ seed, render, deployUrl })` returns the playground Worker and its `PlaygroundSite` Durable Object — one SQLite database per visitor holding the store, the API in playground mode and the rendered site, a signed host-only session cookie, a 60-minute TTL with a 2-hour cap, Reset, size and node caps, per-IP and per-session rate limits, Turnstile after a limit hit, a daily session cap and a kill switch. `@cloudhal/astro-renderer/runtime` gains `withRequestStore(store, siteId, fn)`, which renders a request from a store the entry chooses; such pages are private and never edge-cached.

### Patch Changes

- Updated dependencies [c70d3fa]
  - @cloudhal/storage@0.3.0
  - @cloudhal/analytics@0.3.0
  - @cloudhal/comments@0.3.0
  - @cloudhal/core-ts@0.3.0
  - @cloudhal/core-contracts@0.3.0

## 0.2.0

### Minor Changes

- 82fa917: Four surface gaps found while building interactive articles (RFC-0022, after 22e).
  - **Computed comparisons:** a `visible` condition or `if`'s `cond` takes a call as an operand, e.g. `{"lt": [{"call": "calculate", …}, {"call": "calculate", …}]}`, within the same nesting and call limits. `evaluateCondition` takes an optional `ResolveContext`.
  - **`Toggle` label:** a labelled Toggle shows its label as a `<legend>`, as RadioGroup does.
  - **`Table` columns:** `hideOnPhone: true` keeps a column (never the first) out of the phone card.
  - **`formatNumber`:** `minDigits` keeps trailing zeros (9.60).
  - **Runtime:** it is now `surface.11.js`; the earlier names keep working.

### Patch Changes

- Updated dependencies [6612f2c]
- Updated dependencies [82fa917]
  - @cloudhal/core-ts@0.2.0
  - @cloudhal/comments@0.2.0
  - @cloudhal/analytics@0.2.0
  - @cloudhal/core-contracts@0.2.0
  - @cloudhal/storage@0.2.0

## 0.1.1

### Patch Changes

- @cloudhal/analytics@0.1.1
  - @cloudhal/comments@0.1.1
  - @cloudhal/core-contracts@0.1.1
  - @cloudhal/core-ts@0.1.1
  - @cloudhal/storage@0.1.1

## 0.1.0

Initial public release. See the [README](https://github.com/cloudhal-dev/cloudhal#readme) and the [docs](https://github.com/cloudhal-dev/cloudhal/tree/main/docs).
