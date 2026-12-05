# RFC-0055: Catalog 1.x display and navigation primitives

- Status: Accepted (2026-12-05, by Halil), with every open question's recommended answer; #424 lists them. Each phase's first implementation PR adds its ADR.
- Author: Halil (Madraka), drafted with Claude · Date: 2026-12-05
- Related: #413 (§2 "Adopt" rows, "What we need that UI SDK doesn't ship", §7.2 P5, §8, §9), ADR-0053, RFC-0052 (specs, `data-slot`, runtime-module pipeline, test matrix), RFC-0053 (reader forms), RFC-0054 (intents, docs, prompt tiers), RFC-0051 (versions, compat gate, handshake), RFC-0020 §2–§4, RFC-0022 §2–§4, RFC-0025 §2 and 25d, RFC-0029 §6, RFC-0004 §7.6, RFC-0015 (`embed`), RFC-0002 §7 (archives), RFC-0003 §7 (navigation).
- Code read (`origin/main` at `f970adc9`: 0.13.0, with #413 P0 (`kitWord`) and RFC-0051 phases C, D1, D2 and E merged):
  - `packages/core-ts/src/surfaces/`: `catalog/{index,props,version,primitives-*}.ts`, `checks/{props,rules}.ts`, `shared.ts` (`SURFACE_LIMITS`), `prompt.ts`, `bindings/functions.ts`; `media/{types,refs}.ts`; `blocks.ts` (`isBlockUrl`).
  - `packages/astro-renderer/src/`: `surfaces/{markup,tree}.ts`, `surfaces/primitives/{index,content,data}.ts`, `chart.ts`, `surface-client.ts`, `chrome-client.ts`, `search-client.ts`, `search.ts`, `kit-layout.ts`, `kit-words.ts`, `kit-strings/en.ts`, `seo.ts`, `archive.ts`, `taxonomy.ts`, `routing.ts`, `navigation.ts`, `markdown.ts`, `csp.ts`, `cache-vary.ts`, `view/{cache,head,templates,theme}.ts`, `components/{KitLayout,NavMenu,NavLink,SearchDialog}.astro`, `styles/platform/overlays.css`.
  - `starters/blog/src/components/{Breadcrumbs,Archive}.astro`.
  - UI SDK at `2fe525fb`: `packages/core/src/components/pagination/{pagination-range,pagination}.ts`, `LICENSE`, `packages/core/package.json`.

## Summary

This RFC specifies the nine display and navigation primitives that #413 adopts (Pagination, Breadcrumb, Timeline, Progress, Meter, Rating, Avatar, Switch, Video), the live and sortable Table, and three kit upgrades (NavMenu, SearchDialog, the toast region). Each one is written as an RFC-0052 spec: closed props, server HTML with correct ARIA and `data-slot` parts before any script, a no-JS behavior, its kit-strings keys, its runtime module and gzip budget, and its catalog `since`. Every change is additive, so it ships as catalog minors under RFC-0051; form-mode inputs (Switch in a form, Rating input) wait for RFC-0053.

## Motivation

- **Sites fake these today.** A changelog becomes a Markdown list, a review score becomes "★★★★☆" text that screen readers read as five "black star"s, a progress goal becomes a Stat. RFC-0054's intent table can only point agents at components that exist.
- **Paging exists only outside surfaces.** Term archives page by path (`archive.ts:62-71`, `taxonomy.ts:86-88`) and `/search` by `?page=` (`search.ts:24-30`, `routing.ts:172-176`), each drawn by the theme (`starters/blog/src/components/Archive.astro:97-105`, prev/next only). A surface's `$source` list has `limit ≤ 50` and no offset (`tree.ts:102-140`), so "all our posts" pages stop at 50.
- **Breadcrumbs half exist.** `pageHead` emits a two-item `BreadcrumbList` (site → page) for every page, whatever its depth (`seo.ts:157-180`). Entries get a visible trail only from the theme template (`view/templates.ts:83-92`), and pages get none. The visible and structured trails come from different code.
- **RFC-0020 §2 promised `Video`** and §20e deferred it (RFC-0020 line 210). Media-library video already renders in markdown bodies (`markdown.ts:137-142`) without captions or a poster.
- **Table is server-only.** A live surface redraws a Chart from changed data (`surface-client.ts:89-92`, `chart.ts:174-183`) but not a Table, so a monthly/yearly toggle over a pricing table shows stale rows. Readers can't sort.
- **Kit gaps found by the #413 reviews.** NavMenu's split button repeats its link's name (`NavMenu.astro:41-47`), submenus don't close on focus-out, and nested phone-menu disclosures ignore Escape (`chrome-client.ts:54-55` handles only `details.ch-menu`). Toasts vanish after 4 s with no pause and no close (`surface-client.ts:27-28`). The search combobox mostly ships already (see §11).
- **Why now.** P2 (RFC-0052) gives each primitive a spec and a test matrix, and RFC-0051 D2 (shipped in 0.13.0) refuses writes an old site Worker can't draw with a 409 instead of a silent drop. P5 is the first phase that can add components safely.

## Proposal

### 1. Common rules for every primitive here

1. **Spec first.** Each primitive is one RFC-0052 `PrimitiveSpec` with `intent`, `docs`, `parts`, `strings` and `runtime`. New catalog files follow the families: `specs/navigation.ts` (Pagination, Breadcrumb), `specs/display.ts` (Timeline, Progress, Meter, Rating, Avatar), Switch in `specs/inputs.ts`, Video in `specs/media.ts`. Renderers go in `surfaces/primitives/{navigation,display,media}.ts`, each ≤ 400 lines.
2. **No `ch-` classes on new primitives** (#413 §4.1). They style through `:where(.ch-surface, .ch-kit) [data-slot=…]` and presence states. Table and the kit keep their frozen `ch-` classes and gain slots.
3. **Closed props.** Enums for every choice, bounded numbers and strings, no regex prop, no CSS, no colors. Links use the `href` building block (`format: "url"`, `isBlockUrl`, `blocks.ts:387-395`) and render through `safeHref`; Breadcrumb items take site paths only. Media come from `asset:<id>` only.
4. **Every word is a kit string.** Labels the agent writes are props. Words the renderer adds (names of landmarks, "Page 3", "Rated 4.5 out of 5") come from `kit-strings/en.ts` through `kitWord`, and every other language from `pnpm i18n:import`. `kit-words.ts` gains `kitPlural(locale, key, n, params)`, built on the existing `pluralForms` scanner and `Intl.PluralRules`, and RFC-0052's `RenderContext` gains `ctx.plural(key, n, params?)` over it, with the same `spec.strings` check as `ctx.t`. Keys are flat, as `kitWord` takes them. Numbers go through `Intl.NumberFormat(locale)`. The header of `kit-strings/en.ts` limits plurals to `searchModal.count` today; P5a widens that rule and adds a test that `pnpm i18n:export` and `i18n:import` round-trip every plural message.
5. **Server ARIA, no-JS first.** The page is complete and correct with scripts off. A runtime module only adds keys, redraws or timers.
6. **Versions.** `PRIMITIVE_META` gets each new name with `since` set to the catalog version of the release that ships it, and `stability: "experimental"` for its first minor (open question 2). P3 ships 1.1 (RFC-0052), so the P5 set is planned as `since: "1.2"`; RFC-0053's stages A–C follow as 1.3–1.5 (the sequence is in RFC-0052, Compatibility). A primitive that slips to a later release takes that release's minor.
7. **Runtime modules and CSS variables.** New modules (`table`, `toast`) are written in `runtime-src/` and built by RFC-0052 §7's pipeline; the modules this RFC changes (`surface`, `motion`, `chrome`, `search`) move there as they change. CSS variables carry the `--ch-` prefix and logical names (RFC-0052 §3, rule 8).
8. **Old Workers.** A write that uses a component newer than the site Worker's catalog gets 409 `catalog_unsupported` with `alternatives` (RFC-0051 §3, shipped in D2). Existing pages never change until their Worker is redeployed.

### 2. Pagination

| | |
|---|---|
| Props | `source` (string ≤ 64, required: a `$source` key of this surface's data), `variant` (`numbers` \| `compact`), `siblings` (integer 0–2), `align` (`start` \| `center` \| `end`) |
| Children | none. Page surfaces only (body surfaces can't load entries, `prompt.ts:156`) |
| Markup | `nav[data-slot=pagination][aria-label]` > `ul[data-slot=pagination-list]` > `li` with `a[data-slot=pagination-previous][rel=prev]`, `a[data-slot=pagination-item]`, `span[data-slot=pagination-ellipsis][aria-hidden=true]`, `a[data-slot=pagination-next][rel=next]`. The current page is `a[aria-current=page][data-current]`. At an end, previous or next is a `span[data-disabled]`, never a dead link. `compact` replaces the numbers with `span[data-slot=pagination-status]` ("Page 2 of 7") |
| No JS | Plain links. Nothing else exists |
| Kit strings | `pagination` "Pages", `paginationPrevious` "Previous page", `paginationNext` "Next page", `paginationPage` "Page {n}" (each number link's name), `paginationStatus` "Page {n} of {total}" |
| Runtime | none |

**The range.** `packages/astro-renderer/src/pagination-range.ts` ports UI SDK's `paginationRange`, `clampPage` and `pageCountOf` (its list keeps one length on every page, so links never shift under the pointer). The upstream file has no license header. The repo's `LICENSE` is Apache-2.0, `packages/core/package.json` says `"license": "Apache-2.0"`, and there is no `NOTICE` file. The port's header names the source and states the changes, as Apache-2.0 §4(b) asks:

```ts
/**
 * Ported from UI SDK (https://github.com/vercel-labs/ui) at 2fe525fb2823fa92d43477a264bb7a2186b25b2c,
 * packages/core/src/components/pagination/pagination-range.ts. Copyright the UI SDK authors,
 * Apache License 2.0 (see THIRD_PARTY_NOTICES.md). Modified by Cloudhal: house style, `boundaries` fixed at 1,
 * no default exports. Pure and Worker-safe.
 */
```

The root `THIRD_PARTY_NOTICES.md` that RFC-0052 P2 adds gains an entry for it (path, upstream commit, license text); P5a creates the file if it lands first. Because the port ships in `@cloudhal/astro-renderer`, that package adds the file to its `files` (RFC-0052 §8). A test pins the port against upstream's documented example (`page 5 of 10 → [1, "ellipsis-start", 4, 5, 6, "ellipsis-end", 10]`) and every `page × pageCount ≤ 30`.

**Paged sources.** A `$source` named by a Pagination is paged. `pickEntries` (`tree.ts:122-140`) gains an `offset`, and the loader returns `{ page, pages, total }` next to the list, so `/posts` in the bindings is still this page's cards.

**URL form: the path, like archives.** Page *n* of a page at `/blog` is `/blog/page/<n>`, the shape archives already use (`archivePagePath`). #413 says `?page=`; this RFC deviates (open question 1) because:
- static builds can't read a query string, but `staticPaths` can list `/blog/page/2…n`;
- each path is its own edge-cache entry with no dependence on how the zone keys query strings (`cache-vary.ts` already had to work around path-keyed caching once);
- one canonical form per site, which archives already have. `/search` keeps `?q=&page=` because it is never cached.

```mermaid
flowchart TD
  R["GET /blog/page/3"] --> P{"a published page at /blog/page/3?"}
  P -- "yes" --> S["serve that page"]
  P -- "no" --> B{"page at /blog with a Pagination?"}
  B -- "no" --> N["404"]
  B -- "yes" --> C{"n canonical, 2 to pages, and within the cap?"}
  C -- "n is 1" --> M["301 to /blog"]
  C -- "no" --> N
  C -- "yes" --> O["render with offset, self-canonical, cache-tagged like page 1"]
```

**Caps and cache.**
- `n` must match the existing anchored `^[1-9]\d{0,5}$` (`archive.ts:65`); a padded or zero number is a 404, never a second cache key.
- `SURFACE_LIMITS.pagedItems = 1000` (a new limit; adding one is minor): pages beyond `ceil(1000 / limit)` are 404, whatever the total.
- `/blog/page/1` is a 301 to `/blog`. Past the last page is a 404.
- Paged responses carry the page's tags plus `listCacheTag(site.id)`, as page 1 does today (`view/cache.ts:47-54`), so any publish purges every page.
- `<title>` gets " · Page 3" from `paginationPage`. This replaces `PAGE_WORD` in `seo.ts:320-324`, which only knows `en` and `tr`. The sitemap lists page 1 only.

**Checks.** `source` names a `$source` key of the same surface. A page holds at most one Pagination: the page writer checks this across sections, because the path pages the whole page. Repair never guesses `source`. The error names the surface's `$source` keys (RFC-0054 wording).

**Kit paging.** Archives (`ArchiveView.page/pages`) and search (`SearchView.page/pages`) expose `view.pagination = { page, pages, href(n) }`. The same renderer draws them through a kit component `KitPagination.astro`. The starter's `Archive.astro` and `Search.astro` switch to it with `variant: "compact"`, so their look stays.

### 3. Breadcrumb

| | |
|---|---|
| Props | `items` (optional, 1–5 `{ label ≤ 60, href }` where `href` is a site path: `format: "path"`, the new prop format RFC-0053 §1 defines for `privacyHref`, so it starts with `/`, not `//`), `separator` (`chevron` \| `slash`) |
| Children | none. Page surfaces only; an article's trail is the kit's |
| Markup | `nav[data-slot=breadcrumb][aria-label]` > `ol[data-slot=breadcrumb-list]` > `li[data-slot=breadcrumb-item]` with `a[data-slot=breadcrumb-link]`, and the last item `span[data-slot=breadcrumb-page][aria-current=page]`. Separators are CSS (`content: "›" / ""`), so they never reach the accessibility tree; the chevron mirrors in RTL |
| No JS | Fully static |
| Kit strings | `breadcrumb` "Breadcrumb", `breadcrumbHome` "Home" |
| Runtime | none |

**One trail per route.** A new pure `routeTrail(view)` in `view/` builds the trail for every route kind:
- a page: home, then each ancestor path (`/docs` for `/docs/install`) that is a published page in the same locale, then the page;
- an entry: home, the section's term trail, the entry (today's `templates.ts` logic, moved);
- an archive: home, the ancestors, the term.

`pageHead`, `entryHead` and `archiveHead` build their `BreadcrumbList` from it, so the visible and structured trails can't disagree. The trail reaches them in an options object, not a new positional parameter: `entryHead` is already baselined at six (`scripts/size-baseline.json`, hard rule 12). Item 1 keeps the site's name in JSON-LD, as today, and shows `breadcrumbHome` on the page.

**Primitive.** Without `items`, a Breadcrumb draws `routeTrail` (the surface render context gains `trail`). With `items`, it draws home, the items, then the page's title; the page's `BreadcrumbList` then uses the same list (`pageHead` scans `page.sections` for it, which is pure). A page holds at most one Breadcrumb.

**Kit auto mode.** Entries keep their `breadcrumbs` template part. Page routes get the part only when the theme sets `defineTheme({ breadcrumbs: { pages: true } })` and the trail has three items or more. This avoids a visible change to existing themes. The starter opts in. The kit ships `KitBreadcrumb.astro` as the default part when a theme has no `breadcrumbs` template.

### 4. Timeline

| | |
|---|---|
| Props | `items` (1–24, or a binding to a `$source` key or a data list), each `{ date, title ≤ 120 (required), text (markdown ≤ 600), href, icon, tone (neutral \| brand \| accent \| success \| warning) }`; `dateStyle` (`year` \| `month` \| `day`); `level` (heading level 2–4) |
| `date` | `pattern: "^[0-9]{4}(-[0-9]{2}(-[0-9]{2})?)?$"`: an anchored, bounded catalog pattern, never agent-supplied. An entry card's `published` is accepted in its place, and `summary` in place of `text`, so `items: {"path": "/posts"}` works with no mapping |
| Markup | `ol[data-slot=timeline]` > `li[data-slot=timeline-item]` > `span[data-slot=timeline-marker][aria-hidden]`, `time[data-slot=timeline-time][datetime]`, the title (`h2`–`h4` with `level`, else `p[data-slot=timeline-title]`; a link when `href`), `div[data-slot=timeline-body]` |
| No JS | Fully static. Dates format on the server (`Intl.DateTimeFormat`, UTC); with no `dateStyle`, the date's own precision is used |
| Kit strings | none |
| Runtime | none: a bound list is resolved on the server and not redrawn (like Table today) |

Vertical only in v1, with logical insets for the rail.

### 5. Progress and Meter

Both are `div`s with server-side ARIA rather than native `<progress>`/`<meter>`, whose parts need vendor pseudo-elements to theme (see Alternatives).

| | Progress | Meter |
|---|---|---|
| Meaning | How far something is toward completion (a fundraising goal, a course) | A measurement within a known range (a score, capacity, a poll share) |
| Props | `label` (≤ 80, required), `value` (number or binding, required), `max` (> 0; absent means 100), `format` (`number` \| `percent`), `unit` (≤ 20), `valueText` (≤ 80 or binding), `showValue`, `tone` (`brand` \| `accent` \| `neutral` \| `success`) | `label`, `value`, `min` (absent means 0), `max` (required), `low`, `high`, `optimum`, `format`, `unit`, `valueText`, `showValue` |
| Root | `div[data-slot=progress][role=progressbar]` | `div[data-slot=meter][role=meter]` |
| ARIA | `aria-labelledby` → `[data-slot=*-label]`, `aria-valuemin`, `aria-valuemax`, `aria-valuenow` (clamped), `aria-valuetext` (`valueText`, else the formatted value: "62 %", or `valueOf` "3 of 5") | same |
| Parts | `-label`, `-track`, `-indicator` (`--ch-progress-fraction` / `--ch-meter-fraction`, 0–1, inline style: allowed by today's `style-src 'unsafe-inline'` like `--ch-i` in `motion.ts`, and listed as known items for the later `style-src` hardening), `-value` | same |
| States | `data-complete` at max | `data-low`, `data-high`, `data-optimum`, computed on the server like `<meter>`'s regions |
| Checks | `max > 0` | `min < max`, `min ≤ low ≤ high ≤ max`, `optimum` in range |

- **No JS:** complete.
- **Kit strings:** `valueOf` "{value} of {max}".
- **Runtime:** when `value` or `valueText` is bound in a live surface, the next `surface.N.js` keeps `aria-valuenow`, `aria-valuetext`, the fraction variable and the states in step (`data-ch-value`). Budget: +0.25 KB gzip on that module.
- **Repair:** clamp `value` into range (a number repair, allowed after P0).
- ScrollProgress stays a separate primitive.

### 6. Rating (display)

| | |
|---|---|
| Props | `value` (number 0–10, required; drawn to the nearest half), `max` (integer 3–10; absent means 5), `count` (integer ≥ 0), `label` (≤ 80, visible caption, e.g. "Average from verified buyers"), `showValue`, `size` (`s` \| `m` \| `l`) |
| Markup | `span[data-slot=rating][role=img][aria-label]` holding `max` stars (`span[data-slot=rating-star]` with the icon SVG, each `aria-hidden`) and `--ch-rating-fraction`; the optional `span[data-slot=rating-value]`, then `span[data-slot=rating-count]` outside the `role=img` |
| Kit strings | `ratingLabel` "{value, plural, one {Rated # out of {max}} other {Rated # out of {max}}}" (`#` formatted to one decimal), `ratingCount` "{count, plural, one {# review} other {# reviews}}" |
| No JS | Complete. Runtime: none (a rating is never changed by the reader's input) |
| Checks | `value ≤ max`. Repair: round to the nearest half and clamp |

Rating never emits `AggregateRating` JSON-LD (security section). **Rating input** (a reader gives stars) is an RFC-0053 form field, a radio group in form mode, and is not part of this RFC.

### 7. Avatar

| | |
|---|---|
| Props | `name` (≤ 80, required), `asset` (image asset), `size` (`s` \| `m` \| `l` \| `xl`), `shape` (`circle` \| `rounded`), `showName`, `detail` (≤ 80: a role, shown with the name) |
| Markup | `span[data-slot=avatar]` > `img[data-slot=avatar-image]` (Image's `imageAttributes`, square crop around the focal point), or `span[data-slot=avatar-fallback][data-fallback]`; then `span[data-slot=avatar-name]` and `avatar-detail` when `showName` |
| Name | With `showName` the picture is decorative (`alt=""`, the fallback `aria-hidden`). Without it the image's `alt` is `name`, and the fallback is `role=img` with `aria-label=name` |
| Fallback | Chosen on the server, never by `onerror`: no asset, an unresolved asset or a non-image draws initials. They are the first grapheme (`Intl.Segmenter`) of the first and the last word, split by an `indexOf` scan. A name with no letters draws the `user` icon. Colors are the muted surface and its text role, so contrast is the theme's, not a hash's |
| No JS, strings, runtime | Complete; no kit strings; none |

Avatar groups ("+3 more") are deferred.

### 8. Switch (local mode)

| | |
|---|---|
| Props | `label` (≤ 120, required), `checked` (boolean, bound with `{path}`, required), `help` (≤ 200) |
| Markup | `label[data-slot=switch]` > `input[type=checkbox][role=switch][data-slot=switch-control]` (with `data-ch-model`, the `fieldExtras` help wiring, `markup.ts:110-128`) and `span[data-slot=switch-label]`. The thumb is drawn by CSS on the input. It moves with logical insets, never a physical `translate`, so it mirrors in RTL. `data-checked` is mirrored by the runtime; CSS also reads `:checked` |
| No JS | A working native checkbox; the surface's computed values don't update, and the `needsJavaScript` note shows, as for Checkbox |
| Catalog | Its spec sets `traits.input.model: "checked"`, so the derived `INPUT_COMPONENTS` and `INPUT_MODEL` (RFC-0052's `catalog/traits.ts`; `props.ts:60-76` before P1) include it |
| Strings, runtime | No kit strings. `surface.N.js` already binds checkbox models, so 0 bytes |

`Switch` is not `Toggle`. Toggle is today's segmented control (`primitives-inputs.ts:5-27`). No repair alias may map one to the other. RFC-0054's intent lines separate them: "turn one option on or off" vs "pick one of a few options". **Form mode** (`name`, `required`, the submitted value) comes with RFC-0053's fields (P6/P7).

### 9. Video

This narrows RFC-0020 §2 ("`Video` (RFC-0015's embed)"). Third-party video stays the `embed` block, with its click-to-load player (RFC-0015 6d). `Video` plays only media-library files.

| | |
|---|---|
| Props | `asset` (required: a `video` asset in `blob` storage), `poster` (required: an image asset), `title` (≤ 120, required: the accessible name), `ratio` (required: `16:9` \| `4:3` \| `1:1` \| `9:16` \| `21:9`, so there is no layout shift), `caption` (≤ 300), `captions` (0–8 `{ asset, lang, kind: captions \| subtitles \| descriptions, label ≤ 40 }`), `playback` (`controls` \| `ambient`) |
| Markup | `figure[data-slot=video]` > `video[data-slot=video-media][controls][preload=none][playsinline][poster][aria-label=title]` with one `track` per caption (the page locale's `captions` track is `default`; `label` falls back to `Intl.DisplayNames`) and a fallback download link inside; `figcaption[data-slot=video-caption]` |
| `ambient` | `muted loop playsinline preload=none`, no `controls`, `aria-hidden=true`, and **no `autoplay` attribute**: the motion module starts it only where the site's motion level and `prefers-reduced-motion` allow it, and the page's existing pause control (`pauseMotion`) stops it (WCAG 2.2.2). There is never sound without a click. At most one per page |
| No JS | `controls`: a native player with captions. `ambient`: the poster |
| Kit strings | `videoDownload` "Download the video" |
| Runtime | `controls`: none. `ambient`: the next `motion.N.js`, +0.3 KB gzip |

Checks and platform work:
- `controls` needs a `captions` track in the node's locale. The page and entry writers check this, because they know the locale. A missing track is a "needs a person" error with RFC-0054's code `captions_missing` ("upload a WebVTT caption file"). Repair never invents one.
- Asset kinds and `blob` storage are checked where the store resolves asset uses (`media/refs.ts`). External storage is refused: `csp.ts:13` has no `media-src`, so media falls back to `default-src 'self'`.
- **WebVTT isn't an accepted upload today** (`media/types.ts:30-80`). P5f adds `text/vtt` (kind `document`, `vtt`, 1 MB, `text: true`, inline) with a sniff for the `WEBVTT` signature after an optional BOM (an `indexOf` check, no regex). The `Asset.kind` enum doesn't change, so there is no contract change. RFC-0004's rule stays: video and documents wait for a person.
- Preview: the HTMLRewriter list in RFC-0004 §7.6 (`video[src]`, `video[poster]`) gains `track[src]`.

### 10. Table: live and sortable

New optional props: on a column, `sortable` (boolean); on the table, `sort: { field, order: "ascending" | "descending" }`. `sort.field` must name a column.

- **Server.** Rows are sorted on the server when `sort` is set: by the typed value for `number`/`currency`/`percent`/`date`, and by `Intl.Collator(locale)` for text. The sorted column's `th` gets `aria-sort`; no other `th` has one (APG). Without JS this order is final.
- **Sorting.** The new module `/_cloudhal/table.1.js` wraps each `sortable` header's text in `button[type=button][data-slot=table-sort]`. It sorts the rows in place, moves `aria-sort` and announces "Sorted by Price, ascending" in a visually hidden `[data-slot=table-status][role=status]` inside the wrap.
- **Live redraw.** In a live surface with bound `rows`, the table carries `data-ch-table='<raw props>'`, like `data-ch-chart` (`data.ts:9-19`). `surface.N.js` imports `table.1.js` on demand and redraws `tbody` from the bound data, keeping the reader's sort. A monthly/yearly toggle bound through `choose` now updates the table. Cell text is built with `textContent` only. `cellText` becomes self-contained, as `chartInner` is (`chart.ts:23-30`), so the module carries the same code (a test pins its hash).
- **Budget:** `table.1.js` ≤ 1.8 KB gzip. A non-live sortable table loads it with its own module script.
- **Kit strings:** `tableSortedAscending` "Sorted by {column}, ascending", `tableSortedDescending` "Sorted by {column}, descending". These are two whole sentences, so the `i18n-concat` rule has nothing to join.
- The `ch-table` classes stay. `data-slot=table`, `table-sort` and `table-status` are added.

### 11. Kit upgrades

**NavMenu** (RFC-0025 25d).
- `aria-current` already exists: `page` on the exact match, `true` on a prefix or context match (`NavLink.astro`). It gains a `data-current` mirror.
- The split button stops repeating its link's name. Today `aria-label={item.href ? item.label : undefined}`; it becomes the kit string `navSubmenu` "{label} submenu".
- `chrome.3.js` (`chrome.2.js` and `chrome.1.js` stay aliases):
  - closes an open `.ch-nav-menu__pop` when focus leaves both the popover and its button. `popover=auto` already handles Escape and outside clicks.
  - closes the innermost open `details.ch-nav-menu` on Escape and returns focus to its `summary`. Today only `details.ch-menu` closes (`chrome-client.ts:54-55`).
  - sets `--ch-active-item-inline-start` and `--ch-active-item-inline-size` on the bar for the current item, for an indicator. These are logical, measured with `ResizeObserver`, and the page doesn't need them.
- Budget: ≤ 1.9 KB gzip (`chrome.2.js` is 1.52 KB today, P0's manifest budget 1,700 bytes; +0.35 KB).
- Parts: `nav-menu`, `nav-menu-trigger`, `nav-menu-content`, `nav-menu-link`, with `data-open`.

**SearchDialog** (RFC-0029 §6). #413 lists combobox ARIA as missing, but `search.1.js` already does this: `role=combobox`, `aria-autocomplete`, `aria-controls`, `aria-expanded`, `aria-activedescendant` over a `role=listbox` with labelled groups, and a polite status with the plural count (`search-client.ts:39-74`). What remains is small:
- the listbox gets its own name, `searchModal.results` "Results", instead of the dialog's label;
- the English fallbacks go (`W.clear||"Clear"`, line 55);
- `data-active` mirrors `aria-selected` on the active option;
- the slots `search-dialog`, `search-input`, `search-list`, `search-option` are added;
- it joins the APG combobox pattern of the P2 matrix, in LTR and RTL.

It ships as `search.2.js` (`search.1.js` stays an alias) at today's size ±0.1 KB.

**Toast region** (RFC-0025 25d). Agents never place toasts; there is no `Toast` primitive. Only runtime events raise them: copy and share today, and RFC-0053's "Sent" later.
- The existing `div[data-ch-toasts][role=status]` (`KitLayout.astro:103-104`) stays as a visually hidden announcer that holds text only.
- Visible toasts move to `section[data-slot=toast-region][aria-label]` > `ol` > `li[data-slot=toast]` with `button[data-slot=toast-close]`. The close button reuses `dismiss`, so a screen reader never hears "Copied Dismiss".
- A toast stays 6 s plus 60 ms per character, at most 12 s. The timer pauses while the pointer is over the region or focus is in it (`data-paused`). Escape closes the focused toast. At most three show.
- `toast.1.js` (≤ 0.7 KB gzip) is imported on demand by `surface.N.js` and later by RFC-0053's form module. It writes `textContent` only, and its words come from `data-*`.
- Kit strings: `notifications` "Notifications".
- `.ch-toasts` stays for existing theme CSS.

### 12. Agent layer (feeds RFC-0054)

| Primitive | `intent.needs` | `intent.not` (→ use) | Aliases |
|---|---|---|---|
| Pagination | page through a long list of entries | a few items (show them all), slides (Carousel) | `Pager` |
| Breadcrumb | show where this page sits in the site | site navigation (chrome menus via `set_chrome`) | `Breadcrumbs` |
| Timeline | events in time order: history, changelog, milestones | steps of a process (List ordered), scroll story (Scrolly) | `Changelog` |
| Progress | how far toward a goal | reading progress (ScrollProgress), a score (Meter) | `ProgressBar` |
| Meter | a measurement in a known range | completion (Progress) | `Gauge` |
| Rating | a star score a source gives | asking readers for one (RFC-0053 Form) | `Stars` |
| Avatar | a person's photo or initials by their name | logos (Image) | – |
| Switch | turn one option on or off in a tool | one of several options (Toggle, RadioGroup) | – (never `Toggle`) |
| Video | play a video from the media library | YouTube or Vimeo (`embed` block) | – |

Docs rules for `docs.dont`:
- "never invent ratings, review counts or progress figures; use numbers the person gave";
- "one Pagination and one Breadcrumb per page";
- "Video needs captions a person uploads".

All new primitives sit in RFC-0054's index tier and load their full docs on demand. None join the core tier.

### Invariants

1. Every primitive here renders complete, correctly named HTML with scripts off. A runtime module never adds content, only keys, timers or redraws of server-equivalent markup.
2. No new prop takes a regex, CSS, a color or a free URL. Breadcrumb items are site paths, other links pass `isBlockUrl` and `safeHref`, and media are `asset:` references to blob-stored assets.
3. Every word the renderer adds is a kit-strings key, and only `en.ts` is edited by hand.
4. A page has at most one Pagination and one Breadcrumb, and its `BreadcrumbList` is built from the same list the page shows.
5. Paged URLs are finite and canonical: `/…/page/<n>` with `2 ≤ n ≤ min(pages, ceil(pagedItems / limit))`. Anything else is a 301 to page 1 or a 404.
6. No video plays sound without a reader's click, and no `controls` video ships without a caption track in its page's language.
7. Rating, Progress and Meter never emit structured data.
8. Each runtime module named here has a manifest entry with its budget (P0's `runtime-modules.test.ts`). Old module names stay served as aliases.

## Alternatives considered

| Option | Pros | Cons | Why not |
|---|---|---|---|
| `?page=n` for surface paging (#413's wording) | No routing change | Static builds can't page; correctness depends on query-string cache keys; two paging forms on one site | Path form matches archives (open question 1) |
| "Load more" or infinite scroll | App-like | Needs JS, breaks the footer and back button, hurts SEO | Links work everywhere |
| Take UI SDK's Pagination and Rating as a dependency | Less code | 21.5 KB gzip per entry, no server ARIA, beta churn (ADR-0053) | Port the pure range only |
| Native `<progress>`/`<meter>` | Semantics for free | Theming needs vendor pseudo-elements; `aria-valuetext` support is uneven | ARIA `div`s rendered on the server |
| Rating as star characters in text | Trivial | Read as "black star" × 5 | `role=img` with an ICU label |
| `AggregateRating` JSON-LD from Rating | Rich results | Self-serving review markup breaks search policies, and agents could fabricate it | Never (invariant 7) |
| Third-party video in `Video` | One component | Needs `frame-src` and consent; duplicates `embed` | `embed` stays the way to embed |
| Server-side table sort (`?sort=`) | Works without JS | Multiplies cache keys; the server order is already chosen by `sort` | Client sort over server order |
| Breadcrumb only in the kit, no primitive | Smaller catalog | Landing pages whose trail isn't their path can't show one | Primitive with optional `items` |
| Avatar fallback from a name hash color | Varied look | Contrast not guaranteed per theme | Muted surface roles |

## Rejected and deferred

| Item | Decision | Reason |
|---|---|---|
| Map | Reject interactive | Tiles break `img-src`/`connect-src` and need consent. Use an Image plus a maps link, or a click-to-load embed later |
| Stepper | Defer to RFC-0053 stage C (P8) | It is a multi-step form; without forms it is a fake |
| Countdown | Defer | A ticking clock in cached HTML is wrong until the next purge. Time belongs to RFC-0008 gates; if adopted, the target date comes from data and the runtime draws it |
| Calendar, Date Picker | Defer | A future events collection view; native date inputs have pickers |
| Avatar group, horizontal Timeline | Defer | No visitor need shown yet; additive later |
| Audio | Defer | Same design as Video (captions become transcripts); add when asked |
| Pagination over a static list of links (multi-part articles) | Defer | Collections and references (RFC-0045) cover series better |
| Toast as a primitive | Reject | Agents never place toasts (§11) |
| Rating input, Switch in forms | Wait for RFC-0053 | Need `name`, `required` and submission |
| Hover Card, Listbox, Tree, Scroll Area, Resizable, Color Picker, OTP, Password, Waterfall, Preferences, Image Cropper | Reject (#413 §2) | Wrong pattern for sites, a CSP conflict, or covered by an existing primitive |
| Menu, Menubar, Combobox, Command, Toolbar, Token Input, Alert Dialog | Studio only | Kumo has them; site navigation uses disclosure buttons (RFC-0025) |

## Compatibility & migration

- **Contracts:** none. Primitives live in `core-ts`, not `core-contracts`. `text/vtt` is a media-table row; `Asset.kind` is unchanged. No `schemaVersion` impact and no `pnpm gen`.
- **Catalog:** every addition is minor under RFC-0051. That covers nine primitives, Table's `sortable` and `sort`, and `SURFACE_LIMITS.pagedItems`. `catalog-golden.json` is refreshed by the release's version script. RFC-0052's `markup` and `runtime` golden sections gain the new slots and modules, and the Table and kit slot additions are additive.
- **Existing pages:** HTML changes only when a site Worker is redeployed.
  - Tables without `sort` and `sortable` render byte-identical except the added `data-slot`s.
  - The page-level `BreadcrumbList` changes from two items to the real trail on nested paths. That is the intended SEO fix, called out in the release notes.
  - The kit's page breadcrumbs are opt-in per theme.
- **Themes:**
  - `KitPagination`, `KitBreadcrumb` and `view.pagination` are additive, and the starter switches.
  - A theme `blocks` override of a new primitive uses RFC-0052's `slotAttrs`.
  - Theme strings `pagination`, `newer`, `older` and `pageOf` keep working; the kit's keys are the fallback.
- **Rollout:** each primitive is its own PR inside P5 and lands in a catalog minor. While a site's Worker is older, writes get 409 (RFC-0051 D2).
- **Rollback:** redeploying an older Worker turns pages that use new primitives into visible drops (RFC-0051 §4), not silent gaps: `cloudhal deploy`'s catalog audit warns about them, and `list_broken_blocks` lists them. Removing a shipped primitive needs a major. New runtime files are immutable and keep being served.

## Security & policy impact

- **No new scopes or approval points.** Video and caption uploads follow RFC-0004's media rule (a person approves). Publishing follows each mode's existing rules.
- **No new sinks.**
  - `table.1.js` and `toast.1.js` write `textContent` only.
  - `search.2.js` keeps the reasoned `snippetHtml` sink from P0's allowlist.
  - Each module is added to the runtime manifest with its sinks.
- **Paging abuse.** Canonical, capped paths (invariant 5) bound the cache entries an attacker can create to `pages ≤ 1000 / limit` per page. Parsing uses the existing anchored, bounded pattern.
- **Regex rule 13.** The only new pattern is Timeline's anchored, bounded `date`, written by us. The VTT sniff and the initials split use `indexOf` scans.
- **CSP unchanged.** Video is same-origin blob media under `default-src 'self'`. External storage is refused at write time.
- **Trust.** Ratings and progress figures are data. The docs tell agents never to invent them, and invariant 7 keeps them out of structured data.
- **Tenant isolation.** Paged sources read only the page's own source (published or the preview's), as `loadSurfaceSources` does today. Cache tags stay per node and per site.

## Rollout phases

All of this is #413's **P5**. It depends on P2 (spec, slots, matrix), P4 (docs and intents) and RFC-0051 D2 (the 409, shipped in 0.13.0). Each row is one PR. Every new primitive needs its spec, docs, intent, the full P2 matrix (Node tier; the CI Chrome tier where it has a pattern), RTL and `ar`/`de` renders, and a manifest entry when it has a module.

| Step | Work | Acceptance |
|---|---|---|
| P5a | `pagination-range.ts` port, `THIRD_PARTY_NOTICES.md`, `KitPagination`, `view.pagination`, kit paging for archives and search, `PAGE_WORD`/`SEARCH_WORDS` → kit strings | Range test green; the notices file lists the port; the starter archive looks the same with JS off; page titles are translated in 20 languages |
| P5b | Pagination primitive, paged `$source`, `/…/page/<n>` routing and static paths, `pagedItems` cap | With JS off, page 3 renders; `/page/1` → 301; `/page/02` and past the cap → 404; each page is self-canonical and purged by a publish; a second Pagination on a page is refused |
| P5c | `routeTrail`, `BreadcrumbList` from it, the Breadcrumb primitive, `KitBreadcrumb`, theme opt-in | `BreadcrumbList` validates (schema.org) for page, entry and archive; visible and JSON-LD trails are equal in a test; at most one per page |
| P5d | Timeline, Progress, Meter, Rating, Avatar | `role=progressbar`/`meter` with `aria-valuetext` in server HTML; Rating's label is plural-correct in `ar`, `pl` and `ru`; the Avatar fallback has no `onerror` |
| P5e | Switch (local mode) | Passes the switch pattern (Space toggles, `role=switch` with checked state) in LTR and RTL |
| P5f | Video, `text/vtt` intake, `track[src]` preview rewriting, ambient in `motion.N.js` | No autoplay with sound in any state; a `controls` video without a caption track in its locale is refused; poster shown with JS off; no CSP report |
| P5g | Table `sort`/`sortable`, `table.1.js`, live redraw | Server order with JS off; `aria-sort` moves; a toggle-driven `choose` redraws rows; ≤ 1.8 KB gzip |
| P5h | `chrome.3.js`, `search.2.js`, `toast.1.js`, kit strings | Focus-out and Escape close submenus; the split button has a distinct name; the APG combobox pattern passes; toasts pause on hover and focus and close on Escape; budgets within 10 % |

## Open questions

1. **Surface paging URL: path or query?** Recommended: the path, `/…/page/<n>`, like archives. It works in static builds, gives one canonical form per site, and doesn't depend on how query strings are cache-keyed. `/search` keeps `?page=` because it is never cached. #413's acceptance line changes to "paged URLs are cached separately and capped".
2. **Stability of new primitives at first release.** Recommended: `experimental` in the minor that adds them, promoted to `stable` in the next minor if nothing changed. Promotion is not breaking, and RFC-0051 lets experimental entries be refined in a minor while the specs settle.
3. **Breadcrumbs on page routes by default?** Recommended: opt in per theme (`breadcrumbs: { pages: true }`), with the starter on. A default-on change would add visible chrome to every existing site on redeploy.
4. **Captions: required for every `controls` video?** Recommended: yes. A video without speech still needs a track ("no dialogue", sounds) for WCAG 1.2.2, and `ambient` covers decorative loops. A person can upload a one-line VTT.
5. **Rating structured data.** Recommended: never from a surface. If reviews become a collection with provenance, structured data comes from that collection's preset (RFC-0042), not from a display primitive.
6. **#413 §9 Q5 (names) as it applies here.** Recommended: keep `Switch` and `Toggle` as they are for major 1, with no alias between them, and add the aliases in §12 only.
7. **#413 §9 Q7 (order).** Recommended: P5 starts after P4 (RFC-0051 D has shipped). Inside P5, P5a and P5c can start once P2's harness exists, and P5f waits for the `text/vtt` intake review.
