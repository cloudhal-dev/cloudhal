# @cloudhal/astro-renderer

## 0.21.1

### Patch Changes

- dfaa3c2: Article dates show the day in the site's time zone (Site settings), and in UTC when none is set. They showed the day of the machine that rendered the page: a post published late in the evening could read November 24 on the live site and November 25 from `cloudhal build`. On a live site with a time zone, dates of posts published near midnight can move by a day.
  
  New for themes: `formatEntryDate(iso, locale, media?.timeZone)` in `@cloudhal/astro-renderer/kit`. An existing site keeps its own `Article.astro`, `EntryList.astro` and `Search.astro` until it takes the new ones (`cloudhal upgrade --files`) or replaces `toLocaleDateString` there by hand; `Search.astro` reads the zone from `view?.media.timeZone`. A site with its own `src/pages/[...path].astro` also sets `timeZone: site.timeZone` in the `MediaContext` it builds there, and passes `media` to its `Search`.
- 3de0bd3: A surface's entry cards show the same day as the article. In a surface's `$source: "entries"` data, `published` is now the day in the site's time zone (`2026-11-25`) instead of the full UTC time, so `formatDate`, Table and Timeline print the site's day on the server and in the browser. A surface that printed the time of day from `published` no longer can.
- @cloudhal/analytics@0.21.1
  - @cloudhal/comments@0.21.1
  - @cloudhal/core-contracts@0.21.1
  - @cloudhal/core-ts@0.21.1
  - @cloudhal/forms@0.21.1
  - @cloudhal/storage@0.21.1

## 0.21.0

### Patch Changes

- 3508af7: Sites on Astro 7.5.3 and later have their styles again. New projects opened without the CSS for the header, footer, menu and search, in `cloudhal dev` and when deployed (#1009).
- Updated dependencies [62fe0b4]
  - @cloudhal/storage@0.21.0
  - @cloudhal/core-ts@0.21.0
  - @cloudhal/analytics@0.21.0
  - @cloudhal/comments@0.21.0
  - @cloudhal/forms@0.21.0
  - @cloudhal/core-contracts@0.21.0

## 0.20.0

### Patch Changes

- 2bda914: Callouts and field errors are readable in the dark scheme. A callout had a fixed light background under light text (1.1:1); its tone is now a tint over the page's own colour, and error text follows the scheme. New projects also get readable corrections and search highlights. A project with its own copy of `blocks.css`, `article.css` or `search.css` keeps its copy: change `bg-sky-50` to `bg-sky-500/10` there, and the other tones the same way.
- 06da2bc: Updating Cloudhal no longer installs a second Vite beside Astro's. The package now accepts every Vite that Astro 7.4 and later accept, instead of only the version Cloudhal itself is tested with (#977). A project that already has two keeps them until its lockfile is updated, for example with `pnpm update vite --depth 99`.
- Updated dependencies [b8a2a91]
- Updated dependencies [68dae03]
- Updated dependencies [5acf666]
- Updated dependencies [7914191]
  - @cloudhal/storage@0.20.0
  - @cloudhal/core-ts@0.20.0
  - @cloudhal/analytics@0.20.0
  - @cloudhal/comments@0.20.0
  - @cloudhal/forms@0.20.0
  - @cloudhal/core-contracts@0.20.0

## 0.19.0

### Minor Changes

- 1596cd5: A project can build its site Worker with `@astrojs/cloudflare` 15 (RFC-0062 phase 2, #916). `cloudhal deploy` writes the `cloudflare.config.ts` that adapter 15 needs, removes it when the build ends, and deploys the result with Wrangler as before, with the same bindings, domains and settings. If the project has a `cloudflare.config.ts` of its own, the deploy stops and leaves the file alone. The peer range of `@cloudhal/astro-renderer` is now `^14.3.0 || ^15.0.0`.
  
  Nothing changes on adapter 14, which new projects still get. `cloudhal upgrade` sets the starter's version, so it moves a project that chose 15 back to 14.

### Patch Changes

- f3437bd: Dependencies with security fixes: parse5 8.1.1 (a denial of service through malformed surrogate pairs, high severity) and hono 4.13.26 or later (path confusion in the AWS Lambda adapters, which Cloudhal does not use). Better Auth moves to 1.7.31.
- 49c355e: Opt-in snapshot squash (RFC-0059 §4.4, #677): `Site.history.squash` (`{ "after": "P30D" }`, off by default) folds the automatic snapshots of an agent's session or run into its last one once they are older than `after`. Folded snapshots keep their header, with `squashedInto`; snapshots that were published, named, or taken by a person, and any an approval or a release names, are never folded. Only a person with `site:settings` can set it: MCP tools, imports and pushes leave a site's own setting alone. The `snapshots.squash` job runs on the admin Worker, on self-host and in `cloudhal studio`. Migration `0053_snapshot_squash`. Snapshots from before this version are never folded, because nothing recorded whether they had been live.
  
  A folded snapshot is still listed, with `squashedInto`. Whatever needs its content (publish, diff, refs, a preview link, MCP's `diff_snapshots` and `diff_node`) answers `snapshot_squashed` (409) and names the snapshot it went into. A rollback to one does too, until the call confirms that id: `{ "confirmSquashedInto": "snap_…" }` on `POST …/snapshots/:id/rollback`, or the same input on MCP's `rollback` (refused for a snapshot that was not folded). Exports leave folded snapshots out, in both bundle formats, and keep the parent chain whole.
- b202344: Mail from a sender without a name arrives on Cloudflare again (#957). Email Service refuses an address object that has no name, so reader form posts to a mailbox and newsletter confirmations were never sent there, and Studio's invites and reset links were not when `mail.fromName` was unset. The address is now passed as plain text. Self-host (SMTP) was not affected.
- Updated dependencies [8904881]
- Updated dependencies [19e1bb5]
- Updated dependencies [7c17561]
- Updated dependencies [5b4148c]
- Updated dependencies [7c40a2d]
- Updated dependencies [2fa0865]
- Updated dependencies [a4b117f]
- Updated dependencies [3ef174e]
- Updated dependencies [006d13c]
- Updated dependencies [a626588]
- Updated dependencies [913bdda]
- Updated dependencies [8c0478d]
- Updated dependencies [49c355e]
- Updated dependencies [0be1683]
- Updated dependencies [b202344]
- Updated dependencies [d8e7faa]
- Updated dependencies [dbe8295]
- Updated dependencies [0cb93b7]
- Updated dependencies [0d396f7]
- Updated dependencies [99e818d]
- Updated dependencies [ba03d93]
  - @cloudhal/core-ts@0.19.0
  - @cloudhal/comments@0.19.0
  - @cloudhal/storage@0.19.0
  - @cloudhal/core-contracts@0.19.0
  - @cloudhal/forms@0.19.0
  - @cloudhal/analytics@0.19.0

## 0.18.0

### Minor Changes

- bddd5db: #826: kit-mode sites no longer allow inline `<style>` elements. Kit mode is a project with `cloudhal({ kit })`.
  
  The site policy (`SITE_CSP`) changes from `style-src 'self' 'unsafe-inline'` to `style-src 'self'; style-src-attr 'unsafe-inline'`. `style=` attributes are still allowed.
  
  - **Design settings move to a file.** The site's design settings are served as `/_cloudhal/theme.<hash>.css`, from a route kit mode injects. `KitLayout` links this file instead of drawing an inline `<style>`. The file is immutable under its own name. A name from before a settings change still returns the current CSS, which is not cached. Previews get their draft settings: the Site Worker carries the preview token on the link.
  - **Comment CSS moves to `platform.css`.** The comment section's functional rules (outcome notes, honeypot, live region) are now in `platform.css`. Before, they were an inline `<style>`. Old theme copies get the same rules from `platform.css` as before, so they look the same.
  - **Astro inlines no stylesheets in kit mode.** It builds with `inlineStylesheets: "never"`.
  - **Theme hooks lose `<style>` elements.** A theme's `head` or `bodyEnd` hook has its `<style>` elements left out, with a warning, as inline scripts already were.
  - **Inline styles are still allowed in these places:**
    - projects outside kit mode, whose own layouts may still inline the design settings (the Site Worker and a static build's `_headers`);
    - a theme's status page document;
    - `cloudhal dev`'s report-only policy, because Vite serves stylesheets as `<style>`.
  
  In kit mode, Astro's `transition:*` directives and `client:*` islands emit inline style or script, which the site CSP blocks. Use `@view-transition` and `view-transition-name` in CSS instead.
  
  URL checks now share one rule. The interaction runtime's navigate action checks its URL with the same steps as the renderer's `safeHref`. That code ships as `surface.16.js`, and older names still serve it. The chrome's `safeHref` (`./kit-layout`) uses the same check, returning `#` where it refuses. It now refuses a protocol-relative `/\host` and accepts phone links and relative URLs.
  
  `@cloudhal/core-ts`: `RUNTIME_MODULES` lists `surface.16.js`, with `surface.15.js` as an alias.

### Patch Changes

- Updated dependencies [96c0a75]
- Updated dependencies [2dc60bb]
- Updated dependencies [8825395]
- Updated dependencies [bddd5db]
- Updated dependencies [b7eb589]
- Updated dependencies [269f255]
  - @cloudhal/core-ts@0.18.0
  - @cloudhal/storage@0.18.0
  - @cloudhal/comments@0.18.0
  - @cloudhal/forms@0.18.0
  - @cloudhal/analytics@0.18.0
  - @cloudhal/core-contracts@0.18.0

## 0.17.0

### Minor Changes

- 78ef26c: The renderer reads node bodies by the site key as well as the global key (RFC-0059 3a-B1b, #775). Lazy entry bodies, query upgrades and the site node now read through `readNodeBody` in `BODY_KEY_ORDER`, the same as every other reader since #774. `readBodies` and `fullEntries` take a required `siteId`. Bodies are still written to the global key, and reads still try it first, so a read costs one blob call as before.

### Patch Changes

- Updated dependencies [adf4ea9]
- Updated dependencies [7deb121]
- Updated dependencies [22373dd]
- Updated dependencies [78ef26c]
- Updated dependencies [5d39ee3]
- Updated dependencies [caf59e1]
  - @cloudhal/core-contracts@0.17.0
  - @cloudhal/core-ts@0.17.0
  - @cloudhal/storage@0.17.0
  - @cloudhal/analytics@0.17.0
  - @cloudhal/comments@0.17.0
  - @cloudhal/forms@0.17.0

## 0.16.0

### Minor Changes

- 7e5ee0a: Index packs and entry bodies by hash (RFC-0059 phase 2b, #675). A site whose loaded bodies pass 8 MB (`LAZY_BODY_BYTES`) is served lazily: the snapshot source loads index packs (`index/<siteId>/<packId>.json`, grouped like render packs, with their own Gᵢ in `groups.json`'s `index: {g, bytes}`) holding pages, menus, assets and the other small nodes in full and every entry as an `EntryRecord` (§3's fields always kept, other values up to 200 bytes, about 4 KiB at most, reading minutes and asset refs), and reads an entry's body by hash only for its page, the feeds and queries on fields a record left out (`entryBodies`, `IndexFieldMissingError`, `needsPerson: "index_field_missing"` past 200 reads or 16 MiB). Bodies go through the isolate's one 16 MiB cache, shared with packs and dropped first, and the edge Cache API (at most 2 calls a request). A publish writes index packs past 6 MB (`writePublishPacks`), a missing group is rebuilt from the render packs and written back after the load, and deleting a site deletes `index/<siteId>/`. A source now opens from the snapshot's header and leaves instead of the whole snapshot, resolving loads no bodies, and `search.json` and the locale links read the site node alone (`siteOnly`). `entryReadingMinutes` reads a record's minutes; the starter's `EntryList` uses it. `CLOUDHAL_LAZY_BODIES=always` forces lazy mode in `cloudhal dev` and on the Site Worker.
  
  **Theme authors:** on sites past the lazy threshold `entry.body` is not loaded in listings; use `entryReadingMinutes` for reading time on list cards. A theme that counts words in `entry.body` there shows 1 minute. Entry pages and feeds still get the full body. Check a theme with `CLOUDHAL_LAZY_BODIES=always cloudhal dev`.
- be12c6d: Index scopes per locale (RFC-0059 2b follow-up, #762). A publish past 6 MB now cuts a lazy site's index into scopes: `base` (pages, menus, assets and the other small nodes), `routes` (one row per entry: id, locale, collection, slug, status, translation group, gates and asset refs, plus each translation group's members), one scope per locale with that locale's entry records (unchanged) and the derived gates the writer computed, and on a site with more than one locale a `links` scope (each default-locale entry by its path, with its versions in the other locales, in small groups of about 16 KB). A root pack per snapshot names the site, each scope's packs, the snapshot's coming gate instants and its asset gates; `packsNamedBy(rootPack)` returns the pack keys a root names, for the retention sweep. `groups.json`'s `index` keeps 2b's `{g, bytes}` beside each scope's cut (`index.base`, `index.routes`, `index.links`, `index.locales`).
  
  A page loads `base` and its own locale. A translation's derived expiry comes with its record, so a page never reads its originals' locale. Hreflang alternates, entries by id and a menu's links into another locale read one `routes` group each, and a page in another locale reads the `links` groups of the paths it links to (`linkLocalizer`'s new `prepare`, awaited by the locale middleware and the search route through `localizeLinksAsync`). The sitemap and reference conversions read every locale. Each locale's parsed view, and each parsed `routes` and `links` pack, is an entry of the isolate's one 16 MiB cache counted at its estimated heap size (`heapBytes`, `sampledHeapBytes`), so an isolate serving every locale stays bounded; records share the short values they repeat (site id, author, term ids). One edit writes `base`, the root and one group of the edited entry's locale; an original's new date also rewrites its translations' locale groups. A pointer without scope cuts still reads 2b's `v: 1` packs; the next publish past 6 MB writes the scopes, and a missing scope pack is rebuilt from the render packs and written back. New: `ScopedIndex`, `writeScopedIndex`, `packsNamedBy`, `EntryRoute`, `LinkTarget`, `viewCacheKey`, `parsedCacheKey`, `heapBytes`, `sampledHeapBytes`, and the optional `GraphSource.translationGroup` and `localizedLinks`.
- 829da91: Render packs (RFC-0059 2a, #674). `SnapshotSource` loads a snapshot's bodies from its pack groups through the isolate's pack cache, within the load budget, so a render after an edit fetches only the changed groups. A group whose pack is missing is read node by node, and `persistBundle` then writes only the missing packs. Rows without a tree keep reading their old bundle, else node by node. The loaded kinds moved to `@cloudhal/core-ts`'s `PACK_KINDS`.

### Patch Changes

- Updated dependencies [ae4d57b]
- Updated dependencies [5fcb093]
- Updated dependencies [568aa3c]
- Updated dependencies [7e5ee0a]
- Updated dependencies [be12c6d]
- Updated dependencies [6d6d981]
- Updated dependencies [39578f5]
- Updated dependencies [7fe4d90]
- Updated dependencies [70dee03]
- Updated dependencies [829da91]
- Updated dependencies [b5d00ff]
- Updated dependencies [4f9e1dc]
- Updated dependencies [3229fd7]
- Updated dependencies [12b6d85]
- Updated dependencies [9089594]
- Updated dependencies [eb54d35]
- Updated dependencies [8caf1b9]
- Updated dependencies [2321644]
  - @cloudhal/core-ts@0.16.0
  - @cloudhal/storage@0.16.0
  - @cloudhal/comments@0.16.0
  - @cloudhal/forms@0.16.0
  - @cloudhal/analytics@0.16.0
  - @cloudhal/core-contracts@0.16.0

## 0.15.0

### Patch Changes

- Updated dependencies [f9e2b98]
- Updated dependencies [c5adfb1]
- Updated dependencies [84c1d08]
- Updated dependencies [ad4e395]
- Updated dependencies [b1cef23]
- Updated dependencies [4dedce6]
- Updated dependencies [71e5c84]
- Updated dependencies [8ac9694]
- Updated dependencies [e3b28af]
  - @cloudhal/core-ts@0.15.0
  - @cloudhal/core-contracts@0.15.0
  - @cloudhal/storage@0.15.0
  - @cloudhal/comments@0.15.0
  - @cloudhal/forms@0.15.0
  - @cloudhal/analytics@0.15.0

## 0.14.0

### Minor Changes

- 18de2cc: One trail per route and the Breadcrumb primitive (RFC-0055 P5c, catalog 1.2).
  - `routeTrail` (`view/trail.ts`) builds every route's trail once: a page's is home, the published pages above it in its locale, then the page; an entry's is home, its section's terms, then the entry; an archive's is home, the term's ancestors, then the term. `ThemeView.trail` and `MediaContext.trail` carry it, and the head's `BreadcrumbList` is built from it, so the visible and structured trails can't disagree. JSON-LD keeps the site's name for home; the page shows the new kit word `breadcrumbHome`.
  - `Breadcrumb` (`items`: 1–5 `{ label, href }` site paths, `separator` chevron|slash; `experimental`) draws the page's trail; with `items`, home, the items and the page, and the page's `BreadcrumbList` follows them. One per page, page surfaces only (refused in article bodies). The new prop format `path` takes site paths only (`/docs`, never `//`), `isSitePath` in `@cloudhal/core-ts/blocks`.
  - `defineTheme({ breadcrumbs: { pages: true } })` adds the breadcrumbs part to pages whose trail has three steps or more (and no Breadcrumb of their own); entries keep theirs. The starter opts in. `KitBreadcrumb.astro` draws the part for a theme without a `breadcrumbs` template. Kit strings `breadcrumb` and `breadcrumbHome` in every language; the starter's own `breadcrumb` word goes. Separators are CSS, so screen readers never read them, and the chevron turns in RTL.
- e91447a: Reader forms as browser-agent tools (RFC-0056 phase B). A browser with WebMCP lists a published Form as a tool that the reader's agent can fill. The reader still reviews the form and sends it.
  
  - **The setting.** `Site.agents.webmcp` (new, optional). New sites (`seedStarterSite`, language editions) are created with it on. Existing sites have no setting and follow the deployment's default, `cloudhal.json` `agents.webmcp` (written on the site Worker as `CLOUDHAL_WEBMCP`; absent means off). A site's own setting wins, and it takes effect at the next publish. Previews never offer tools.
  - **Headers.** A published page of a site with the setting on sends `Permissions-Policy: tools=(self)` (the view marks it with the internal `x-cloudhal-tools`, which `addToolsPolicy` turns into the policy and removes). Previews, unpublished pages and status pages keep `tools=()`.
  - **The attributes.** With the setting on and forms taking posts, a Form draws `toolname` (its component id, unique on the page, at most 30 characters), `tooldescription` (its first Heading, a platform sentence for its purpose naming the site, and that the reader sends it; at most 500) and, on each field, `toolparamdescription` (help, else label; at most 150). `toolautosubmit` is platform-decided (`formAutoSubmits` in `@cloudhal/core-ts/surfaces`): never with a consent box, a personal-data field or a `redirect`, and for none of RFC-0053's purposes. Without the setting the markup is unchanged.
  - **The trap.** A Form's `website` trap is now drawn after the `<form>` (`data-ch-trap-for`), so it is never one of the form's controls or a tool parameter. The form module adds it to a post only after trusted input in the form.
  - **`form.2.js`.** The form module sends `_agent: "1"` for a submit a browser agent invoked (`SubmitEvent.agentInvoked`), `_consent: "1"` for a ticked consent box (`input[data-ch-consent]`, never named), and answers the agent through `respondWith` with the outcome (`sent`, `error`, `busy`), the page's own note and, for field problems, the field names. It never returns a submitted value. `form.1.js` serves the new code.
  - **The endpoint.** `_agent` is an envelope key, and a post with `_agent=1` is delivered with the label `agent`. `FormSubmission.labels` gains `agent` (at most 3 labels). A body may hold 38 keys (30 fields and every envelope key).
  - **Catalog.** Inside a Form a field's help is at most 150 characters (the agent's budget). The `forms` prompt topic and the Form's docs say it is also a browser-agent tool.
- 938f4ea: A read-only site search tool for the reader's browser agent (RFC-0056 phase C, `search_site`).
  
  - **`agent-tools.1.js`.** A new first-party runtime module (built from `runtime-src/agent-tools.ts`, ≤ 1.5 KB gzipped). It does nothing unless `'modelContext' in document`. Then it registers `search_site` with `document.modelContext.registerTool(tool, { signal })`: same-origin only (no `exposedTo`), `readOnlyHint` and `untrustedContentHint`. The input is `query` (≤ 200 characters), `kind` (`page`, `article`, `term`, `author`) and `page` (1–50), checked by the module itself. It asks the page's locale's `search.json` on the same origin (no redirects followed) and answers `{ total, hits: [{ title, href, kind, snippet }] }`: plain-text snippets, 1,500 characters in all, and only same-origin links. A `429` answers `{ error: "busy", retryAfter }` from `Retry-After`; other failures answer `unavailable` or `invalid_input` and never throw.
  - **Where it loads.** `KitLayout` draws `<script type="module" src="/_cloudhal/agent-tools.1.js" data-ch-agent-tools data-endpoint="…">` from the new `agentTools` layout prop, only on a published page whose site has `agents.webmcp` on (the same decision as `tools=(self)`) and whose search answers (the same test as the search form and the `SearchAction`). Never on previews or status pages. No inline script, no CSP change.
  - **Registry.** The module is in the runtime-module lock, the registry and core-ts's `RUNTIME_MODULES` (the runtime golden gains `agent-tools` at the next release).
- 42d536f: Browser-agent readiness on sites (RFC-0056 phase A, ADR-0058).
  - Every visitor HTML response, preview and status page now sends `Permissions-Policy: tools=()` (`csp.ts`'s `TOOLS_POLICY`, `withToolsPolicy`, `addToolsPolicy`), added to a policy a route already set rather than sent twice; static builds write it into `_headers`. No page offers WebMCP tools yet; browsers without WebMCP skip the feature with a console warning.
  - The comment and report forms' `website` honeypot moves out of the `<form>` into a sibling (`data-hp-for`), still `aria-hidden` and out of the tab order. The comments module joins it to its form (`form` attribute) after the first trusted input event there, so a plain post or a browser agent filling the form's named controls never carries it. A post without it is treated as before; a filled one is still dropped.
  - The kit head links the locale's `llms.txt` (`<link rel="alternate" type="text/plain">`, `HeadMeta.llms`) only when kit mode serves it, and the home page's WebSite JSON-LD gains a `SearchAction` (`/search?q={search_term_string}`) only when site search answers.
  - `render_page` gains the `agent` check group (`RENDER_CHECK_GROUPS`, each such check marked `group: "agent"`): `agent-name` (links, buttons and widgets without an accessible name), `agent-autocomplete` (values outside HTML's autofill grammar), `agent-occluded` (a control covered at its centre point), `agent-cls` (layout shift above 0.1 before the page settled) and `agent-tool-form` (a `<form toolname>` with a bad or duplicate name, no `tooldescription`, fields without `toolparamdescription`, text over Chrome's budgets, or `toolautosubmit` on a form that asks for personal data or consent). They are warnings; the Chrome tier runs them on the gallery as failures.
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
- 740ddf3: CheckboxGroup, in local mode (RFC-0053 P6b-2, stage A; catalog 1.2, experimental).
  - **CheckboxGroup.** A fieldset of 2–12 native checkboxes under a legend. The values of the ticked options are written as a list to the path `value` is bound to, in the options' order. Props: `minItems`, `maxItems`, `help`, `invalid` and `error`. Once `maxItems` boxes are ticked, the others are disabled. A check refuses repeated option values and counts that don't fit (`minItems` ≤ `maxItems` ≤ the number of options).
  - **`surface.15.js`** (`surface.14.js` stays an alias) ticks each box from the bound list and writes the list when the reader ticks one.
  - The field is a `FORM_CONTROLS` member, the `forms` and `inputs` prompt topics name it, and the platform CSS styles it by `data-slot` only.
- bd85cec: RFC-0052 P1b: every surface primitive renders through `defineRenderer`, and each part it writes carries `data-slot="<slot>"` or `"<slot>-<part>"` from its spec (302 attributes on the catalog gallery). Nothing else in the HTML changes: classes, tags, attribute order, text and ARIA are byte-identical once the slots are removed. `slotAttrs(spec, part, { state, ids })` gives theme overrides the same attributes. Heading and Text specs gain their split-reveal parts (`split`, `word`, `char`).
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
- 02f56f5: `form.1.js` (RFC-0053 §3, RFC-0057 P7e). A surface that holds a Form loads the new form module. It posts the answers as JSON with a proof of work, solved off the page's thread in a worker that is the module itself. It keeps the submission id until a post is received, so a receiver can drop a repeat. While the post is pending, the send button shows "Sending…". Field errors are marked by code (`aria-invalid`, a `form-field-error` part, the new kit words `formFieldMissing` and `formFieldInvalid`, drafted in every language), and focus moves to the first one. The notes show as they do without scripts. Only a same-site redirect is followed. `@cloudhal/comments` exports its solver as `./client/solver` for the build.
- 67ceb39: The `Form` primitive and form mode (RFC-0053 §1 stage B as amended by RFC-0057; catalog 1.2, experimental). Forms stay dark: they are drawn disabled until a later phase turns posts on.
  
  - **`Form`.** It takes `purpose` (`contact`, `feedback`, `quote` or `rsvp`), `submitLabel`, `successMessage`, `privacyHref` and an optional `redirect`; both paths use the `path` format. Its children are the fields and their text.
  - **Form mode.** A field inside a Form is in form mode:
    - Its `name` is required, unique within the Form, and drawn as the attribute.
    - It is written out, never bound or computed, and may start empty.
    - It has no `visible`, and nothing is ticked in advance.
  - **What a Form may hold.** Only `Stack`, `Grid`, `Fieldset`, `Heading`, `Text` and 1–30 fields. Never a Button, Link, overlay or another Form.
  - **Deny-list.** It scans every text of the Form and its fields, field names included. A hit is refused with reason `form_sensitive_text` and is never repaired.
  - **Helpers.** `checkSurface` runs these checks. `formMembers` and `formModeIds` are exported. `isInteractive` no longer counts fields inside a Form, so a surface with only a Form loads no interaction runtime.
  - **Markup.** A native `<form method="post" action="/__cloudhal/forms">` that works without scripts:
    - The ref it posts under (`<node>:<surface>:<component>`) is the send button's `_form` value, so no hidden input is drawn.
    - It draws a `website` trap field out of sight and a privacy link.
    - It draws the sent, error and busy notes, shown by `:target` when a post returns to `#<id>-sent`, `-error` or `-busy`.
    - Its fields are disabled until the site takes posts (`MediaContext.forms`); a preview says why.
  - **Pages.** They pass their node id through `MediaContext.forms`. The footer region does not, so its Forms draw disabled.
  - **Words.** New kit words `formError`, `formBusy`, `formOff`, `formPrivacy` and `formTrap`, in every language. These are AI drafts awaiting review.
  - **CSS.** The platform CSS styles the Form by `data-slot`, so older theme copies gain these rules only.
- abace72: Newsletter Forms with double opt-in and no table (RFC-0057 §8, P8c): the `newsletter` purpose and its notice, the platform's consent box, a sealed 48-hour confirmation link mailed through `FORMS_CONFIRM_EMAIL`, and `GET`/`POST /__cloudhal/forms/confirm`; nothing reaches a destination until the reader confirms.
- afd35f6: Reader forms on self-host and key rotation (#546). The self-host image mails mailbox destinations through its SMTP sender (`FORMS_EMAIL`, optionally locked with `CLOUDHAL_FORMS_MAIL_TO`; newsletter confirmations with `CLOUDHAL_FORMS_NEWSLETTER=true`), and the SMTP client now writes `Reply-To` and attachments (`multipart/mixed`). `CLOUDHAL_FORMS_KEY` can be rotated: set the old key as `CLOUDHAL_FORMS_KEY_PREVIOUS` and raise `CLOUDHAL_FORMS_KEY_VERSION`; open challenges and confirmation links keep working, and stored secrets are sealed again under the new key (`SqlFormStore.resealSecrets`, the admin Worker's hourly `forms.reseal` job, `cloudhal studio` on start). See docs/guides/forms.md.
- 9b9096d: Reader forms take posts on the site (RFC-0057 §5, P7d-2):
  
  - **Site Worker.** `POST /__cloudhal/forms` and `GET /__cloudhal/forms/challenge` are answered before Astro and never cached, beside reader comments in one dispatch (`reader-endpoints.ts`), with `CF-Connecting-IP` as the client address. They need a usable `CLOUDHAL_FORMS_KEY`; the optional `FORMS_RL` binding adds a cross-isolate limit. `/__cloudhal/features` reports `forms: 1` when the key is there.
  - **Delivery.** Webhooks go through the new `safePost` in `@cloudhal/core-ts/media`: one checked POST, every resolved address public, the deployment's own hosts refused, and no redirect followed (`FetchTransport` requests may now be POSTs). Workers use `FORM_<NAME>` service bindings and a `FORMS_EMAIL` mail binding (`webhookTransport`, `serviceTransport` and `mailTransport` in `@cloudhal/forms`).
  - **Pages.** A published page or entry holding a Form draws its fields enabled only while the site's forms are on (`MediaContext.forms.on`, read through `formsBackend`); previews, drafts and a read error draw them disabled.
  - **`cloudhal dev`** answers the endpoints from a middleware on the local store, with webhooks through the pinning Node transport. The key is `CLOUDHAL_FORMS_KEY`, else `<dataDir>/forms.key`, the file `cloudhal studio` uses.
- 185d5b9: The `Stepper` primitive (catalog 1.2, RFC-0053 §1 stage C, P8d): a Form split into 2 to 8 Fieldset steps shown one at a time by the new `stepper` module, with Next after each step's checks and the send button on the last step; without scripts every step shows and the Form posts as before.
- a68a949: The text rules reader forms need come first (RFC-0053 P6a, stage A).
  - **`email` without a regex.** The surface `email` check is now a linear scanner that accepts exactly what the old pattern did (`isSurfaceEmail`). The old pattern backtracked on long runs of dots, and reader forms will run it on posted text (hard rule 13).
  - **`daysBetween` and `age`.** Two new surface functions count whole days and completed years between `YYYY-MM-DD` dates. A missing date is today: the request's date on the server (`ResolveContext.today`) and the reader's in the browser.
  - **`surface.14.js`** (`surface.13.js` stays an alias) carries the same scanner and functions.
  - **The deny-list.** `formSensitiveWord` finds words that ask for credentials or payment data, in eight languages, through whole words and a few stems (`FORM_DENY_LIST_VERSION` 1). Stage B's form checks will refuse them.
  - **`@cloudhal/core-ts/text-fold`.** The folding helpers (`foldForMatch`, `foldLoose`, `wordTokens`, `compileWordList`, `matchesWordList`, plus the new `matchedEntry`) moved here from `@cloudhal/comments`, which re-exports them unchanged.
- c7676c3: Reader forms on a Turnstile site (#514): `formsOn` returns the widget's site key, a Form draws it as `data-ch-turnstile`, the route is served with Turnstile's CSP, and `form.1.js` posts the widget's token (`_turnstile`) instead of a proof of work. A script post never goes without a proof.
- 08be825: Header submenus close the way readers expect (RFC-0055 P5h-a, §11 NavMenu).
  - **Names.** A header item's submenu button no longer repeats its link's name. It is the new kit word `navSubmenu` "{label} submenu", in 20 languages (19 drafts await review). `KitChromeWords.submenu` rewords it.
  - **Parts.** A menu item with children draws the `data-slot` parts `nav-menu`, `nav-menu-trigger`, `nav-menu-content` and `nav-menu-link`. Menu links mirror `aria-current` as `data-current`.
  - **`chrome.3.js`.** `chrome.1.js` and `chrome.2.js` stay aliases. It is 1,898 B gzip, under the 1.9 KB cap.
    - A submenu popover closes when focus leaves both it and its button.
    - Escape closes the innermost open disclosure submenu around focus and returns focus to its summary, before the phone menu closes.
    - Every nav menu mirrors its open state as `data-open`.
    - The header's bar gets `--ch-active-item-inline-start` and `--ch-active-item-inline-size` for its current item (logical, kept by a `ResizeObserver`), for a theme's indicator.
- 7755c12: One pagination for the kit's archives and search, and page titles in every language (RFC-0055 P5a).
  - `KitPagination.astro` (`./components/KitPagination.astro`) and `paginationHtml` draw `nav[data-slot=pagination]` with plain links, the current page marked, disabled ends as spans and a `compact` variant ("Page 2 of 7"); `ThemeView.pagination` (`{ page, pages, href(n) }`) is set on archives and search.
  - The page range is ported from UI SDK under Apache-2.0 (`pagination-range.ts`); the package's `dist/` carries `THIRD_PARTY_NOTICES.md`.
  - Kit strings gain `pagination`, `paginationPrevious`, `paginationNext`, `paginationPage`, `paginationStatus` and `searchResultsTitle` in 20 languages; " · Page 3" and "Search: …" titles use them, so they are no longer English or Turkish only.
  - `kitPlural(locale, key, count, params)` and `RenderContext.plural` pick a kit message's plural form with `Intl.PluralRules`.
  - The starter's archive and search pages use `KitPagination` with their own words and look.
- c86686e: RFC-0052 §6 (#413 P3a): the markup version switch and Tabs v2. `defineTheme({ markup: 2 })` (or a named `markup` export of `src/theme.ts`) renders surfaces in markup 2; anything but 1 or 2 is refused, and a theme that leaves it out stays on markup 1, byte for byte. Kit mode passes the version to every surface on the page. Feeds and `llms.txt` stay on markup 1. The site Worker's `/__cloudhal/features` reports it as `catalog.markup`.
  
  In markup 2, Tabs draw as a real tablist: `[data-slot="tabs-list"][role="tablist"]` (named by the new `label` prop), `<button role="tab">` with `aria-selected`, a roving `tabindex` and `aria-controls`, and `[role="tabpanel"]` panels labelled by their tab, the unselected ones `hidden="until-found"`. The radios and the 24-panel CSS selector are gone. The new `tabs` module (`/_cloudhal/tabs.1.js`, 841 bytes gzip) loads only on markup-2 surfaces with Tabs. It adds automatic activation with the arrows (Left and Right swapped right to left), Home and End with wrapping, clicks, `beforematch` (find-in-page and fragment links select the tab), and an indicator bar placed through `--ch-active-tab-inline-start`/`-inline-size`. Until it binds, the list carries `data-ch-pending`. Without scripting, `@media (scripting: none)` hides the list and shows every panel under its own label. `platform.css` styles the parts by `data-slot` under `:where(.ch-surface, .ch-kit)`; older theme copies gain only these rules.
- 68a935f: RFC-0052 §5 (#413 P3c): a theme's own component for a surface node (`defineTheme({ blocks: { Tabs: MyTabs } })`) gets two more props, typed as `SurfaceOverrideProps` in `@cloudhal/astro-renderer/surfaces`: `slots(part, n?)`, a part's attributes to spread (`<div {...slots("list")}>`; `data-slot`, role, ARIA and presence states as Cloudhal's own markup writes them in the page's markup version, from the primitive's spec), and `t(key, params?)`, the kit's words in the page's language. In previews only, an override of a primitive whose runtime module binds by slot is preceded by an inert `<template data-ch-expects="tabs tabs-list tabs-panel tabs-tab" data-ch-for="<id>" data-component="Tabs">`, which `render_page` checks; the site's HTML is unchanged.
- 8797e8d: Catalog 1.2 starts with the Pagination primitive and paged entry lists (RFC-0055 P5b).
  - `Pagination` (`source`, `variant` numbers|compact, `siblings` 0–2, `align`; `experimental`) pages one `$source: entries` list of its surface. Checks: `source` names one of the surface's entry lists (the refusal lists them), and a page holds one Pagination. `SURFACE_LIMITS.pagedItems` is 1000. `CATALOG_VERSION` is 1.2.
  - Page n of a page with a Pagination is `/…/page/<n>` (`/page/<n>` for the home page): it renders with scripts off and is self-canonical, titled " – Page n" in the page's language, and tagged with the site's list tag, so a publish purges every page. `/…/page/1` is a 301; padded numbers and pages past the list or past the cap are 404; a published page at the same path wins; static builds write every page.
  - `loadPagedSources`, `pickEntries`' `offset`, `MediaContext.paging` and `RouteResult`'s `paged`. Previews draw page 1.
- 2618346: The kit's search modal follows the combobox pattern more closely (RFC-0055 P5h-b, §11 SearchDialog).
  - **Names.** The results listbox has its own name, the new kit word `searchModal.results` "Results", in 20 languages (19 drafts await review). It no longer repeats the dialog's label.
  - **Parts.** The modal draws the `data-slot` parts `search-dialog`, `search-input` and `search-list`. Each result is a `search-option`, and the active one mirrors `aria-selected` as `data-active`.
  - **`search.2.js`.** `search.1.js` stays an alias. It is 2,630 B gzip, within 0.1 KB of `search.1.js`. The module's English fallbacks are gone: every word comes from the kit catalog.
  - **One renderer.** `SearchDialog.astro` and the Chrome tier draw the modal from the same function, `searchDialogHtml`. The Chrome tier checks the APG combobox pattern on it, left to right and right to left.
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
- 6722127: Toasts can now be paused and closed (RFC-0055 P5h-c, §11 toast region).
  - **Region.** `KitLayout` draws `section[data-slot=toast-region]`, named by the new kit word `notifications` (20 languages; 19 drafts await review). The region holds an `ol.ch-toasts` and a template of `li[data-slot=toast]` with `button[data-slot=toast-close]`, named by `dismiss`. The `[data-ch-toasts]` live region stays: it is now visually hidden and holds the text only, so a screen reader hears "Copied", not "Copied Dismiss". `.ch-toasts` now styles the region's list.
  - **`toast.1.js`** (697 B gzip, cap 0.7 KB):
    - a toast stays 6 s plus 60 ms per character, at most 12 s;
    - every timer pauses while the pointer or focus is in the region (`data-paused`);
    - Escape closes the focused toast, and so does its button;
    - at most three show.
  - **`surface.13.js`** (`surface.12.js` stays an alias) imports `toast.1.js` on the first copy or share toast where the page has the region. Theme layouts without the region keep the old four-second toast.
- 58b2318: Catalog 1.2's Video, experimental (RFC-0055 P5f-b). It plays files from the media library only; a third-party video stays the `embed` block.
  - Props: `asset` (the video), `poster` (an image), `title`, `ratio` (16:9, 4:3, 1:1, 9:16, 21:9), `caption`, `captions` (0–8 `{ asset, lang, kind, label }`) and `playback` (`controls`, the default, or `ambient`).
  - `controls` draws `figure[data-slot=video] > video[controls][preload=none][playsinline][poster][aria-label]`, with one `<track>` per caption file. The first captions track in the page's language is `default`, and each track is labelled in the page's language through `Intl.DisplayNames` unless a person wrote a label. For a browser that plays no video, the player holds a download link (kit string `videoDownload`, 20 languages; the 19 non-English drafts await review). It works with scripts off.
  - `ambient` is `muted loop playsinline preload=none aria-hidden`, with no `autoplay` attribute. The motion module, now `/_cloudhal/motion.6.js` (`motion.1`–`5` serve the same code), plays it only at `standard` motion or above, when the reader has not asked for reduced motion, without Save-Data, while the page is not paused and the tab is visible. The page's pause control stops it, and with scripts off the poster shows. A page holds one ambient video at most.
  - The page and entry writers refuse a `controls` video without a captions track in the node's language with `invalid_surface` and `needsPerson: captions_missing`. Only what a write adds or changes is checked, carry-over writers included. Repair never invents a caption file.
  - A Video's files are asset references: counted in `asset_refs`, refused when unknown or newly retired, and checked for their kind. The video must be a video, the poster an image, each track a WebVTT file, all in the site's blob store; anything else is `invalid_asset`.
  - Old theme copies gain the new `data-slot` CSS only.

### Patch Changes

- c24b227: Site search's rate limit and the origin-trial token (RFC-0056 phase C1).
  - `search.json` and `/search` are limited per client by an HMAC of the client's network (an IPv6 address by its /64) under a per-isolate key, as comments are, instead of by the raw address. The allowance is unchanged: 60 tokens refilled at one a second, `search.json` costing 1 and the search page 2, then `429` with `Retry-After`. Locale paths (`/tr/search.json`, `/tr/search`) now count too. Requests without an address the runtime vouches for (the self-host image without `CLOUDHAL_BEHIND_PROXY`) share one bucket five clients' size instead of going unlimited. The 429 step moved from the site Worker entry to `search-limit.ts` (`searchLimited`). `cloudhal dev` stays unlimited and static builds have no search.
  - `@cloudhal/comments` exports the client key it counts by as `IsolateClientKeys` (`client-key.ts`); `CommentLimiter.clientKey` uses it, with the same keys as before.
  - `cloudhal.json` `agents.originTrialToken`: a Chrome origin-trial token, or a map from hostname to token. It is checked when the config is read (a base64 string of at most 6,144 characters; lower-case hostnames, at most 50). The kit head draws it as `<meta http-equiv="origin-trial">` on visitor pages for the request's hostname (`HeadMeta.originTrial`, `@cloudhal/astro-renderer/origin-trial`), never on previews or status pages. `cloudhal deploy` writes it as the site Worker var `CLOUDHAL_ORIGIN_TRIAL` (a deploy key for `deploy --release`); `cloudhal dev` and `build` set the same var for their render.
  - `cloudhal doctor` gains three warnings read offline from the token itself: `origin_trial_expired`, `origin_trial_unreadable` and `origin_trial_origin`.
- bfbb0e9: Agents acting for a person are a crawler class of their own in analytics (RFC-0056 phase D, ADR-0058).
  - New class `agent` (`CrawlerClass`). `UA_TABLE_VERSION` is 2: ChatGPT-User, Claude-User and Perplexity-User, which fetch a page because a person just asked, move from `ai` to `agent`. The class is looked up by the stored name, so older rows of these three show as agents too.
  - On Cloudflare, `verifiedSignalOf(request.cf)` reads the verified-bot signals (`botManagement.verifiedBot`, `botManagement.signedAgent`, `verifiedBotCategory`) and `classifyUserAgent`, `buildRenderEvent` (`verified`) and the beacon handler classify by them before the user agent. A signed agent or the "AI Assistant" category is `agent`; other categories map to `search`, `ai`, `social`, `monitor` or `other`. A verified client whose user agent names no crawler of the same class is stored as `signed-agent` or `verified-*`. A beacon from a verified bot or agent is not counted as a page view (reason `bot` or `agent`); the reply is the same `204`.
  - The signals are read for analytics only: no answer, access check or proof step depends on them (invariant 7). The site Worker's render events pass them on; nothing else reads them.
  - `analytics-event`'s `AnalyticsCrawlerName` description says the name can come from the verified-bot signals (no shape change).
- 03ddc56: RFC-0053 §7 (P8a): a Form that asks for personal data goes live only with the site's notice for its purpose (`forms_notice_missing`); the notice is drawn above the send button, its version is raised by the store when its text changes, and the delivered document names it in `consent.version`.
- d53298d: The platform's icon buttons (dialog and drawer close, lightbox navigation, announcement close, carousel arrows) draw a 2 px focus ring in the text colour. Chrome's default ring measured too faint on dark surfaces in the new Chrome accessibility tier (#413 P2d). A carousel arrow at either end is now dimmed by its colour instead of `opacity`, which faded its focus ring too. Older theme copies gain the ring and the dimmed colour.
- dcaf4d7: RFC-0052 P2b: one registry of the `/_cloudhal/` modules (`src/client-modules/registry.ts`), which `cloudhal dev` and builds both serve, with `lock.json` pinning each module's version and code hash, checked by `node scripts/runtime-modules.ts --check`. No served path or byte changes.
- 2f01865: `search_site` (RFC-0056 §4) now asks the right `search.json` on localized pages. Its tag named the locale's endpoint (`/tr/search.json`), and the locale middleware then prefixed it again (`/tr/tr/search.json`), so the tool found nothing under a language prefix. The tag now names `/search.json` like the search modal, and the middleware leads both to the page's locale once.
- 24f1a0c: The Site Worker bounds a snapshot's first load (#642).
  - Without a bundle, bodies are read a few at a time instead of all at once. Before, a large site could hit the file or connection limit, as in EMFILE at 30k nodes.
  - The Worker no longer keeps a text copy of every body to write the bundle. The bundle writer reads the bodies again, shard by shard.
  - A snapshot over the Worker's budget (`SITE_WORKER_LOAD_BUDGET`: 64 MB of bodies, 50,000 nodes) fails with `SnapshotTooLargeError`, which names the snapshot and the budget. The visitor gets the error page and its reference. Before, the isolate ran out of memory without explanation.
  - `SnapshotSource.open` and `SiteResolver` take the budget as an option.
- b80afd2: WebVTT caption files are accepted uploads (RFC-0055 P5f, the intake ahead of the Video primitive).
  - `text/vtt`: kind `document`, `.vtt`, at most 1 MB, served inline as UTF-8. Sniffed from the `WEBVTT` signature after an optional BOM.
  - The whole file is checked in both upload paths, including the streamed `PUT`, where a refused file's stored object is deleted. It must be UTF-8 without NUL, have a signature line, and contain at least one well-formed cue timing. Cue text may only use WebVTT's cue tags (`c`, `i`, `b`, `u`, `ruby`, `rt`, `v`, `lang`, timestamps). No `STYLE` block is allowed, because its CSS could fetch from elsewhere.
  - Anything else is refused with the new `caption_invalid` code (422), naming at most five lines to fix. Every scan is linear (hard rule 13; 100k-character adversarial tests).
  - Caption files follow RFC-0004's rule for documents: a person approves them before they are published.
  - Site previews keep the preview token on `track[src]`, as they do for `video[src]` and `video[poster]`.
  - Studio accepts `.vtt` in the media library and explains `caption_invalid` in 20 languages; the 19 non-English drafts await review.
- Updated dependencies [18de2cc]
- Updated dependencies [e91447a]
- Updated dependencies [c24b227]
- Updated dependencies [938f4ea]
- Updated dependencies [42d536f]
- Updated dependencies [bfbb0e9]
- Updated dependencies [e868322]
- Updated dependencies [c86686e]
- Updated dependencies [c83a7ac]
- Updated dependencies [71f55df]
- Updated dependencies [740ddf3]
- Updated dependencies [a8d2019]
- Updated dependencies [bd85cec]
- Updated dependencies [af5457c]
- Updated dependencies [8394dee]
- Updated dependencies [5d1812f]
- Updated dependencies [02f56f5]
- Updated dependencies [67ceb39]
- Updated dependencies [2fd11bf]
- Updated dependencies [b1353bd]
- Updated dependencies [1c8f1bc]
- Updated dependencies [f180f4f]
- Updated dependencies [21e9b80]
- Updated dependencies [abace72]
- Updated dependencies [03ddc56]
- Updated dependencies [1bfbf82]
- Updated dependencies [afd35f6]
- Updated dependencies [5430712]
- Updated dependencies [9b9096d]
- Updated dependencies [185d5b9]
- Updated dependencies [a68a949]
- Updated dependencies [08be825]
- Updated dependencies [5223f99]
- Updated dependencies [f80e377]
- Updated dependencies [649d8e1]
- Updated dependencies [8e5d5b1]
- Updated dependencies [aebdcc3]
- Updated dependencies [ccd6025]
- Updated dependencies [2077754]
- Updated dependencies [ed91a41]
- Updated dependencies [4954f1e]
- Updated dependencies [343aea5]
- Updated dependencies [197fc9e]
- Updated dependencies [c3caaca]
- Updated dependencies [fd94d62]
- Updated dependencies [d714428]
- Updated dependencies [753cca5]
- Updated dependencies [c0473ac]
- Updated dependencies [15c7108]
- Updated dependencies [09fbdd3]
- Updated dependencies [c2319ec]
- Updated dependencies [54a4210]
- Updated dependencies [489a4b2]
- Updated dependencies [c8a462c]
- Updated dependencies [40e7d3d]
- Updated dependencies [20e5bc3]
- Updated dependencies [607521e]
- Updated dependencies [f0ed39a]
- Updated dependencies [f8c91ab]
- Updated dependencies [d18c2fc]
- Updated dependencies [1d09c70]
- Updated dependencies [ab981e3]
- Updated dependencies [d4f5b67]
- Updated dependencies [68a935f]
- Updated dependencies [8797e8d]
- Updated dependencies [14f6ddc]
- Updated dependencies [48b8f9a]
- Updated dependencies [2618346]
- Updated dependencies [8b1d29a]
- Updated dependencies [69d9741]
- Updated dependencies [afe7c8f]
- Updated dependencies [67428d0]
- Updated dependencies [68098bd]
- Updated dependencies [0b13769]
- Updated dependencies [6722127]
- Updated dependencies [58b2318]
- Updated dependencies [b80afd2]
  - @cloudhal/core-ts@0.14.0
  - @cloudhal/core-contracts@0.14.0
  - @cloudhal/forms@0.14.0
  - @cloudhal/comments@0.14.0
  - @cloudhal/analytics@0.14.0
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
