# @cloudhal/core-ts

## 0.14.0

### Minor Changes

- 18de2cc: One trail per route and the Breadcrumb primitive (RFC-0055 P5c, catalog 1.2).
  - `routeTrail` (`view/trail.ts`) builds every route's trail once: a page's is home, the published pages above it in its locale, then the page; an entry's is home, its section's terms, then the entry; an archive's is home, the term's ancestors, then the term. `ThemeView.trail` and `MediaContext.trail` carry it, and the head's `BreadcrumbList` is built from it, so the visible and structured trails can't disagree. JSON-LD keeps the site's name for home; the page shows the new kit word `breadcrumbHome`.
  - `Breadcrumb` (`items`: 1–5 `{ label, href }` site paths, `separator` chevron|slash; `experimental`) draws the page's trail; with `items`, home, the items and the page, and the page's `BreadcrumbList` follows them. One per page, page surfaces only (refused in article bodies). The new prop format `path` takes site paths only (`/docs`, never `//`), `isSitePath` in `@cloudhal/core-ts/blocks`.
  - `defineTheme({ breadcrumbs: { pages: true } })` adds the breadcrumbs part to pages whose trail has three steps or more (and no Breadcrumb of their own); entries keep theirs. The starter opts in. `KitBreadcrumb.astro` draws the part for a theme without a `breadcrumbs` template. Kit strings `breadcrumb` and `breadcrumbHome` in every language; the starter's own `breadcrumb` word goes. Separators are CSS, so screen readers never read them, and the chevron turns in RTL.
- e868322: Catalog 1.1's other P3 upgrades (RFC-0052 §6, #413 P3b), all optional and additive, so `node scripts/catalog-compat.ts --check` still calls catalog 1.1 a minor change. New props: Accordion `exclusive`, Divider `decorative`, Dialog and Drawer `description`, Select `placeholder`, Slider `valueText` (bindable), and TextField and NumberField `error`. New parts: `dialog-description`, `drawer-description`, `select-placeholder`, `text-field-error` and `number-field-error` (the field helper, beside each field's `help`), and the Carousel's `marker` with the `current` state. Button's root declares the `pending` state and the kit word `sending` (`strings`), for RFC-0053's form module. The golden file's `runtime` section moves the carousel module to `/_cloudhal/carousel.4.js` (earlier names kept as aliases) and adds the `slider` module, which binds `slider-control` and `slider-value`.
- c86686e: Catalog 1.1 (RFC-0052 §6, #413 P3a). `CATALOG_VERSION` is `1.1`. Tabs gain an optional `label` prop (the tablist's accessible name) and Tabs and TabPanel gain their markup-2 parts: `tabs`/`tabs-list`/`tabs-tab` and `tabs-panel`/`tabs-panel-label`, with the `selected` state, the `--ch-active-tab-*` variables and horizontal orientation; markup 2 drops the radios and the panels wrapper. Tabs bind the new `tabs` runtime module. The golden file records markup 2 and the module, and `node scripts/catalog-compat.ts --check` names the bump as a minor change. Markup 1 is unchanged.
- c83a7ac: Every built-in primitive now says what it is for and documents itself (RFC-0054 P4a). Specs carry an `intent` (the reader's need, what to use instead, other names) and `docs` (summary, accessibility, behaviour without JavaScript), and every prop a description. The package ships the generated catalog reference as `@cloudhal/core-ts/docs/catalog/*` (`llms.txt`, one page per component, the built-in catalog manifest), and `./surfaces` exports the renderers (`catalogDocFiles`, `componentDoc`, `catalogLlmsTxt`, `componentsByIntent`) with `JOBS` and `TOPIC_IDS`.
- 71f55df: Refusals rank alternatives by intent, say why, and hand a person what only a person can fix; common other component names work at write time (RFC-0054 P4d).
  - `PatchIssue` gains `reason` (`unknown_component`, `unknown_prop`, `wrong_child`, `missing_id`, `overlay_target`, `pattern`) and `needsPerson` (`{ code, action }`); catalog findings gain `needsPerson` for `catalog_unsupported` and a theme's omitted primitive.
  - Alternatives are ranked in one place (`rankAlternatives`): a removed entry's replacement, an alias's target, the primitives whose `suggestFor` lists the name, then edit distance. "Slideshow" now offers Carousel first, each name with what it is for, and the message names the catalog version.
  - Unknown props list each prop with its kind and ask "Did you mean …?" when one is close; a wrong child gets the literal wrapper to copy; a value outside a known pattern gets the form in words and, when plain, the fixed value.
  - Aliases `Input` → `TextField` (`type` → `kind`), `SegmentedControl` → `Toggle`, `Separator` → `Divider` and `Collapsible` → `Disclosure` (`title` → `summary`) are repaired at write time and reported; they are never stored. `cloudhal doctor`'s `block_name_shadows_primitive` also warns about a theme block named like an alias.
  - `patch_draft` and `get_catalog` describe planning one call per change and choosing by intent; MCP refusals with `needsPerson` say to stop and tell the person. Build chat shows those to the person instead of sending them back to the model.
- 740ddf3: CheckboxGroup, in local mode (RFC-0053 P6b-2, stage A; catalog 1.2, experimental).
  - **CheckboxGroup.** A fieldset of 2–12 native checkboxes under a legend. The values of the ticked options are written as a list to the path `value` is bound to, in the options' order. Props: `minItems`, `maxItems`, `help`, `invalid` and `error`. Once `maxItems` boxes are ticked, the others are disabled. A check refuses repeated option values and counts that don't fit (`minItems` ≤ `maxItems` ≤ the number of options).
  - **`surface.15.js`** (`surface.14.js` stays an alias) ticks each box from the bound list and writes the list when the reader ticks one.
  - The field is a `FORM_CONTROLS` member, the `forms` and `inputs` prompt topics name it, and the platform CSS styles it by `data-slot` only.
- af5457c: Five display primitives in catalog 1.2 (RFC-0055 P5d), all `experimental`, all complete with scripts off and none writing structured data.
  - `Timeline`: 1–24 dated events (`date` as 2024, 2024-05 or 2024-05-17 by a fixed catalog pattern), or a binding to an entry list or data list where an entry's `published` and `summary` fill in; dates formatted on the server in the page's language (UTC) by their own precision or `dateStyle`; titles become headings with `level`.
  - `Progress` and `Meter`: `role=progressbar` / `role=meter` with `aria-valuemin`, `aria-valuemax`, the clamped `aria-valuenow` and an `aria-valuetext` (`valueText`, a percent, a number with its unit, or the kit's "3 of 5") in the server's HTML; Meter's low, high and optimum regions computed there. Checks refuse ranges that can't be read; repair clamps a written value.
  - `Rating`: a read-only star score drawn to the nearest half, named "Rated 4.5 out of 5" and counted "128 reviews" with plural forms in every language; repair rounds to a half. Never `AggregateRating`.
  - `Avatar`: a photo cropped square around its focal point, or initials chosen on the server (`Intl.Segmenter`, never `onerror`), the `user` icon when the name has no letters; decorative when `showName` shows the name beside it.
  - Kit strings `valueOf`, `ratingLabel`, `ratingCount` in every language. Live redraw of a bound Progress or Meter value comes later; today it is the server's value.
- 8394dee: Every field takes the props reader forms need (RFC-0053 P6c, stage A; catalog 1.2).
  - **`name`, `required`, `autocomplete`.** TextField, TextArea, NumberField, DateField, Select, RadioGroup, Checkbox, CheckboxGroup and Switch all take:
    - `name`: lowercase letters, digits and `_`, at most 32 characters. `website` is reserved. It is not drawn until stage B's Form.
    - `required`: the native attribute. The browser marks an empty field once the reader has been in it (`:user-invalid`), and screen readers say "required". A CheckboxGroup's `required` draws nothing yet.
    - `autocomplete`: on the fields whose control takes the attribute (TextField, TextArea, NumberField, DateField, Select), from a closed list of 18 tokens with no password, card, one-time-code or username token.
  
    All nine fields are now `FORM_CONTROLS`.
  - **TextField** `kind` adds `tel` and `url`. TextField and TextArea take `minLength`.
  - **Closed by tests.** A test lists the input types each renderer can emit; none can be password, file or hidden. The compat gate fails if the catalog or the golden file grows a regex, validator, action, endpoint or URL prop, or a `format: "regex"`.
  - **Build eval.** A new `age` brief, and the design pass fills an empty DateField with a sample day.
- 5d1812f: Reader forms' first fields, in local mode (RFC-0053 P6b, stage A; catalog 1.2, experimental).
  - **TextArea.** Several lines the reader types, written to the path `value` is bound to with line breaks kept (`rows` 2–12, `maxLength` up to 5000, `help`, `invalid`, `error`). TextField's suggestions no longer point a "Textarea" at it.
  - **DateField.** A native date input whose day is written as `YYYY-MM-DD`, for `daysBetween` and `age`. `min` and `max` are days too, checked by the new `date` prop format (`isDay`).
  - **Fieldset.** A native fieldset whose legend is its label, with an optional help line, around related fields.
  - Both fields set `traits.formControl` (`FORM_CONTROLS`), which stage B's form checks will read. The new `forms` prompt topic (204 tokens) holds their rules. The platform CSS styles them by `data-slot` only, so older theme copies gain these rules and nothing they draw changes.
- a68a949: The text rules reader forms need come first (RFC-0053 P6a, stage A).
  - **`email` without a regex.** The surface `email` check is now a linear scanner that accepts exactly what the old pattern did (`isSurfaceEmail`). The old pattern backtracked on long runs of dots, and reader forms will run it on posted text (hard rule 13).
  - **`daysBetween` and `age`.** Two new surface functions count whole days and completed years between `YYYY-MM-DD` dates. A missing date is today: the request's date on the server (`ResolveContext.today`) and the reader's in the browser.
  - **`surface.14.js`** (`surface.13.js` stays an alias) carries the same scanner and functions.
  - **The deny-list.** `formSensitiveWord` finds words that ask for credentials or payment data, in eight languages, through whole words and a few stems (`FORM_DENY_LIST_VERSION` 1). Stage B's form checks will refuse them.
  - **`@cloudhal/core-ts/text-fold`.** The folding helpers (`foldForMatch`, `foldLoose`, `wordTokens`, `compileWordList`, `matchesWordList`, plus the new `matchedEntry`) moved here from `@cloudhal/comments`, which re-exports them unchanged.
- ab981e3: RFC-0052 P2a: the catalog compat gate's golden file gains a `markup` section (each primitive's parts per markup version: slot, tag, role, frozen `ch-` class, presence and native states, CSS variables, orientation; derived from the specs) and a `runtime` section (each `/_cloudhal/` module's served name, aliases and bound slots, from the new `runtime-modules.ts` list). `node scripts/catalog-compat.ts --check` now fails, without a new major, on a removed markup version, part, state, CSS variable or legacy class, a changed slot, tag or role, a moved legacy class, or a removed module, served name or bound slot of a stable primitive; additions pass as minor, and experimental primitives may change.
- 68a935f: RFC-0052 §5–§6 (#413 P3c): `@cloudhal/core-ts/surfaces` exports `overrideSlots(spec, markup)`, the `data-slot` values a theme's own component for a primitive must carry for the primitive's runtime module to bind (the module's `binds` in the golden file's `runtime` section, where the module runs: today Tabs under markup 2, `tabs tabs-list tabs-panel tabs-tab`), `legacyOnlyClasses()`, the frozen `ch-` classes markup 1 writes and markup 2 does not (derived from the specs: `ch-tabs`, `ch-tabs__panel`, `ch-tabs__panels`, `ch-tabs__radio`, `ch-tabs__tab`), and `primitiveSpec(name)`.
- 8797e8d: Catalog 1.2 starts with the Pagination primitive and paged entry lists (RFC-0055 P5b).
  - `Pagination` (`source`, `variant` numbers|compact, `siblings` 0–2, `align`; `experimental`) pages one `$source: entries` list of its surface. Checks: `source` names one of the surface's entry lists (the refusal lists them), and a page holds one Pagination. `SURFACE_LIMITS.pagedItems` is 1000. `CATALOG_VERSION` is 1.2.
  - Page n of a page with a Pagination is `/…/page/<n>` (`/page/<n>` for the home page): it renders with scripts off and is self-canonical, titled " – Page n" in the page's language, and tagged with the site's list tag, so a publish purges every page. `/…/page/1` is a 301; padded numbers and pages past the list or past the cap are 404; a published page at the same path wins; static builds write every page.
  - `loadPagedSources`, `pickEntries`' `offset`, `MediaContext.paging` and `RouteResult`'s `paged`. Previews draw page 1.
- 14f6ddc: RFC-0052 P1a: every catalog primitive is one `PrimitiveSpec` (`definePrimitive`, exported with `SPECS` and the spec types from `@cloudhal/core-ts/surfaces`), with its slot, parts (tag, role, frozen `ch-` class, native state) and traits. `PRIMITIVES`, `PRIMITIVE_META` and the trait sets (`ICON_PROPS`, `OVERLAY_COMPONENTS`, `OPENABLE`, `MODAL_OVERLAYS`, `INPUT_COMPONENTS`, `INPUT_MODEL`) are derived from the specs with unchanged names and values; the catalog and its prompt are byte-identical.
- 48b8f9a: The catalog prompt comes in tiers (RFC-0054 P4b).
  - `catalogPromptFor(catalog, { detail, components, topics })` returns an index (one line per component: what it is for), a core (the index, the rules and the everyday components) or the full text, with on-demand component chunks and topics and an `estimateTokens` size.
  - `catalogPrompt` still returns the full text, which now starts with the index, carries each component's "not for" line and ends with the topics.
  - MCP `get_catalog` takes `detail` (default `full`), `components` and `topics`, and reports what it included, the names it did not know and the size.
  - The Build eval records model calls, input tokens per turn and the system prompt's estimated size, runs `@cf/zai-org/glm-4.7-flash`, and names the four gate models (`BUILD_EVAL_GATE_MODELS`).
- 67428d0: `Switch` in catalog 1.2 (RFC-0055 P5e), `experimental`, in local mode: `label`, `checked` (bound with `{path}`) and `help`.
  - A native checkbox with `role="switch"` inside its label (`label[data-slot=switch]` > `input[data-slot=switch-control]` and `span[data-slot=switch-label]`), named by the label alone and described by its help; Space turns it on or off and screen readers say on or off. With scripts off it can still be flipped, and the surface shows its JavaScript note, as for Checkbox.
  - It is a local input (`traits.input.model: "checked"`), so the interaction runtime writes it like a Checkbox; no new runtime bytes.
  - The thumb is drawn by CSS on the input and moves with a logical inset, so it mirrors right to left; on and off follow `:checked` (the browser's state, so no `data-checked` copy), with a forced-colors style and motion only for readers who allow it.
  - `Switch` is not `Toggle` (a choice among a few options): no alias, suggestion or repair maps one to the other. Checkbox no longer lists `Switch` as a name it stands in for, and Toggle's docs point single on/off choices at Switch or Checkbox.
  - Form mode (`name`, `required`) comes with RFC-0053's fields.
- 68098bd: A live Table redraws its rows when its data changes (RFC-0055 P5g-b, §10 "Live redraw").
  - **Markup.** In a live surface, a Table with bound `rows` carries its raw props in `data-ch-table`, as a live Chart does with `data-ch-chart`.
  - **Runtime.** The surface runtime is now `surface.12.js`; the earlier names keep working. It imports the table module the first time a live Table needs it, resolves the props against the data and draws `tbody` again. The rows stay in the reader's current order (the header with `aria-sort`), or else in `sort`'s.
  - **Example.** A monthly/yearly Toggle read through `choose` (picking between two column sets in the data) now updates the prices.
  - **Table module.** It is now `table.2.js` (1.7 KB gzip, within the 1.8 KB cap); `table.1.js` stays an alias. It bundles `table-cells.ts`, the same self-contained code the server draws rows with (order, cell text, sort keys), and builds cells with `textContent` only. A test pins that file's hash.
  - **Checks.** The `sort.field` check skips columns given as a binding, since they are only known when the table is drawn.
- 0b13769: Readers can sort a Table (RFC-0055 P5g-a, catalog 1.2). The new props are a column's `sortable` and the table's `sort: { field, order }`, where `sort.field` must name a column. A table with neither draws as before.
  - **Server order.** With `sort` set, the server sorts the rows: numbers, money, percentages and dates by value, text with `Intl.Collator` in the page's language. Empty cells go last, and equal rows keep their data order. Only the sorted column's header has `aria-sort`. With JavaScript off, this order is final.
  - **Sort buttons.** A table with a sortable column loads the new `/_cloudhal/table.1.js` (659 B gzip). It wraps each sortable header's text in `button[data-slot=table-sort]` and sorts the rows in place, by the typed key the server writes on the cells (`data-ch-key`) or by the cells' text. It moves `aria-sort` and says the new order in a visually hidden `[data-slot=table-status][role=status]`. The kit strings `tableSortedAscending` and `tableSortedDescending` are in 20 languages; the 19 non-English drafts await review.
  - The Chrome tier checks the APG sortable-table pattern, with a broken fixture. Old theme copies gain the new `data-slot` CSS only.
  - The live redraw of a bound Table follows in P5g-b.
- 58b2318: Catalog 1.2's Video, experimental (RFC-0055 P5f-b). It plays files from the media library only; a third-party video stays the `embed` block.
  - Props: `asset` (the video), `poster` (an image), `title`, `ratio` (16:9, 4:3, 1:1, 9:16, 21:9), `caption`, `captions` (0–8 `{ asset, lang, kind, label }`) and `playback` (`controls`, the default, or `ambient`).
  - `controls` draws `figure[data-slot=video] > video[controls][preload=none][playsinline][poster][aria-label]`, with one `<track>` per caption file. The first captions track in the page's language is `default`, and each track is labelled in the page's language through `Intl.DisplayNames` unless a person wrote a label. For a browser that plays no video, the player holds a download link (kit string `videoDownload`, 20 languages; the 19 non-English drafts await review). It works with scripts off.
  - `ambient` is `muted loop playsinline preload=none aria-hidden`, with no `autoplay` attribute. The motion module, now `/_cloudhal/motion.6.js` (`motion.1`–`5` serve the same code), plays it only at `standard` motion or above, when the reader has not asked for reduced motion, without Save-Data, while the page is not paused and the tab is visible. The page's pause control stops it, and with scripts off the poster shows. A page holds one ambient video at most.
  - The page and entry writers refuse a `controls` video without a captions track in the node's language with `invalid_surface` and `needsPerson: captions_missing`. Only what a write adds or changes is checked, carry-over writers included. Repair never invents a caption file.
  - A Video's files are asset references: counted in `asset_refs`, refused when unknown or newly retired, and checked for their kind. The video must be a video, the poster an image, each track a WebVTT file, all in the site's blob store; anything else is `invalid_asset`.
  - Old theme copies gain the new `data-slot` CSS only.
- b80afd2: WebVTT caption files are accepted uploads (RFC-0055 P5f, the intake ahead of the Video primitive).
  - `text/vtt`: kind `document`, `.vtt`, at most 1 MB, served inline as UTF-8. Sniffed from the `WEBVTT` signature after an optional BOM.
  - The whole file is checked in both upload paths, including the streamed `PUT`, where a refused file's stored object is deleted. It must be UTF-8 without NUL, have a signature line, and contain at least one well-formed cue timing. Cue text may only use WebVTT's cue tags (`c`, `i`, `b`, `u`, `ruby`, `rt`, `v`, `lang`, timestamps). No `STYLE` block is allowed, because its CSS could fetch from elsewhere.
  - Anything else is refused with the new `caption_invalid` code (422), naming at most five lines to fix. Every scan is linear (hard rule 13; 100k-character adversarial tests).
  - Caption files follow RFC-0004's rule for documents: a person approves them before they are published.
  - Site previews keep the preview token on `track[src]`, as they do for `video[src]` and `video[poster]`.
  - Studio accepts `.vtt` in the media library and explains `caption_invalid` in 20 languages; the 19 non-English drafts await review.

### Patch Changes

- bd85cec: RFC-0052 P1b: every surface primitive renders through `defineRenderer`, and each part it writes carries `data-slot="<slot>"` or `"<slot>-<part>"` from its spec (302 attributes on the catalog gallery). Nothing else in the HTML changes: classes, tags, attribute order, text and ARIA are byte-identical once the slots are removed. `slotAttrs(spec, part, { state, ids })` gives theme overrides the same attributes. Heading and Text specs gain their split-reveal parts (`split`, `word`, `char`).
- 2fd11bf: Reader forms carry posts, they don't keep them: the contracts, the settings store and the delivery model (RFC-0053 stage B as amended by RFC-0057, P7a). Nothing reads or writes these tables yet, and forms stay off.
  - **Contracts.**
    - The new root `FormSubmission` is the document a form destination receives for one post. It is never stored. Its values are typed `text`, `personal` (email or tel), `number`, `date`, `choices` or `flag`. It carries the page the Form was on, and labels `links` and `no-script`. Its `id` is also the `Cloudhal-Delivery-Id` header.
    - `Site.forms` holds the privacy page and a versioned notice per purpose (`FormsSettings`, `FormNotice`).
  - **Storage.** Migration `0036_forms` adds `form_settings` (with the destinations and the per-minute rate) and `form_secrets`. No table holds a submitted value. Deleting a site deletes its form rows.
  - **`@cloudhal/forms`** (new, Worker-safe):
    - Keys: `deriveFormKeys` (HKDF under `cloudhal/forms/<purpose>/v1` for `pow`, `secrets`, `rl` and `webhook`), and `formKeyring` with an optional previous key for rotation.
    - Destinations: `FormDestination`, and `FORM_PROVIDERS`, the presets `mailbox`, `webhook`, `sheet-script`, `form-endpoint` and `worker` over three transports (`email`, `webhook`, `service`).
      - `checkDestination`/`checkDestinations` check them: https, a public DNS name, port 443, never the deployment's own hosts, reviewed hosts for the presets, at most five.
      - `destinationsFor` picks a Form's destinations; `isDelivered` judges an answer.
    - Delivery: `signDelivery` and `verifyDeliverySignature` (`Cloudhal-Signature: t=…,v1=…`, five-minute tolerance), and `DELIVERY_HEADERS`.
    - Settings: the settings model, off by default.
    - `@cloudhal/forms/sql`'s `SqlFormStore`: settings with CAS on `rev`, sealed secrets (opened with the previous key after a rotation), and `rotateWebhookSecret`, which shows a destination's signing secret once.
    - `@cloudhal/forms/testing` is its conformance suite.
- 08be825: Header submenus close the way readers expect (RFC-0055 P5h-a, §11 NavMenu).
  - **Names.** A header item's submenu button no longer repeats its link's name. It is the new kit word `navSubmenu` "{label} submenu", in 20 languages (19 drafts await review). `KitChromeWords.submenu` rewords it.
  - **Parts.** A menu item with children draws the `data-slot` parts `nav-menu`, `nav-menu-trigger`, `nav-menu-content` and `nav-menu-link`. Menu links mirror `aria-current` as `data-current`.
  - **`chrome.3.js`.** `chrome.1.js` and `chrome.2.js` stay aliases. It is 1,898 B gzip, under the 1.9 KB cap.
    - A submenu popover closes when focus leaves both it and its button.
    - Escape closes the innermost open disclosure submenu around focus and returns focus to its summary, before the phone menu closes.
    - Every nav menu mirrors its open state as `data-open`.
    - The header's bar gets `--ch-active-item-inline-start` and `--ch-active-item-inline-size` for its current item (logical, kept by a `ResizeObserver`), for a theme's indicator.
- 2618346: The kit's search modal follows the combobox pattern more closely (RFC-0055 P5h-b, §11 SearchDialog).
  - **Names.** The results listbox has its own name, the new kit word `searchModal.results` "Results", in 20 languages (19 drafts await review). It no longer repeats the dialog's label.
  - **Parts.** The modal draws the `data-slot` parts `search-dialog`, `search-input` and `search-list`. Each result is a `search-option`, and the active one mirrors `aria-selected` as `data-active`.
  - **`search.2.js`.** `search.1.js` stays an alias. It is 2,630 B gzip, within 0.1 KB of `search.1.js`. The module's English fallbacks are gone: every word comes from the kit catalog.
  - **One renderer.** `SearchDialog.astro` and the Chrome tier draw the modal from the same function, `searchDialogHtml`. The Chrome tier checks the APG combobox pattern on it, left to right and right to left.
- 6722127: Toasts can now be paused and closed (RFC-0055 P5h-c, §11 toast region).
  - **Region.** `KitLayout` draws `section[data-slot=toast-region]`, named by the new kit word `notifications` (20 languages; 19 drafts await review). The region holds an `ol.ch-toasts` and a template of `li[data-slot=toast]` with `button[data-slot=toast-close]`, named by `dismiss`. The `[data-ch-toasts]` live region stays: it is now visually hidden and holds the text only, so a screen reader hears "Copied", not "Copied Dismiss". `.ch-toasts` now styles the region's list.
  - **`toast.1.js`** (697 B gzip, cap 0.7 KB):
    - a toast stays 6 s plus 60 ms per character, at most 12 s;
    - every timer pauses while the pointer or focus is in the region (`data-paused`);
    - Escape closes the focused toast, and so does its button;
    - at most three show.
  - **`surface.13.js`** (`surface.12.js` stays an alias) imports `toast.1.js` on the first copy or share toast where the page has the region. Theme layouts without the region keep the old four-second toast.
- Updated dependencies [2fd11bf]
  - @cloudhal/core-contracts@0.14.0
  - @cloudhal/storage@0.14.0
  - @cloudhal/schedules@0.14.0

## 0.13.0

### Minor Changes

- ea0f13d: Surface refusals now name what is valid, and repair no longer writes the catalog's example text into pages (#413 P0).
  
  - An unknown prop lists the props the component takes: `not a prop; the props are text, level, align, …`.
  - An unknown component lists its closest catalog names and says that `get_catalog` lists them all.
  - A missing child id lists the surface's ids.
  - A wrong child names its type and how to wrap it: `Tabs holds only TabPanel: "x" is a Heading; wrap it in a TabPanel …`.
  - An `open` or `close` target that is not an overlay lists the surface's overlays.
  - Repair fills a missing required prop from the example only when it is a setting (a number, true or false, or an enum value). Missing text, lists and bindings stay missing and are refused as `required`. Before, a missing `Disclosure.summary` silently became the example's "Can I cancel any time?" and could reach a published page.
  - `patch_draft`'s description says so.
- 8987113: Block names (RFC-0051 §2, ADR-0052). `createBlockRegistry` no longer throws when a theme declares a built-in's name: the built-in wins and the registry logs one `cloudhal.block_name_conflict` line (JSON through `console.warn`). Two theme types with one name still throw.
  
  - New subpath `@cloudhal/core-ts/block-names`: `FROZEN_BUILT_IN_BLOCKS` (`callout`, `button`, `embed`, `faq`), `RESERVED_BLOCK_PREFIX` (`ch-`, for every new built-in), `isReservedBlockName`, `isBuiltInBlock`, `isPrimitiveName`, `shadowedPrimitive`, `themeBlockNameProblems` (errors `block_name_reserved`, `block_name_built_in`; warning `block_name_shadows_primitive`) and `blockRenameRefusal`.
  - `renameBlockType(store, siteId, { from, to, actor, dryRun?, continued?, budget? })` renames a theme block type in the stored drafts: component sections, page surfaces and the footer region, `::`/`:::` directives and ```` ```surface ```` fence components in richText sections, entry bodies and markdown field values and props. It writes through the store's writers (drafts only, CAS), skips a node changed meanwhile, counts uses behind a quote or list marker as `leftovers`, answers `done: false` when its budget runs out, and takes one snapshot after the last write. New invariant code `block_rename_refused`.
  - `parseOpening` is exported from `directives.ts`.
- c639669: RFC-0051 §4: `listBrokenBlocks` (the blocks a site no longer draws, in the draft or the published snapshot, paged by node), `repairBrokenBlocks` (the catalog's migrations and the deterministic repairs written to drafts, CAS per node, one snapshot, never a publish), `checkPublishedBlocks` (the deploy audit's counts) and `droppingEntries` (entries a publish would take live with drops). `CatalogSupport.catalog` takes `{ fresh }` to ask the site Worker again.
- 16505fa: Writes are checked against the catalog of the renderer serving the site (RFC-0051 §3, phase D2). `checkCatalog` runs beside `checkGates` in the page, entry and site writers, only on what a write adds or changes:
  
  - A component, block type or directive name written fresh that no registry of the site knows is refused with 422 `unknown_component`; one the site's renderer does not draw yet with 409 `catalog_unsupported`. Both list the nearest names the site knows in `details.issues[].alternatives`. Props and surface refusals add `allowedProps` and `allowedValues` at the failing pointer.
  - Names already stored are never refused, even when the section around them is edited. Carry-over writers (`carryOver`: edition copies, translations, foreign A2UI imports) keep and report unknown names.
  - Experimental and deprecated entries are saved and reported through the new `onCatalog` write option (`warnings`, `unknownBlocks`).
  - Push, pull, import and restore (`checkBundle`, `assertSnapshotCatalog`) refuse a bundle that uses a built-in the target cannot draw, and report other themes' names as `unknownBlocks`.
  - A site whose Worker gives the admin no confirmed manifest (`CATALOG_UNCONFIRMED`, `SiteCatalog.unconfirmed`) keeps and reports fresh unknown theme block names (lowercase: section types, directives, blocks in surfaces and fences) instead of the 422; an unknown primitive is still refused. Node, the playground and a store without `catalog` refuse both.
  - Rollback until the next minor: `CLOUDHAL_CATALOG_UNKNOWN=keep` (store option `unknownComponents: "keep"`) keeps and reports fresh unknown names instead of the 422.
- 9220769: RFC-0051 §3, phase D1 (the catalog handshake's data). `@cloudhal/core-ts/surfaces` gains:
  - `buildCatalogManifest({ blockTypes, omit, theme })`: the site Worker's catalog manifest (`CATALOG_VERSION`, the primitives, the theme's omit list and its block types as full data, words as per-locale maps, theme types a built-in shadows left out), with a `hash` that is SHA-256 over its canonical JSON (key order never matters), validated with the precompiled `catalog-manifest` validator; `catalogManifestHash` and `manifestBlock`;
  - `manifestBlockTypes(data)`: the admin's arrival check (the contract, then `checkBlockType` per block; a failing or duplicate block is left out and reported);
  - `CatalogSupport`, `CATALOG_SUPPORTED` and `CATALOG_BASELINE`, and `siteCatalogOf(store, siteId, { names })` / `catalogOfSite(theme, siteCatalog)`: the catalog of the renderer serving a site, with the store's own registry as the fallback, at the older of the site's version and this release's.
  
  `SiteGraphStoreOptions.catalog` (and `SiteGraphStore.catalog`) carries the capability; `openLocalStore` passes `CATALOG_SUPPORTED`. Without it a site counts as catalog 1.0 with the store's `blocks`. Writes are unchanged: they still validate against `SiteGraphStore.blocks` (phase D2 adds `checkCatalog`).
- 89d9c2b: The surface catalog has a version and stability tiers (RFC-0051 phase A). `@cloudhal/core-ts/surfaces` exports `CATALOG_VERSION` (`"1.0"`), `UNSTAMPED_VERSION`, `compareCatalogVersions` (numeric: 1.10 is newer than 1.7) and each primitive's and built-in block's `since` and `stability` (`PRIMITIVE_META`, `BUILT_IN_BLOCK_META`, `catalogEntryMeta`, `catalogTiers`). Every existing entry is `since: "1.0"`, `stable`.
  
  - **Theme blocks** may declare `stability: "stable" | "experimental" | "deprecated"` on a block type (optional; `stable` by default).
  - **Props** may be marked `deprecated: true`, with `x-replacement: "<prop>"` naming a prop of the same object to use instead. Deprecated props stay valid.
  - **`catalogPrompt`** now opens with `catalog <theme>@<major> · core 1.0`, tags experimental components, adds one "prefer stable components" line when any exist, and collapses deprecated components and props into one `Do not use: X → Y` line. With an all-stable catalog the prompt grows by 11 characters.
  
  **Older CLIs:** a CLI from before this release refuses a theme whose props schemas use `deprecated` or `x-replacement` ("not in the props schema subset"), and ignores a block type's `stability`. Upgrade the CLI (`npx @cloudhal/cli@latest upgrade`) before using them in a theme.
- 82a8f99: New optional `overlaysHeader` on a theme's block type (RFC-0050 §7): one of `inverse`, `brand`, `accent` or `gradient`, the surface the block paints. A page that opens with such a block can carry a transparent header, which takes that surface's text color, as it does over a painted Band. `checkBlockType` checks the value and requires `where` to include `"section"`. `resolveChrome(site, page, blockTypes)` takes the block types as an optional third argument; without it, only a Band counts, as before. `list_block_types` reports the field, and `get_chrome`'s description names both cases.
- 9592a16: RFC-0051 §4–§5, phase C. `@cloudhal/core-ts/surfaces` gains:
  - `Dropped` (`{ where, id, reason, component?, issues }`, reasons `unknown | props | structure | removed`) and `surfaceDrops`, `surfaceDropIndex`, `componentSectionDrop`, `directiveDrop`, `fenceDrop` and `markdownDrops`, which say what stored content does not draw and why;
  - `migrateSurface(section, fromVersion)`, pure and eval-free, applying the new `REMOVED` and `RENAMED_PROPS` tables (both empty in catalog 1.0) after the section's own `catalogVersion` (`migrateDirective` for `::` directives, which count as unstamped);
  - a `catalogVersion` read from a ```` ```surface ```` fence's info string (`parseSurfaceFence`).
  
  The page and site writers stamp `catalogVersion` on a surface or built-in component section only when the write changes it (compared after migration), ignore writers' values, keep an unchanged section exactly as stored, and check sections in their migrated form. Push and import keep stamps. `patchPage` migrates stored sections before its repairs; repairs move a renamed prop before deleting unknown ones, and `nearestComponent` never guesses for a removed name.

### Patch Changes

- Updated dependencies [c2ee0b1]
- Updated dependencies [c9b03e4]
- Updated dependencies [15ac095]
  - @cloudhal/core-contracts@0.13.0
  - @cloudhal/schedules@0.13.0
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
- c0e8651: RFC-0048 rollout step 2 adds the store side of agents' signed upload links. There are no agent tools or REST route yet; those come in steps 3 and 4.
  
  - **Migration `0035_agent_uploads`.** This additive migration adds `purpose`, `attempts`, `complete_by`, `received` and `asset_id` to `media_uploads`, plus an index on `(site_id, state)`. Studio's tickets become `purpose = 'studio'` rows and behave as before. Studio's ticket queries now read only those rows.
  - **`store.uploads` (`AgentUploads`).**
    - `open` creates a row bound to one file: size, type and a required SHA-256. It is created only while the key (10) and the site (50) are under their open limits and the site quota can hold the declared bytes beside the uploads in progress.
    - `receive` is the link's PUT. It claims the row with a CAS before reading any byte and stages exactly the declared bytes. Images are buffered and stripped; other files are streamed. A refused PUT reopens the row, up to three attempts.
    - `complete` inserts the asset node in one guarded `batch()`. The batch requires the row to be `received` before `completeBy` and the blob to be stored, and anchors the row's `completed` state and the lease release on the new node's hash. Repeating the call returns the same asset.
    - `stats` returns the pending uploads, for the daily limit.
  - **Staging is split out.** `ingestAsset` and `ingestAssetStream` now run staging (`media/stage.ts`: lease, put, verify, `stored`) and then completion (node and lease release). The agent link runs the two steps separately and holds the lease until `completeBy`. Unfinished uploads are then collected by the existing media garbage collection.
  - **Blob leases are never shortened.** `leaseBlob` keeps the longer of the old and new lease.
  - **New invariant codes**, with their HTTP statuses: `checksum_mismatch` and `size_mismatch` (400); `upload_used`, `upload_expired` and `too_many_attempts` (410); `too_many_uploads` and `upload_pending` (409).
- 42ee52a: Observability for self-host (#293; RFC-0047 §7a).
  - **Traces.** `OTEL_EXPORTER_OTLP_ENDPOINT` takes `https://` too, and `OTEL_EXPORTER_OTLP_HEADERS` adds a backend's headers. Every export carries `x-cloudhal-instance` and `x-cloudhal-version` headers for the collector to turn into resource attributes.
  - **Metrics.** The admin Worker gains `GET /api/metrics` (Prometheus text). It is off unless `CLOUDHAL_METRICS_TOKEN` is set, and then answers only that bearer token. It covers requests of the admin and site Workers (the site's through `/__cloudhal/metrics`), publish durations, scheduler lag and health, and store errors.
  - **Supporting changes.** `D1Driver` takes an `onError` hook, and `@cloudhal/core-ts` exports the per-isolate counters (`RequestMetrics`, `Histogram`).
  - **Recipes.** The compose file gains an `otel` profile (an OpenTelemetry Collector with `otel-collector.yaml`), Caddy no longer serves `/api/metrics` publicly, and the Helm chart gains `otel.headersSecret` and `metrics.enabled`.

### Patch Changes

- 71e377e: Graph writes caught while D1 moves (#324) are no longer lost or applied twice. When a write gets D1's transient error (a graceful handoff in a self-host cluster, a deploy or an eviction on Cloudflare), the store reads its aim back:
  - the new content hash, or the operation's `op_guards` row, means it applied and is reported as a success;
  - the node still at the revision it read means the write was lost, and it runs once more;
  - anything else is a `ConflictError`, as for any concurrent change.
  
  This covers single-node CAS writes, every `OpBatch` operation, site updates and publishes, entry and page deletes, snapshots and scheduled release publishes. `@cloudhal/storage` exports `isTransientD1Error`.
- ae08828: Dependency updates: hono 4.13.23 (`@cloudhal/api`), temporal-polyfill 1.0.8 (`@cloudhal/core-ts`, `@cloudhal/schedules`), and in the starter that `cloudhal init` copies, Astro ^7.4.13 and Tailwind CSS ^4.3.5 (`tailwindcss` with `@tailwindcss/vite`). The Astro peer range of `@cloudhal/astro-renderer` and `@cloudhal/cli` stays `^7.4.0`.
- 3bde876: Studio previews show their images again when Studio and the site are on different hosts (#383). Preview HTML pointed blob images at the site's `/media/…` path, which only the site's host serves; Studio answered it with its own HTML. Previews now name a short-lived signed URL that Studio serves itself, `GET /api/sites/:siteId/preview-media/:assetId/<slug>.<ext>?v=…&exp=…&sig=…`: HMAC-SHA256 over the site, asset, SHA-256 prefix and expiry, with a key derived (HKDF) from `CLOUDHAL_PREVIEW_SECRET` or else `BETTER_AUTH_SECRET`. The signature is the credential, because the sandboxed preview sends no session cookie and has an opaque origin (the route answers `Cross-Origin-Resource-Policy: cross-origin`). Expiries are bucketed to 6 hours, so re-renders keep the same URL and the browser cache hits. Covers, section images, `asset:` references, Markdown `/media/…` images and drafts' never-published uploads are all rewritten; external images keep their URL. A taken-down file answers 410. The playground routes these URLs to their session without the cookie.
- 4e175b1: `render_page` on self-host through an optional Chrome sidecar (#292).
  - **The setting.** `CLOUDHAL_BROWSER_URL` (Chrome's DevTools port) gives the admin Worker a `BROWSER_CDP` binding.
  - **The driver.** `@cloudhal/cloudflare`'s new `devtoolsRenderer` drives it with the shared `cdpSession`: one browser context per render, and the shared browser is never closed.
  - **What it opens.** `render_page` opens only the page's signed preview link. With `RenderDeps.origin` (`CLOUDHAL_RENDER_ORIGIN`, default `http://cloudhal:8788`) it opens the link at that private origin, so a site without a domain renders too. `@cloudhal/core-ts` gains `previewUrlAt`.
  - **The recipes.** The compose file gains a `chrome` profile: no port, and a network shared with Cloudhal only. The Helm chart gains `chrome.*` values: a Deployment, a Service and a NetworkPolicy.
- Updated dependencies [71e377e]
- Updated dependencies [4360189]
- Updated dependencies [ae08828]
- Updated dependencies [0fb2f95]
- Updated dependencies [e8eabce]
- Updated dependencies [c0e8651]
- Updated dependencies [fd496b4]
- Updated dependencies [42ee52a]
- Updated dependencies [b16a16e]
  - @cloudhal/storage@0.12.0
  - @cloudhal/schedules@0.12.0
  - @cloudhal/core-contracts@0.12.0

## 0.11.0

### Patch Changes

- 74ba722: `diffSnapshots` (MCP `diff_snapshots`) no longer lists the site node when it differs only in what every publish rewrites: its live pointer, `rev` and `updatedAt` (#248). `pendingChanges` already left this out, so agents comparing the live snapshot with a draft no longer see a site change that `diff_node` cannot explain. The `publish` tool description now says it waits for a person except for a low-risk article publish in `auto` mode.
- 107365c: A site restored from a D1 backup gets its search back on the next publish (#253). D1 cannot export FTS5 tables, so a backup leaves the index out while `search_state` survives. The planner used to trust that state, so it rewrote only changed nodes, or nothing at all, and search stayed empty until `cloudhal search reindex`. A state whose rows the index no longer has now counts as none, and the next publish or refresh rebuilds the site in full. The search guide gives a D1 backup recipe that D1 accepts.
- Updated dependencies [5f4ce1b]
  - @cloudhal/storage@0.11.0
  - @cloudhal/schedules@0.11.0
  - @cloudhal/core-contracts@0.11.0

## 0.10.1

### Patch Changes

- @cloudhal/core-contracts@0.10.1
  - @cloudhal/schedules@0.10.1
  - @cloudhal/storage@0.10.1

## 0.10.0

### Patch Changes

- 74d7098: RFC-0045 rollout step 7b: **reference and repeater fields are now enabled.** Sites can define `reference` fields (entries of one to five collections of the same site, one or several, with optional conditions) and `repeater` fields (ordered lists of items with up to ten flat sub-fields) wherever the renderer serving them reads the two types. See [docs/guides/fields.md](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/guides/fields.md).
  
  - **Where.** On Cloudflare, once the site Worker serving the site answers `GET /__cloudhal/features` with `fields: 2` (0.9.0 and later): the admin Worker asks the Worker each site is routed to (`SITE`, or an attached `SITE_n`), as it asks for time gates, and remembers a yes for that Worker only. Time gates are now confirmed per site Worker too, so a site on an older attached Worker no longer inherits the installation Worker's answer. Deploy the site Worker first; until it reports `fields: 2`, the types stay refused with `fields_unsupported` on every path. On Node (`cloudhal dev`, `studio`, self-host, Docker) and in the playground, always, since the renderer runs in the same process (`openLocalStore` passes `FIELDS_SUPPORTED`).
  - **Every write path follows the capability:** Studio, MCP, the API, field operations and their dry runs, and every bundle: `cloudhal push` (the admin route passes the store's capability), `pull`, `cloudhal import` (dry runs included), `--replace` and `--revert`. A bundle that defines either type is still refused whole where the capability does not hold, and a site's new snapshot cannot point at another site's held site body to bring the types in.
  - **MCP and Studio.** `update_collection` and `change_field_type` list both types, and `/api/instance` answers `features.referenceFields: true`, on servers that have the capability. The store still decides per site.
  - **A one-time `entry_refs` check per site** (`rebuildEntryRefs`, new core-ts export): the admin Worker's new `refs.rebuild` system job (every five minutes, offset from `lists.backfill`, until every site is done; then two reads a run), and `openLocalStore` at start-up. Rows are written per entry, anchored on the hash each entry was read with, so a concurrent edit keeps its own rows; each chunk is anchored on the site node's hash, so no statement grows with the site's settings; it leaves a site alone while a text ↔ reference type change runs there; progress is in the new `entry_refs_state` table (storage migration `0034_entry_refs_state`), so a run stopped anywhere resumes. It is a safety net and should find nothing to change.
- Updated dependencies [61825b8]
- Updated dependencies [74d7098]
  - @cloudhal/core-contracts@0.10.0
  - @cloudhal/storage@0.10.0
  - @cloudhal/schedules@0.10.0

## 0.9.0

### Patch Changes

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
- 9aa67d3: RFC-0045 rollout step 3b: publishes purge the pages that show references. Nothing changes for sites without reference definitions. Their publish purge plans are the same, with no bundle read. Their release runs send the plan stored at pin time, as before, with no re-plan; the only addition is one read of the published site node, to tell them apart.
  
  - **The referrer closure** (`references/purge.ts`, called by `planCachePurge`).
    - The seeds are the groups of every changed, added or removed entry, and of every entry whose shown asset changed.
    - It purges the referrers of those groups, two hops deep, with every language version of each referrer.
    - It also purges every member of each group a changed entry names, before or after ("used by").
    - Values are resolved, so a translation that only inherits counts.
    - It reads only the `from` and `to` snapshots' bodies, never the working copy or `entry_refs`.
  - **Reads and budgets.** A publish that changes no entry and no shown asset reads nothing. Otherwise the closure keeps one hash-keyed cache:
    - one bundle (`to`'s, else `from`'s), streamed and cut down as each shard is parsed;
    - then the missing hashes, read by the closure itself, six at a time, and cut down the same way.
  
    A passed budget purges everything:
    - bytes (`maxBodyBytes`, 32 MB);
    - nodes (`maxNodes`, 50,000);
    - reads (`maxReads`, shard reads included);
    - tags (`maxTags`).
  
    So does any field-operation marker on either snapshot's site node, for sites that hold references or convert from them.
  - **`readSnapshotBundle`** (`SnapshotReader.readSnapshotBundle`, `SiteGraphStore.readSnapshotBundle`, `readSnapshotBundle` in bundles) takes optional `maxBytes`, `maxNodes`, `keep`, `only` (bodies node by node) and `spent` (a shared byte total). A passed budget throws `BundleBudgetError` before the shard is parsed. No new cache tags.
  - **Release runs on sites with references re-plan their purge at run time** (`references/release-purge.ts`), from the pointer they moved to the snapshot they made, instead of sending the plan stored at pin time.
    - The test is the published site node, which `publishRelease` now returns (`publishedSite`). That costs one blob read per run with a purger, except on a first publish; the read is counted, never refused. If it fails, the working row decides.
    - The re-plan runs over the tick's counting driver.
    - The release graph's blob calls (`refreshSearch`, `labelOf`, the re-plan) are charged to one allowance per invocation, shared by the cron's ticks (`ScheduledTickOptions.releaseBlobs`): 350 on Workers Free, 3,000 on Paid. "Publish now" sizes it from the deployment's tick budget (`ReleaseService` and `SchedulesDeps.tickBudget`).
    - Past the allowance, or if the re-plan fails, the run purges everything. A re-plan with more distinct terms than reads left purges everything before reading anything.
    - The pin-time plan skips the closure (`CachePurgeOptions.references: false`): for these sites it is the expected outcome only.
    - `RELEASE_EXECUTOR_COST` is 26 (it counts `refreshSearch` and `recordPurge` now).
  - **`@cloudhal/cloudflare`:** the cron handler passes one `releaseBlobs` allowance to both ticks of its invocation (`cronTick`); the alarm and the request backstop run one tick each, with the default allowance.
- bb43a16: RFC-0045 rollout step 4: the four field operations work on reference and repeater fields. The types themselves stay refused on every production write path until step 7 (`fields_unsupported`, now from the dry run's check of the definitions the operation ends with); the shared suites enable them with `SiteGraphStoreOptions.fieldTypes`. Nothing changes for operations on the nine existing types.
  
  - **`sub`** on all four operations (`FieldOperation.sub`, `FieldMigration.sub`): with it, `rename_field`, `change_field_type` and `remove_field` rename, convert or remove one sub-field of a repeater in every item. An item left empty is dropped, and a list left empty is no value. `set_field_localized` refuses `sub` (sub-fields share their repeater's `localized`). Readers, writers and the rows read items through the marker; a top-level reader ignores a sub-field rename's `fromKey` (`renamedFrom`).
  - **New `change_field_type` inputs:** `collections`, `maxItems`, `subFields` and `itemLabel`, each refused where the target type does not take it. A reference changes to a reference only to switch `multiple`. A conversion that carries ids over may only widen the target collections. A repeater converts to text or to a reference only with exactly one matching sub-field.
  - **New conversion rows** (`fields/conversions-references.ts`): reference single ↔ multiple, text ↔ reference (through the prefetched `ConvertContext.entries` maps, never the entry's own group), multiline text → repeater, repeater → text, and multiple reference ↔ repeater. The maps are read once per operation pass, and by `EntryEngine.write` while such a conversion runs.
  - **Text ↔ reference values** are decided by one rule (`fields/text-reference.ts`), per value, from the `entry_refs` rows that phase C's pending check reads too: each operation pass loads the path's rows once, and a person's write reads its node's. A value with its row is kept; a legacy id-shaped text is written as a reference when its group is usable, else reported; a value that does not convert keeps its rows as they are. Readers use a display rule. Rebuilds (pull, push, import, restore) read a converting path through its earlier type. The renderer's conversion maps read archived entries too, so an archived target lends its title.
  - **Phase B's target guard** covers only the ids a rewrite newly names; ids a reshape or a rename carries over stay as stored, rows kept. **`set_field_localized`** updates the rows' `shared` in the batch of its site write (phase A, and the revert's).
  - **Revert** drops restored references whose group has no member left in the site, and reports them in `FieldRevertResult.dropped`.
  - **Values that stop converting while an operation runs** (a target archived or deleted, a second entry with the same title) are reported in `unconvertible` and keep the operation running. `continueFieldOperation` and `revertFieldOperation` take `onInvalid: "clear"` to drop them, as do the admin API's continue and revert routes (in the body) and `cloudhal fields continue|revert --clear`.
  - **Releases (#213):** when the read of the published site node fails, the run retries it once, then purges everything; it no longer falls back to the working site row.
  - **`multiple`** on a type change to a type that has none is ignored, as before.
  - **CLI:** `cloudhal fields retype` takes `--collections a,b`, `--max-items n` and `--sub-fields <file.json>`, and every action takes `--sub <sub-field>`. The admin API's operation route parses the same inputs. MCP's operation tools take them with rollout step 5.
- dda55ee: RFC-0045 rollout step 5: reference and repeater fields over MCP. The two types stay refused on every production write path until step 7 (`fields_unsupported`), and the field inputs do not list them there; a store with `SiteGraphStoreOptions.fieldTypes` gets tools that do. Nothing changes for the nine existing types, except as listed.
  
  - **`list_collections`** returns, beside `fieldsSchema`, its strict profile `fieldsSchemaStrict` (every key required, `null` for "leave as it is") and `strictCost` (`properties`, `depth`, `enumValues`, `unions`). Reference targets are named by their collections' labels.
  - **`create_entry` / `update_entry`** take `fieldsStrict`, for strict structured output, instead of `fields` (`invalid` when both are given): `null` or a missing key leaves a value as it is (on create, no value); `null` sub-values in repeater items are stripped, and items left empty are dropped and reported in `droppedItems`. `update_entry` also takes `clearFields` (set and clear of one key is `invalid`, an unknown key `unknown_field`); on create it is `invalid`. A given reference or repeater value replaces the whole value.
  - **Prechecks are the store's own write plan**, run as a dry run: the new `NodeWriteOptions.dryRun` on `createContentEntry`/`updateContentEntry`, and `deleteContentEntry(entry, { dryRun })`, throw the plan-time refusals (values, links, references, a release hold, gates, assets, terms) and write nothing. So `create_entry` and `update_entry` refuse reference targets (`unknown_entry`), repeater items and the references cap before anyone is asked, and `delete_entry` refuses `entry_referenced` with the published referrers. Behaviour change: those prechecks now also run the store's translation-link and canonical-id checks, which the handler ran anyway.
  - **Approval prompts** name targets readably, from the dry run's planned entry (canonical ids): `venue → "Main hall" (entry_…, Places)`, `speakers: 2 items → 3 items (added "Ada Lovelace", Speaker; changed item 1: person → "Grace Hopper" (entry_…, People))`, quoted and truncated.
  - **New read-only tool `list_references`** (`content:read`) with `direction: "to"` (referrers, published first, with the members that show them) or `"from"` (the groups an entry names, its original's inherited ones included). 110 → 111 tools. The API's `GET …/entries/:entryId/references` and the tool share core-ts's new `listReferrers` (and `listReferenceTargets`, `referenceCard`).
  - **`list_entries`** returns each entry's `groupId`, the value a reference stores.
  - **Translation tools**: `get_translation_source` lists a localized repeater's text and rich-text sub-values by item path (`speakers/0/talk`) with the source's `sourceRev`; `save_translation` takes them back with that `sourceRev` (`conflict` when the source changed) and folds them into a copy of the source's list, keeping each item's other sub-values (core-ts `translatedItemValues`). Once the translation holds its own list for that repeater, item paths are refused and the list is sent whole; a whole list given together with item paths must have the source's length (`translation_shape_mismatch`, new code, 409 in the API). A path naming no such value is refused. Keys whose first part is not a repeater (`og/image`) stay plain keys.
  - **`normalizeEntryFields`** is exported from `@cloudhal/core-ts`: MCP's approval prompts read stored values through the markers exactly as the store does.
  - **`continueFieldOperation`** with `onInvalid: "clear"` reports the values it drops as cleared, without the stored request's `field_values_unconvertible` refusal.
  - **Removals during `rename_field`** over MCP: the old and the new key are one field; removing either removes both, so the writer's move cannot bring the value back, and setting one while removing the other is `invalid`.
  - **Operation tools** take step 4's inputs: `sub` (`rename_field`, `change_field_type`, `remove_field`), `collections`, `maxItems`, `subFields` and `itemLabel` on `change_field_type`, and `onInvalid: "clear"` on a continuation; results carry `unconvertible`.
  - **`defineTools({ referenceTypes })`** and `defaultToolList(referenceTypes)`: `createCloudhalMcpServer` passes whether its store has `fieldTypes`.
- 3678855: RFC-0045 rollout step 6a: reference and repeater fields in Studio's entry editor. The two types stay refused on every production write path until step 7 (`fields_unsupported`), so no production collection can define them yet and Studio looks unchanged there.
  
  - **New read-only route `GET /api/sites/:siteId/entries/groups?ids=a,b`** (`content:read`, in the playground's allow-list): each translation group's members in the site, any status, as `{groupId, id, title, collection, status, locale}` cards (core-ts `getGroupMembers` and `referenceCard`); a group with no member left answers `[]`. One to 100 well-formed group ids (the per-entry reference cap), 400 otherwise, 404 for an unknown site. Studio reads the chosen targets' titles and states through it.
  - **`fieldLabel`, `fieldHelp` and `optionLabel`** (`@cloudhal/core-ts/fields`) also take a repeater's sub-field definitions.
  - **Studio** (not published): the entry editor's reference fields (`ReferenceList` and `EntryPicker` over `GET …/entries/pick`), repeaters (`RepeaterField`, focus after add and remove, an undo toast, item errors by path), and a "Used by" card from `GET …/entries/:id/references`, with the new `@cloudhal/ui` blocks `FieldControl`, `RepeaterField`, `ReferenceList`, `EntryPicker` and `UsedByList`. They load with the lazy fields chunk; the initial bundle is unchanged.
- 4a5633d: RFC-0045 rollout step 7a: two fixes ahead of enabling reference and repeater fields. Both types stay refused on every production write path until step 7b; nothing changes for the nine existing types.
  
  - **core-ts (#215).** While a top-level conversion from references runs without a text ↔ reference path (reference (multiple) ↔ repeater, reference single ↔ multiple, a repeater converting away), a stored value still in the old shape that does not convert keeps its `entry_refs` rows through a person's unrelated write, such as a title edit. Before, the write dropped them, and the target's delete guard under-blocked. The writer holds the rows at the old type's paths, the same ones the import rebuild keeps (one helper, `oldShapePairs`), so the rows no longer depend on which touched the entry last.
  - **core-ts: held rows follow their holder's status.** A row a write holds (a value a running conversion did not accept, here or during a text ↔ reference conversion) kept the `source_status` of its last insert, so publishing the holder left the target deletable and unpublishing left it locked. The write now updates the held rows' `source_status` in the same batch, anchored on the entry's new hash.
  - **mcp-server, core-ts (#218).** Once a translation holds its own list for a localized repeater, `get_translation_source` returns the source's whole list for that key under `fields` (in the source's order, with every sub-value) instead of item paths, and names it in the new `wholeLists` output: send it back whole, translated. `save_translation` already refused item paths there (`translation_shape_mismatch`); its hint and the tool descriptions now say what to send. `save_translation` also checks a given `sourceRev` against whole repeater lists (`conflict` when the source moved on); without one they save as before. New core-ts export: `translationSourceValues`.
- Updated dependencies [3b8e846]
  - @cloudhal/core-contracts@0.9.0
  - @cloudhal/schedules@0.9.0
  - @cloudhal/storage@0.9.0

## 0.8.0

### Minor Changes

- dc519c0: The consumers of reference fields (RFC-0045 §2, rollout step 2b, #114). Both new field types stay refused on every write path in production, so none of this is reachable before rollout step 7. The shared suites run it through `SiteGraphStoreOptions.fieldTypes`.
  
  - **Assets inside repeater items.** `fieldAssetRefs` walks items and records `fields.<key>.<sub>` with each use's item path. `fieldAssetIssues` checks sub-field types (a PDF in an image sub-field is refused) and reports at every item that uses the file. Skips match issue paths by prefix, in the store and in the MCP precheck alike, so top-level behaviour is unchanged.
  - **Field-operation rewrites** write their entries' `entry_refs` rows. A rewrite that changes a reference value is guarded on its target, and every rewrite in a site with reference fields is guarded on the collection's definitions.
  - **Releases** no longer treat reference values as dependencies, so a referenced entry is neither locked nor required live.
  - **Language editions** (`forEdition`) keep only what the edition's own write accepts. A reference needs a member of its group in an allowed collection that meets the field's `where`. A single-target field keeps one id, and a multiple field keeps at most `maxItems`. An entry holds at most 100 references, and a repeater at most `maxItems` items. Values are read through a running rename's old key. Everything not carried, including repeater items left empty, is reported with its reason through `onDropped`. A re-save keeps the values the edition entry already holds, as its own write would.
  - **CLI.** `cloudhal import --dry-run` warns about references that will show nothing, and about originals relinked into another group.
  - **Cloudflare.** `siteFieldTypeSupport` reads the site Worker's `fields` feature. `FIELDS_FEATURE_VERSION` and `FIELDS_SUPPORTED` are exported from `@cloudhal/core-ts/fields`. Nothing passes them to a store before step 7.
  - **API.** `GET /sites/:siteId/entries/pick` is the entry picker. Its search folds case and diacritics on both sides with `foldName`, Turkish İ and ı included, and reads at most 1,000 entries per request. When that runs out before 20 matches, it answers `truncated: true` with a `cursor` to continue from. `GET /sites/:siteId/entries/:entryId/references` lists an entry's referrers, each with the language versions that show it. Both need `content:read`.
- d107895: Reference fields get their index and integrity rules (RFC-0045 §2, rollout step 2a, #114). Both new field types stay refused on every write path in production, so no reference value can exist yet; the store and the shared suites run them through `SiteGraphStoreOptions.fieldTypes` and `CopySiteOptions.fieldTypes`.
  
  - **Storage.** Migration `0033_entry_refs` adds `entry_refs`, one row per stored reference value, removed with its site.
  - **Store.** Entry writes keep the rows in their own batch and check their targets at batch time (`unknown_entry`, `reference_target_moved`). Deletes, moves and group changes are refused while a published entry shows a reference to the group's last usable member (`entry_referenced`, `reference_target_moved`, `field_operation_running`). Imports rebuild the rows beside a written node set. Field operations naming a reference or repeater field answer `field_operation_unsupported`. Definition changes that would strand values are refused (`field_key_in_use`, removed target collections or sub-fields, `multiple`).
  - **API and MCP.** The new refusals answer 409 or 422, with MCP hints.
  
  **Behaviour changes on existing sites** (RFC-0045 decision 3):
  
  - relinking a node that other nodes use as their translation group is refused (`translation_group_in_use`, 409);
  - `resolveFields` and the store read an original's non-localized values only when the original's own group is its id: a node relinked into another group lends them to nobody (OQ 14). The list-values fingerprint format moves to 2, so every listed collection's `entry_list_values` rebuild once (`lists.backfill`); listings scan until they are ready;
  - a change of `translation.group` alone gets the same source-group check as a source change, and a write joining a group checks that its node is still that group's original;
  - imports store node bodies in canonical form (the hash is unchanged);
  - deletes, moves and group changes of entries carry the collections anchor, and entry writes that change `fields` or `collection` carry the definitions anchor: a concurrent change of the collections' settings makes them answer 409, and a retry succeeds. The anchors compare the stored text read when the write is planned, so site rows stored with any key order work;
  - field operations that would turn a field into a reference or repeater answer `field_operation_unsupported` (409) instead of `fields_unsupported`.

### Patch Changes

- b6cf70f: The contract gains two field types for collections, `reference` and `repeater` (RFC-0045 §1, rollout step 1, #114). Every write path still refuses them, so existing sites behave exactly as before.
  
  - **Contract.** `FieldDefinition` gains `ReferenceField` and `RepeaterField`. A new `SubFieldDefinition` union holds a repeater's sub-fields: scalar values only, so a repeater cannot contain a repeater. `FieldMigration.fromType` gains both types, and `FieldMigration` gains an optional `sub`. There is no `schemaVersion` bump, and existing documents stay valid.
  - **The gate.** Until rollout step 7 enables them, a reference or repeater definition, or a migration marker that names one, is refused with `fields_unsupported`: API status 409, with an MCP hint. The refusal covers:
    - site creates and updates, so Studio, MCP and the API;
    - field operations;
    - every bundle `importSite` takes: import, pull, push, `cloudhal import --replace` and `--revert`, snapshot restores and edition copies.
  
    `checkBundle` gained `assertFieldTypes`. It checks the working site row, and `prepareImport` checks every snapshot site body the import writes once it has been verified (bodies the target already holds are its own), and refuses the types when no capability is given. A push answers `409 fields_unsupported` with its issues, not `400 bad_request`.
  - **Pure core** (`@cloudhal/core-ts/fields`), with no effect on stored data yet:
    - the definition rules: `reference_target_unknown`, `where`, `itemLabel`, and caps on sub-fields and leaves;
    - value checks for both types, the per-item `requiredToPublish`, and `too_many_references`;
    - `resolveFields` skips types it does not know;
    - `fieldsJsonSchema(…, { strict: true })` and `strictSchemaCost`;
    - `pickMember`, `referenceIssues`, and `FIELD_QUERY_OPS` and structured-data entries that make neither type listable or mappable.
  
    `FIELD_TYPES` keeps the nine enabled types (`EnabledFieldType`). `ALL_FIELD_TYPES` lists all eleven.
  - **MCP.** `update_collection`'s input now builds its `$defs` with `defsClosure` and offers only the enabled types. A test checks that every `$ref` in every tool's input and output schema resolves. Before this change, `pnpm gen` alone would have left the input pointing at `$defs` it did not carry.
  - **Fix, existing sites:** block props and typed-field objects no longer accept keys named after `Object.prototype` members (`constructor`, `toString`, `__proto__`, …) as known props. The props interpreter (`validateProps`) now checks and reads own keys only. Such keys are refused as unknown, and a prop the value leaves out is absent, not the prototype's function. `toLocaleString`, `isPrototypeOf` and `propertyIsEnumerable` join the reserved field keys, beside `toString`, `valueOf` and `hasOwnProperty`.
- Updated dependencies [b6cf70f]
- Updated dependencies [d107895]
  - @cloudhal/core-contracts@0.8.0
  - @cloudhal/storage@0.8.0
  - @cloudhal/schedules@0.8.0

## 0.7.3

### Patch Changes

- 5cb0a5d: `asset_refs` is scoped by site (RFC-0045 §2.5, rollout step 0), and an unchanged import no longer rebuilds it (#196).
  
  - An import, push or pull planned `unchanged` used to rebuild the site's `asset_refs` from rows read at plan time. An edit that committed in between could lose its new row, so the asset it started using could be deleted and showed as unused. The rebuild now runs only in a batch that also writes the node set.
  - The rebuild records only references to assets of the same site, and splits its `INSERT` so each statement stays below 90 KB (large sites could exceed D1's statement limit). Its statements count against the import's 1,000-statement cap.
  - Deleting an asset and the media library's "unused" filter look only at references from the asset's own site, so a foreign archive naming another site's asset no longer blocks its delete or hides it.
  - A publish that changes an asset now also purges the pages that show it through a typed `image` or `richText` field (RFC-0041), not only through covers, bodies and sections.
  - While a field rename runs, entries not rewritten yet still hold the old key. Both the rebuild and the purge planner now read those entries through the definition's `migration.fromKey`, as the renderer does. An archive exported mid-rename keeps those entries' rows, and an asset change purges their pages.
- @cloudhal/core-contracts@0.7.3
  - @cloudhal/schedules@0.7.3
  - @cloudhal/storage@0.7.3

## 0.7.2

### Patch Changes

- 060a9c8: A self-hosted site rebuilds itself on publish (#150). With `CLOUDHAL_SITE_BUILD=on`, which is the Docker image's default, `cloudhal studio` runs the image's `site-build` in a child process after every publish: a publish in Studio or through MCP, an approval, a rollback, or a release that goes live (at its time or through "Publish now"). It also runs it once at start.
  
  - **One build per burst.** A burst of publishes builds once (3 seconds after the last one, at most a minute after the first).
  - **One build at a time.** Studio's builds, a cron `site-build` and a hand-started one share one lock.
  - **Failures keep the last good site.** A failed build keeps the previous site and is tried again on the next publish.
  - **Bounded.** A build has a deadline (`CLOUDHAL_SITE_BUILD_TIMEOUT`, 30 minutes by default). Stopping Studio during a build ends it within 5 seconds, with everything it started, and records it as stopped.
  
  Every build is recorded in the site's Activity as "Build public site", with its duration, snapshot and output on failure. The site's overview shows a new "Public site build" card with the same details, and what visitors see now from `/data/site/current.json`, which `site-build` writes after each swap, so builds from cron or by hand show there too. The failure's output is shown only to roles with `audit:read`. `CLOUDHAL_SITE_BUILD=off` turns both off for sites built elsewhere, and a plain `cloudhal studio` keeps it off. For other integrations, `ScheduledTickOptions.onReleasePublished` (core-ts) reports releases that went live, `ReleaseServiceOptions.onReleasePublished` (and the API's `SchedulesDeps.onReleasePublished`) reports a release published now, `openLocalStore` takes `onPublished`, and `GET /api/sites/:id/site-build` reports the queue, the last build and what is served.
- @cloudhal/core-contracts@0.7.2
  - @cloudhal/schedules@0.7.2
  - @cloudhal/storage@0.7.2

## 0.7.1

### Patch Changes

- 24fe76b: Security fixes from the CodeQL backlog on `main`.
  
  - **Prototype pollution.** A2UI `updateDataModel` paths (`@cloudhal/core-ts/interop`) that name `__proto__`, `constructor` or `prototype` at any depth are now refused with an `InteropError` instead of being skipped, step into arrays by index only, and write own properties only; an input whose component id is one of those keys gets the data key `<id>-value`. Surface pointers the page writes through (an input's `value`/`checked`, a Scrolly's `step`, a Button action's `path`) may not name those keys (a `checkSurface` issue); read bindings still may. The Build eval's sample inputs never write through them, and `set_chrome` and `update_entry`'s `fields` merge patch refuse them as keys. `RESERVED_KEYS` and `isReservedKey` are new in `@cloudhal/core-ts/names`.
  - **Plain text from HTML.** `htmlText` (meta and feed descriptions, JSON-LD, table-of-contents labels) is plain text: `&lt;script&gt;` in markdown is the text `<script>`, as before, and every place it goes escapes it (now tested sink by sink). Tags are dropped with a linear scan, and entities are decoded once (`&amp;#60;` is the text `&#60;`, no longer `<`).
  - **Linear scans (AGENTS.md rule 13).** The svg sniff of uploads (exponential on `<!--` followed by many `--><!--`), the code-fence opener of surface bodies, the rich-text-to-text and text-to-rich-text field conversions, hostname normalization, the leading-H1 check of articles, the table of contents, the `::embed` check, the sender-address check (`isMailAddress`, new in `@cloudhal/api`; `MAIL_ADDRESS` in `@cloudhal/cloudflare/mail` is deprecated) and Studio's origin trim no longer backtrack. Each gives the old regex's answers; one intended difference: an svg comment ends at its first `-->`.
- @cloudhal/core-contracts@0.7.1
  - @cloudhal/schedules@0.7.1
  - @cloudhal/storage@0.7.1

## 0.7.0

### Patch Changes

- d363160: Remote MCP clients can now register themselves (RFC-0044 Phase 3a, ADR-0045). Clients that name an HTTPS Client ID Metadata Document as their `client_id` (Claude Code, Codex, VS Code) are accepted through `@better-auth/cimd`, fetched with the media import's SSRF-safe transport (pinned on Node, DoH-checked on Workers; https only, public addresses only, no redirects, 5 KB, 5 s). Clients without one (Cursor) use dynamic client registration at `/api/auth/oauth2/register`: public clients only, rate-limited per address and per day, capped at 5,000, and pruned by the scheduler after 30 unused days. Document clients are fetched at most hourly per client, with budgets in Cloudhal's own counters that never lock out stored clients, a cap of 5,000 that evicts unused clients (the well-known clients' hosts are exempt), pruning after three hours unused, and a failed refetch that refuses the client; migration `0032_oauth_client_kind_index` indexes them. Redirect URIs must be https, loopback http (any port) or a native app's private-use scheme (`cursor`, `vscode`, reverse-domain, `CLOUDHAL_MCP_REDIRECT_SCHEMES`), and the client host list applies at every authorization. With DCR off, the clients it registered earlier cannot start new authorizations. The consent screen shows client names plain and short, a document client's host first, and marks self-registered clients as unverified. `CLOUDHAL_MCP_CIMD=off`, `CLOUDHAL_MCP_DCR=off`, `CLOUDHAL_MCP_CLIENT_HOSTS` and `CLOUDHAL_MCP_REDIRECT_SCHEMES` control it on both runtimes, and the Docker compose file passes them through. The Phase 2 server-side test client (`OauthServer.createClient`) is removed. `set_embargo` through an OAuth connection now files the gate for a person's approval instead of leaving it unapplied, and the request is notified while it waits. `safeFetch` results carry the response headers.
- Updated dependencies [6057871]
- Updated dependencies [d363160]
  - @cloudhal/storage@0.7.0
  - @cloudhal/schedules@0.7.0
  - @cloudhal/core-contracts@0.7.0

## 0.6.5

### Patch Changes

- b0ebd95: Slug and name trims run in one linear pass instead of `/^-+|-+$/g` (CodeQL js/polynomial-redos, #168). This covers `slugify`, `foldName` and `slugifyFilename` in core-ts (the new `trimChar` is exported from `@cloudhal/core-ts/names`), heading ids in astro-renderer, and Studio's option, media and entry slugs. Results are unchanged. These trims were already linear in practice, because a run of other characters was collapsed to one `-` first. These inputs were quadratic and are linear now: analytics' `datasetName` on a long run of `_` inside a deployment name; json-render component keys in `fromJsonRender` (`./interop`); trailing whitespace in directive blocks and on comment lines; trailing `/` in request paths (the playground guard and route matching in api, analytics paths, the renderer's link localizing and redirect splats, the docs Worker). The new `trimEndChar` is exported from `@cloudhal/core-ts/names` too.
  
  Also in 0.6.3, with no changeset at the time (#161): Studio's "Not published" badges and its "unknown" scheduler state show their status dot again. They used a Badge variant without a dot colour and rendered no dot.
- c15218e: Second ReDoS sweep (#174). Input that made a regex backtrack is now handled in linear time; results are unchanged.
  
  - **Unauthenticated password-reset request.** `POST /api/password-reset/request` (and invite creation) checks the address length before anything else, and the address check no longer backtracks: `a@` followed by many dots used to cost seconds of CPU per request. Public token endpoints (`/api/password-reset/*`, invite acceptance) refuse a JSON body over 64 KiB with `413 payload_too_large`, whether or not it declares a `content-length`.
  - **core-ts.** Redirect path normalising and matching (on every site request): `normalisePath`, `joinTarget`, and `ancestorPaths`, which no longer lists ancestors that no redirect can match: those longer than a `from` may be (1024 code points) or holding `//`. Directive lines in search text keep their braces on one line, so a directive whose `{…}` spans a lone `\r` is no longer read as one. Search text built at publish time: fenced code, links, images and tags. SVG upload checks: CSS comments, `url(…)` references (about cubic on `url(` followed by spaces) and width/height lengths (new `css-scan.ts`).
  - **schedules.** The feed check's CDATA, element and `<enclosure>`/`<media:content>` url scans, and `urlPath`.
  - **agent-runtime.** SKILL.md frontmatter lines (a line of spaces was quadratic).
  - **Studio** (in `@cloudhal/cli`): the markdown body editor's trailing-newline trims.
- Updated dependencies [b0ebd95]
- Updated dependencies [c15218e]
  - @cloudhal/storage@0.6.5
  - @cloudhal/schedules@0.6.5
  - @cloudhal/core-contracts@0.6.5

## 0.6.4

### Patch Changes

- @cloudhal/core-contracts@0.6.4
  - @cloudhal/schedules@0.6.4
  - @cloudhal/storage@0.6.4

## 0.6.3

### Patch Changes

- @cloudhal/core-contracts@0.6.3
  - @cloudhal/schedules@0.6.3
  - @cloudhal/storage@0.6.3

## 0.6.2

### Patch Changes

- 7223152: `importSite` (behind `cloudhal pull`, the admin bundle route `cloudhal push` uses, and `cloudhal import`) now checks a bundle's project row before inserting it: it must be the site node's project (`projectId`), a valid Project, with its `id` and `rev` columns matching its body. Before, a bundle could plant any projects row.
- d91ef8f: Dependency patch updates (#115). `@cloudhal/api` depends on Better Auth 1.7.12 and on exactly the versions it uses itself: `@better-auth/core` and `@better-auth/api-key` 1.7.12, `@better-auth/utils` 0.5.0 and `better-call` 1.4.4. `@cloudhal/cloudflare` asks for zod ^4.6.7 (GHSA-mrhx-c7xc-m3w5 is fixed in 4.6.6). `@cloudhal/core-ts` and `@cloudhal/astro-renderer` use marked ^18.1.1. `@cloudhal/core-ts` and `@cloudhal/schedules` use temporal-polyfill 1.0.6. `@cloudhal/astro-renderer` uses vite ^8.3.5. The Studio shipped in `@cloudhal/cli` is built with React 19.3.1, TanStack Router 1.170.46 and TanStack Query 5.104.5. marked 18.1.1 splits a few unusual markdown inputs differently: a blockquote ends before an unquoted line that follows a heading, rule or HTML block, and indented HTML blocks interrupt a paragraph. A stored body like that keeps rendering and shows virtual block ids until its next write.
- f73d05a: RFC-0042 §4, #110: `queryContentEntries` (the API's `GET /entries?where=…`, Studio's lists, MCP `list_entries`) answers `where`, `orderBy`, status, locale, `limit` and `offset` in SQL from the new `entry_list_values` side table once a collection is ready, instead of reading and evaluating the whole collection; results are the shared evaluator's, which stays the fallback (term filters, collections not ready, operands SQL cannot compare exactly) and the oracle of a seeded property suite on SQLite, D1 and Durable Object SQLite. On the 10,000-entry benchmark the store path drops from 124 ms CPU / 10,001 rows (SQLite) and 176 ms / 10,003 rows read (D1) to 0.6 ms / 22 rows and 5.3 ms / 5,068 rows read; a page at offset 4,980 costs about the same as the first.
  
  The store keeps the table exact. Entry creates, updates, moves and deletes write an entry's rows (its `listFields` values as `resolveFields` reads them) in their own batch, and an original's write rewrites its same-site translations' rows; site writes and field operations that change a collection's list definitions reset its readiness in the same batch, and imports reset the site's. A race never refuses a write: it marks the collection not ready. New `rebuildListValues(sql, options)` is the resumable, budgeted backfill (guarded per chunk, safe to run concurrently; `budget.statements` bounds every statement it issues, `start` rotates where a run begins, `tidy` removes rows of unlisted collections); `updateSite`, finished field operations and `importSite` run it for what they reset, and `openLocalStore` runs it on open. A field operation's revert resets every listed collection whose values its restored bodies change. `deleteContentEntry` behaves as before.
  
  `revertTagsToTerms` now leaves an entry that was edited after the migration's before-snapshot (by a concurrent write, or before a resumed run) as it is and reports it in `edited`, instead of restoring its earlier fields, status or collection.
- f669266: `importSite`, used by `cloudhal pull`, by the admin bundle route `cloudhal push` uses, and by `cloudhal import`, now runs every check before it writes anything, the bootstrap conflict and the 1000-statement limit included, and plans the media ledger with them. A refused bundle leaves the target as it was; before, node bodies could land ahead of a conflict and snapshots ahead of the size limit. Only a storage failure can stop it between its writes, and importing the bundle again completes it. New checks, each before the first write:
  
  - Every node body the target lacks must be a valid contract document of the kind of each snapshot ref that points to it, with that ref's id and rev, of the bundle's site (precompiled validators). A body no snapshot references is refused. Before, a body was only checked against its hash, so a crafted bundle could put invalid content behind the published snapshot.
  - Node and snapshot ids may not belong to another site of the target, each appears once, and no two nodes share a kind and key or a translation group and locale (the node batch's unique keys).
  - Every takedown entry has its fields with their types (`reason`, `legal`, `by`, `at`).
  - The media ledger (`snapshot_blobs`) reads the target's own asset bodies, never the bundle's text for a body the target already holds.
  
  New `planImport(to, bundle, options)` returns what an import would change, without writing:
  
  - the nodes added, changed and removed;
  - the snapshots and node bodies to add;
  - whether the project row is new;
  - the listed media that are present, missing, of another size or taken down on the target;
  - the bundle's takedowns, those whose bytes the target holds (an import deletes them) and those its ledger does not hold yet.
  
  With `report: true` it returns a bootstrap conflict and missing media instead of throwing them. A node body that is not JSON is refused as `blob <hash> is not JSON` instead of with the parser's message.
- 786a455: New `restoreBundle(from, snapshot)`: a site bundle of one snapshot's nodes, rebuilt from the stored node bodies, for `importSite(…, { mode: "replace" })`, which checks it like any bundle. The site's working copy and published pointer become that snapshot's again (`cloudhal import --revert`, RFC-0039). Revs only move forward: a node the site holds at the snapshot's rev or a later one, with other content, comes back at the rev after its current one, so a Studio tab or agent still holding a rev that node had gets a conflict instead of saving over it; a node whose content already is the snapshot's is left as it is. It lists the media those nodes need and carries the store's takedowns among them, so taken-down content stays down; a missing node body, or one that is not the node its snapshot ref names, is refused before anything is written. `exportSite`'s output is unchanged.
- Updated dependencies [d91ef8f]
- Updated dependencies [970c8a1]
- Updated dependencies [6cb7945]
- Updated dependencies [8a30e30]
  - @cloudhal/schedules@0.6.2
  - @cloudhal/storage@0.6.2
  - @cloudhal/core-contracts@0.6.2

## 0.6.1

### Patch Changes

- 40dbfcb: Gaps an agent hit building a site through MCP:
  
  - **Section-only theme blocks in article bodies are refused.** A theme block type with `where: ["section"]` (say `link-cards`) has no component in an article, and drew "unknown component" there. `create_entry`/`update_entry` now refuse it inside a body ```` ```surface ```` fence (`invalid_surface`, with the component's path); primitives, built-in blocks and theme blocks that allow `body` stay. `get_catalog`'s "In article bodies" lists which blocks a body may use and which are page sections only.
  - **`list_entries` lists every collection by default**, not only `posts`: a site whose articles live in `blog` got `[]`. `where`/`orderBy` need the collection whose list fields they use; without one they are refused (`invalid_query` at `collection`) instead of ignored.
  - **`long-line` gives a text column one verdict.** It counted characters over a rounded line count, so how full a paragraph's last line was decided whether it passed, and identical paragraphs in one column disagreed. It now counts the characters on each rendered line, leaves each paragraph's last line out, and pools the paragraphs of one width and font: one example per column, with its width and how many paragraphs it holds.
  - **Blog starter:** a primary surface `Button` in an article body keeps its `on-brand` text; the body's link colour no longer applies to buttons (it failed contrast at 2.5:1 light, 1.3:1 dark).
- 028f396: A collection's template may now sit on top of a page at its prefix: `set_collection_permalink` with `posts` → `/blog/{slug}` no longer fails with `path_conflict` because a page lives at `/blog`. That page is the collection's index page (RFC-0038), so only pages strictly under the prefix conflict, in the template check, its SQL race guard (`noPageUnder`) and the reverse check on page writes. Studio's "Create listing page" now works for a collection with its own permalink too.
- @cloudhal/core-contracts@0.6.1
  - @cloudhal/schedules@0.6.1
  - @cloudhal/storage@0.6.1

## 0.6.0

### Minor Changes

- 321e8be: Collections stage 3 contract and pure core (RFC-0042 step 1, ADR-0044). `CollectionSettings` gains optional `listFields` (up to 4 field keys), `expiry` (`{ field, action: "unlist" | "hide", afterMinutes? }`) and `structuredData` (`{ type: "Event" | "JobPosting" | "Product" | "Recipe", properties }`, each property sourced by `kind`: `field`, `entry`, `site` or a plain-text `text` constant); `contentList` sections gain `where` (up to 4 `FieldCondition`s) and `orderBy` (`FieldOrder`), both new in `common.schema.json`. New `@cloudhal/core-ts/structured-data`: the closed preset table, `checkStructuredData` (save-time mapping check) and `structuredDataFor` (an entry's JSON-LD, none when a required value is missing, capped at 32 KB). `@cloudhal/core-ts/fields` adds the listing evaluator (`checkFieldQuery`, `parseFieldQuery`, `matchesFieldQuery`, `compareByField`) and the derived expiry gate (`fieldGateInstant`, `expiryInstant`, `effectiveUntil`, `dayStartIn`). Nothing reads them yet: no behaviour change.
- 3e93878: Collections stage 3 in the renderer (RFC-0042 step 3, ADR-0044). A collection's `expiry` gives every entry a derived gate (`min(availability.until, field date + grace)`; a date ends at the next day's start in the site's zone), applied by both published sources at render time: `unlist` keeps the entry's page but leaves `entries()`, `allEntries()`, term filters and archives, related posts, feeds, the sitemap, `llms.txt` and search (search rows' `gateUntil`); `hide` answers 404 like an expired `availability`. The gate index adds every derived instant and every value instant of date/datetime list fields, so the edge cache expires there without a purge; previews ignore derived gates and say "Ended on …". New theme APIs: `GraphSource.queryEntries` and `queryEntries(source, q)` (`./queries`) list a collection by its list fields (`where`, `orderBy`, `sort`, `filter`, `limit`, `offset`, `includeExpired`) with one evaluator on live and snapshot sources; `contentListEntries`; `GraphSource.routableEntries` (entries with a public URL, unlisted included); `withStructuredData` and `entryStructuredData` (`./seo`) replace the generic `BlogPosting` with the collection's JSON-LD preset when the entry has every required value. `ContentList.astro` honours `where`/`orderBy`, also for theme copies that pass a source's list. `entryHead` is unchanged, so old themes keep today's output; the blog starter calls `withStructuredData` and `contentListEntries`. The site Worker's `GET /__cloudhal/features` answers `{ "gates": 2 }`, and writers (store, API, MCP, bundle import) refuse a new or changed `expiry` with `409 gates_unsupported` until it does (`GateSupport.enforced(siteId, version)`, `EXPIRY_GATES_VERSION`). A live entry whose published change adds a derived gate or moves it earlier is never low risk in `auto` mode (`expiringEntries`, auto-check code `expires`, for publishes and releases). Sites without the new settings render as before.
- 90d0828: Collections stage 3 in the store and the API (RFC-0042 step 2, ADR-0044). `updateSite` checks the new collection settings when they change: `listFields` and `expiry.field` name fields of the collection (`unknown_field`), the expiry field is a date or datetime field (`invalid_expiry`), and a structured-data preset passes `checkStructuredData` (`structured_data_invalid`; warnings are not refused). Unlisting, dropping or retyping a list field, or dropping a select option, that `contentList` sections still filter or sort by is refused as `list_field_in_use` naming the pages, kept true by a guard on the site CAS. Page writes check changed `contentList` `where`/`orderBy` against the collection's list fields (`invalid_query`, with `sections/<i>/…` paths). Field operations follow: `rename_field` renames the field in `listFields`, `expiry`, structured-data sources and sections' queries in phase A's batch (and back on revert); `remove_field` refuses while any of them names the field; `change_field_type` refuses when the new type would break them. New `queryContentEntries` (and `applyFieldQuery`) filters and orders a collection's entries by list fields with the shared evaluator over resolved values. `GET /api/sites/:id/entries` takes `where` (JSON), `orderBy` (JSON), `limit` (1–100) and `cursor`; with `limit` it answers `{ entries, total, nextCursor? }`, without it the plain array as before. New error codes `invalid_query`, `structured_data_invalid`, `invalid_expiry` (422) and `list_field_in_use` (409). Sites without the new settings behave as before.

### Patch Changes

- 84c6d94: Typed fields follow-ups (RFC-0041). One asset check for field values, `fieldAssetIssues` in `@cloudhal/core-ts/media` (with `fieldAssetRefs` and `newFieldAssetRefs`), now used by both the store's entry write and MCP's `create_entry`/`update_entry` precheck; same codes and messages. Machine translation now follows §5: `get_translation_source` returns only the localized text and rich-text field values to translate (`fields`) and names the shared ones (`sharedFields`); `save_translation` takes translated `fields`, refuses shared ones in precheck with `field_not_localized` (paths in `details.issues`), and no longer copies the source's field values into a new translation in the same site. New helpers in `@cloudhal/core-ts/fields`: `localizedFieldValues`, `translatableFieldValues`, `sharedFieldKeys`, `sharedFieldIssues`. Studio's "write by hand" draft copies only localized field values.
- Updated dependencies [321e8be]
  - @cloudhal/core-contracts@0.6.0
  - @cloudhal/schedules@0.6.0
  - @cloudhal/storage@0.6.0

## 0.5.0

### Minor Changes

- 672b993: Typed custom fields, step 1 (RFC-0041 / ADR-0043). `Site.collections.<key>.fields` takes an ordered list of 1–30 field definitions in nine types (`text`, `richText`, `number`, `boolean`, `date`, `datetime`, `url`, `image`, `select`), discriminated by `type`, each with per-locale labels, `localized` and (except `boolean`) `requiredToPublish`. The new `@cloudhal/core-ts/fields` subpath (Worker-safe, eval-free) checks definitions (reserved keys, unique keys and options, 30 per collection, 200 per site, 256 KB of collection settings, the plain-edit guard), checks values through ADR-0030's `validateProps` (only changed values; unknown keys refused once a collection has definitions; 256 KB per entry), checks `requiredToPublish`, emits the JSON Schema agents receive (strict-mode safe), and resolves values across translations (`resolveFields`). Nothing reads it yet: the store, API, MCP, Studio and renderer adopt it in later steps, so nothing changes for existing sites.
- cc263c3: Typed custom fields, step 3 (RFC-0041 §6 / ADR-0043): field operations.
  
  - **`runFieldOperation` / `continueFieldOperation` / `revertFieldOperation` / `fieldOperationStatus`** in `@cloudhal/core-ts` run `rename_field`, `change_field_type`, `set_field_localized` and `remove_field`: a dry run (entries touched, values moved, converted, cleared, removed, unchanged and unconvertible, per locale, with samples), a `before …` snapshot whose id is the operation id, the new definition with its `migration` marker (phase A), entries rewritten in guarded batches of 200 that resume after an interruption (phase B), the marker dropped once nothing is pending (phase C) and an `after` snapshot. Only the draft graph changes. A type change follows a closed conversion table (`convertFieldValue`, exported from `@cloudhal/core-ts/fields`) and refuses values it cannot convert (`field_values_unconvertible`) unless `onInvalid: "clear"`. One operation per collection at a time (`operation_in_progress`). Reverting restores the earlier definition and the entries nobody edited since, and converts edited ones back.
  - **Readers stay consistent mid-run:** `resolveFields` converts values still in the old type, and a field being removed reads as gone; a person's entry write during an operation goes through the marker, so edits and the operation converge.
  - **Translations:** changing only non-localized field values of an original no longer marks its translations stale (their recorded source hash follows, in the same batch); operations keep fresh translations fresh.
  - **API:** `POST /api/sites/:id/collections/:key/fields/operations` (`dryRun`, `?continue=<id>`), `GET …/:operationId`, `POST …/:operationId/revert` (`site:settings` and `content:write`), and the same under `/api/admin` with the deployment token.
  - **CLI:** `cloudhal fields rename|retype|localize|remove|continue|revert [--dry-run] [--remote]`; the dry run also lists theme files that read the field directly.
- 92d3362: Typed custom fields, step 6 (RFC-0041 §9 / ADR-0043): renderer and themes. Additive only: `entry.fields` still means exactly what is stored, and themes copied before this release build and render as before (a frozen 0.4.0 theme joins the compat test).
  
  - **`GraphSource.entryFields(entry, options?)`** on live and snapshot sources (and `entryFields(source, entry, options?)` from `@cloudhal/astro-renderer/fields` for any source): an entry's typed fields as a theme draws them, by key in definition order. Values are resolved by the language rules (a translation's empty localized field reads the original's, `fromOriginal`; non-localized fields come from the translation group's original; language editions own their values), labelled in the page's language and made safe: rich text as HTML from the article body's markdown pipeline (raw HTML escaped, `safeHref` on links), URLs through `safeHref` (dropped when unsafe), images as `<img>` attributes with the asset's alt in the page's language, everything else as formatted text. Also `renderFields`, `hasShownFields`, and `resolveFields`, `formatFieldValue`, `fieldLabel`, `fieldHelp`, `optionLabel` re-exported.
  - **`formatFieldValue(value, def, { locale, defaultLocale?, timeZone?, words? })`** in `@cloudhal/core-ts/fields`: a value as plain text with `Intl` (numbers, dates that never shift a day, instants in their own zone, option labels as a list, yes/no words).
  - **`EntryFields.astro`** in `@cloudhal/astro-renderer/components`: a plain, unstyled `<dl class="ch-fields">` of the fields that have a value, with `data-field` / `data-type` hooks for themes; nothing at all when none has one.
  - **Blog starter:** articles of collections with fields show a "Details" list under the cover (English, Turkish and Japanese words). Entries of collections without definitions render byte for byte as before.
  - New guide: `docs/guides/fields.md` (defining fields in Studio, MCP, the API and the CLI; operations; languages; theme API; security).
- bd5af88: Typed custom fields, step 2 (RFC-0041 / ADR-0043): the store and the API enforce field definitions.
  
  - **Site writes** (`updateSite`, `createSite`, `PUT /api/sites/:id/collections/:key`, dry run included) check definitions: reserved (`field_key_reserved`) and duplicate keys or options, `minimum` above `maximum`, 30 fields per collection and 200 per site (`too_many_fields`), 256 KB of collection settings (`too_large`). A plain edit never loses a value: changing a field's `type`, `localized` or `multiple`, or dropping a key or a select option that an entry still holds, is refused with `409 field_change_needs_operation`, naming the field operation to use. Other site writes do not re-run the checks.
  - **Entry writes** check only the field values that changed: `422 invalid_fields`, `unknown_field` (a new key without a definition, once the collection has definitions; stored unknown keys are kept), `field_not_localized` (a translation's own copy of a non-localized value) and `required_field` (review or published without a `requiredToPublish` value; drafts save freely). `fields` is capped at 256 KB per entry in every collection when it changes (`too_large`). Image values must be image assets of the site, and image and rich-text asset references are recorded in `asset_refs` under `fields.<key>`, so a used file cannot be deleted. Every refusal lists its problems with paths in `details.issues` (`fields/startsAt/at`).
  - **API inputs** remove a key with `null` in a collection that has definitions. Collections without definitions keep `fields` as any JSON, exactly as before.
  - **Search**: `text` and `richText` fields marked `searchable` add their words to the entry's search text at the next publish (off by default; sites without searchable fields index byte for byte as before).
  - `refuseFieldIssues` and `fieldRefusalCode` are exported from `@cloudhal/core-ts/fields`.

### Patch Changes

- Updated dependencies [672b993]
  - @cloudhal/core-contracts@0.5.0
  - @cloudhal/schedules@0.5.0
  - @cloudhal/storage@0.5.0

## 0.4.0

### Minor Changes

- c287a09: First-class collections, step 1 (RFC-0040 / ADR-0042). `Site.collections.<key>` takes optional `labels` (singular and plural per locale), `icon`, `feed`, `sitemap` and `sort` next to `permalink`, with at most 50 collections per site. `SiteGraphStore.listCollections(siteId)` returns the registry: declared collections, those inferred from existing entries, and `posts`, with entry counts per status. The new `@cloudhal/core-ts/collections` subpath adds `collectionLabel` and `collectionSettings` for themes. Nothing changes for existing sites.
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
  - @cloudhal/core-contracts@0.4.0
  - @cloudhal/schedules@0.4.0
  - @cloudhal/storage@0.4.0

## 0.3.13

### Patch Changes

- 6a39c6d: Fix: sites whose theme was copied from the starter before 0.3.11 rendered empty pages (200 with no body). Their `EntryList` calls the renderer's old one-argument `entryPath(entry)` (and `.map(entryPath)`), which became `entryPath(site, entry)` in 0.3.11. `entryPath` accepts the old call again (deprecated; it ignores collection permalinks — pass the site to get them).
- @cloudhal/core-contracts@0.3.13
  - @cloudhal/schedules@0.3.13
  - @cloudhal/storage@0.3.13

## 0.3.12

### Patch Changes

- 84d1fc3: `@cloudhal/core-ts/locale-paths`: the locale URL helpers (`localeRouting`, `localizedPath`, `localeUrl`) move from the renderer into core-ts, browser-safe, with `itemUrl(site, origin, item)` for a page's or entry's public URL. `@cloudhal/astro-renderer/locales` re-exports them unchanged.
- @cloudhal/core-contracts@0.3.12
  - @cloudhal/schedules@0.3.12
  - @cloudhal/storage@0.3.12

## 0.3.11

### Patch Changes

- 55deb41: RFC-0038 step 1: `Site.collections.<key>.permalink` in the contracts (a template, `/blog/{slug}`; v1 is fixed segments plus `{slug}`), and `entryPath(site, entry)` / `entryAt(site, path)` in `@cloudhal/core-ts` (also `@cloudhal/core-ts/permalinks`). Every entry URL in the renderer, starter, API, MCP server, CLI and Studio now comes from them; with no `collections` set, every URL is the same as before. The renderer's one-argument `entryPath(entry)` is replaced by core's `entryPath(site, entry)` (re-exported from `@cloudhal/astro-renderer/routing`); themes pass the site, or `MediaContext.permalinks`.
- 2d0a257: Collection permalinks, step 2 (RFC-0038 §3–§4): changing a collection's permalink in a site update adds a prefix redirect from the old URL prefix to the new one, in every locale and in the same batch as the site update. A template may not overlap another collection, a taxonomy archive, a page or a reserved path (`path_conflict`/`reserved_path`), and pages and archives may not be created inside a configured prefix. The search index rewrites entry links on the next publish.
- 4cd475d: Collection permalinks, step 3 (RFC-0038 §5): Studio's Site settings has a Collections section, one row per collection with the URL prefix before `/{slug}` and a real entry's address; saving goes through the site update, which writes the permanent redirect, and a path conflict shows on the row. The new MCP tool `set_collection_permalink` (`site:write`) moves a collection's URLs and always waits for a person, in every mode, with a prompt listing the old and new template, example entries' old and new URLs and the redirect; `dryRun: true` returns that plan without changing anything, and overlaps are refused before anyone is asked. `get_site` documents `collections`. `SiteGraphStore.updateSite(site, { dryRun: true })` runs every check without writing. A menu item for a collection links to a published page at the collection's permalink prefix when there is one, before the page that lists the collection. The blog starter's README describes collection permalinks. Only someone who may change site settings (`site:settings`) approves it: tool policies take a new `approverScopes`.
- Updated dependencies [55deb41]
  - @cloudhal/core-contracts@0.3.11
  - @cloudhal/schedules@0.3.11
  - @cloudhal/storage@0.3.11

## 0.3.10

### Patch Changes

- @cloudhal/core-contracts@0.3.10
  - @cloudhal/schedules@0.3.10
  - @cloudhal/storage@0.3.10

## 0.3.9

### Patch Changes

- @cloudhal/core-contracts@0.3.9
  - @cloudhal/schedules@0.3.9
  - @cloudhal/storage@0.3.9

## 0.3.8

### Patch Changes

- @cloudhal/core-contracts@0.3.8
  - @cloudhal/schedules@0.3.8
  - @cloudhal/storage@0.3.8

## 0.3.7

### Patch Changes

- @cloudhal/core-contracts@0.3.7
  - @cloudhal/schedules@0.3.7
  - @cloudhal/storage@0.3.7

## 0.3.6

### Patch Changes

- @cloudhal/core-contracts@0.3.6
  - @cloudhal/schedules@0.3.6
  - @cloudhal/storage@0.3.6

## 0.3.5

### Patch Changes

- @cloudhal/core-contracts@0.3.5
  - @cloudhal/schedules@0.3.5
  - @cloudhal/storage@0.3.5

## 0.3.4

### Patch Changes

- @cloudhal/core-contracts@0.3.4
  - @cloudhal/schedules@0.3.4
  - @cloudhal/storage@0.3.4

## 0.3.3

### Patch Changes

- @cloudhal/core-contracts@0.3.3
  - @cloudhal/schedules@0.3.3
  - @cloudhal/storage@0.3.3

## 0.3.2

### Patch Changes

- @cloudhal/core-contracts@0.3.2
  - @cloudhal/schedules@0.3.2
  - @cloudhal/storage@0.3.2

## 0.3.1

### Patch Changes

- Updated dependencies [4a46df0]
  - @cloudhal/storage@0.3.1
  - @cloudhal/schedules@0.3.1
  - @cloudhal/core-contracts@0.3.1

## 0.3.0

### Patch Changes

- Updated dependencies [c70d3fa]
  - @cloudhal/storage@0.3.0
  - @cloudhal/schedules@0.3.0
  - @cloudhal/core-contracts@0.3.0

## 0.2.0

### Minor Changes

- 6612f2c: `cloudhal deploy` runs in Cloudflare Workers Builds (`WORKERS_CI=1`), so a Deploy to Cloudflare button can set up a whole installation (docs/guides/deploy-button.md). Names come from the committed `wrangler.jsonc`, and a database id there is used without any D1 call. The starter site is seeded under `cloudhal.json`'s `siteId` when the checkout has none. Secrets stay on the Workers: only missing ones are generated, and the deployment token is new on every build. The setup link is never printed; the first build explains how the owner sets their own setup token. `seedStarterSite` takes an optional `siteId`.
- 82fa917: Four surface gaps found while building interactive articles (RFC-0022, after 22e).
  - **Computed comparisons:** a `visible` condition or `if`'s `cond` takes a call as an operand, e.g. `{"lt": [{"call": "calculate", …}, {"call": "calculate", …}]}`, within the same nesting and call limits. `evaluateCondition` takes an optional `ResolveContext`.
  - **`Toggle` label:** a labelled Toggle shows its label as a `<legend>`, as RadioGroup does.
  - **`Table` columns:** `hideOnPhone: true` keeps a column (never the first) out of the phone card.
  - **`formatNumber`:** `minDigits` keeps trailing zeros (9.60).
  - **Runtime:** it is now `surface.11.js`; the earlier names keep working.

### Patch Changes

- @cloudhal/core-contracts@0.2.0
  - @cloudhal/schedules@0.2.0
  - @cloudhal/storage@0.2.0

## 0.1.1

### Patch Changes

- @cloudhal/core-contracts@0.1.1
  - @cloudhal/schedules@0.1.1
  - @cloudhal/storage@0.1.1

## 0.1.0

Initial public release. See the [README](https://github.com/cloudhal-dev/cloudhal#readme) and the [docs](https://github.com/cloudhal-dev/cloudhal/tree/main/docs).
