# RFC-0050: Platform kit: package-owned routes, layout and CSS, with theme hooks

- Status: Accepted (2026-12-04, by Halil), with every open question's recommended answer; see "Decisions (2026-12-04)". ADR-0050 records the decision.
- Author: Halil (Madraka), drafted with Claude · Date: 2026-12-04
- Related:
  - #396 (this is Gap 1).
  - RFC-0049 (Gap 3): its zones, starter index and `cloudhal upgrade`. Its decision 1 leaves the platform-file update to this RFC.
  - RFC-0018 (theme packages, Draft).
  - RFC-0015 §6 / ADR-0030 (blocks), RFC-0025 §2 (the transparent header), RFC-0043 (status pages), RFC-0046 §4 and §11b (release bundle, `theme-check`).
  - ADR-0031 (agents write data).
- Code read (`origin/main` at `884527e6`):
  - Starter (`starters/blog/src/`): `pages/**`, `layouts/Base.astro`, `components/*`, `theme.ts`, `settings.ts`, `strings.ts`, `fonts.ts`, `styles/**`, `middleware.ts`, plus `astro.config.mjs`.
  - Astro renderer (`packages/astro-renderer/src/`): `integration.ts`, `kit.ts`, `csp.ts`, `status-hook.ts`, `chrome-client.ts`, `cloudflare-entry.ts`.
  - `packages/core-ts/src/chrome.ts`, `packages/core-ts/src/blocks.ts`.
  - CLI: `packages/cli/src/commands/deploy/release/theme-check.ts`, `packages/cli/test/old-theme-compat.test.ts`.
  - Astro 7.4.7's `injectRoute`, `injectScript("page-ssr")` and route-collision code.
- Prior art: shadcn/ui moving `cn` out of copied files into a package, with a `migrate cn` codemod ([changelog](https://ui.shadcn.com/docs/changelog)).

## Summary

Every site project carries its own copy of the platform plumbing, so fixes to it never reach existing sites, and owners patch it for lack of hooks. The plumbing in question is routing, the head, the chrome markup and the CSS for markup our packages emit. This RFC moves that plumbing into `@cloudhal/astro-renderer`:
- a view loader;
- a layout with slots;
- opt-in, package-injected routes;
- a precompiled, layered `platform.css` that old copies also receive.

The starter keeps only the theme: templates, block components, data hooks and theme CSS.

## Motivation

RFC-0049 gives every project a boundary, but its `platform` zone is large. Today that zone holds, per project:
- about 910 lines of route and layout;
- 214 lines of chrome components;
- 266 lines across eight endpoints;
- about 3,100 lines (88 KB) of CSS.

**The route.** `src/pages/[...path].astro`'s frontmatter (lines 1–442) and its layout call (443–461) are platform code:
- `getStaticPaths`;
- the not-published page, locale redirects, site redirects and 410s;
- menus and cache tags;
- the embed CSP header;
- head and hreflang;
- feeds;
- the font `Link` header.

Only the dispatch (462–483) belongs to the theme. At 484 lines, the file is near the `.astro` limit of 500.

**The layout.** `Base.astro` holds the header, menu-dialog and footer markup that `chrome-client.ts` relies on, plus consent, toasts and the search dialog. It also has the three external script tags that drive them: prefs, chrome and search.

**The CSS.** Sixteen `styles/features/*.css` files style markup or scripts that live in packages:
- ambient, blocks, carousel, chrome, chrome-menus, comments, icons, languages;
- live-surfaces, motion, motion-effects, motion-scroll, overlays, search-dialog, surface-media, surfaces.

So do parts of the theme files:
- `.ch-nav-menu` and `.ch-cover` in `article.css`;
- `.ch-header-search` and `.ch-search-note` in `search.css`;
- `.ch-richtext`, the footnotes, `.ch-summary` and `.ch-hero*` in `prose.css`.

Package scripts and their CSS therefore drift apart. In 0.12 the motion script sets `--ch-scrolly-panel-h`, but the rule that reads it shipped only in the new starter (#288).

**The missing hook.** A real customized site patched the route to put its header over its own hero block. Only built-in `Band` surfaces can count as a hero (`heroSurface`, `chrome.ts:197`), and the route makes the page-aware `resolveChrome` call (`[...path].astro:252`).

## Proposal

### 1. What moves, what stays

| Moves into `@cloudhal/astro-renderer` | Stays in the starter |
|---|---|
| Route lines 1–461 → `loadView` (§2); the 410 and redirect responses | **User zone:** the templates (`Article`, `Archive`, `Search`, `NotFound`, `Breadcrumbs`, `PostTerms`, `RelatedPosts`, `EntryList`, `LatestPosts`); `blocks.ts`, `components/blocks/*`; `theme.ts`, `settings.ts`, `strings.ts`, `fonts.ts`, `icons.ts`, `DESIGN.md`; theme CSS; `fonts.css`; `site.css`; `public/` assets |
| `Base.astro` → `KitLayout` (§3); `MenuPanel`, `NavLink`, `NavMenu`, `SearchDialog` | **Platform zone (RFC-0049), much smaller:** `astro.config.mjs`, a short `global.css`, `tokens.css` (until open question 2 is settled), `font-fallbacks.css`, `env.d.ts`, `tsconfig.json`, `.yarnrc.yml`, `public/_headers` |
| The eight endpoints; the locale middleware | |
| The 16 platform CSS files and the package-markup rules of the theme CSS → `platform.css` (§4) | |
| Chrome, consent and notice words → a kit catalog (§3) | |

The official templates stay starter code. A separately versioned theme package remains RFC-0018's scope (§1, §4–§10).

### 2. `loadView`: a new subpath, `./view`

`@cloudhal/astro-renderer/kit` already exists: it is RFC-0018 18a's Worker-safe helpers (`tableOfContents`, `readingMinutes`, `articleOutline`), which `Article.astro` imports. So the loader gets its own subpath and leaves those imports light:

```ts
// @cloudhal/astro-renderer/view
export function getStaticPaths(options: ViewOptions): Promise<StaticPath[]>; // route lines 96–115
export function loadView(astro: AstroGlobal, options: ViewOptions): Promise<ThemeView | Response>;

export interface ThemeView {
  route: Extract<RouteResult, { kind: "page" | "entry" | "archive" | "search" | "not-found" }>;
  menu: boolean;                       // the /menu page
  locale: string; site: Site; chrome: ResolvedChrome;
  menus: Record<string, ActiveNavItem[] | undefined>;
  media: MediaContext; head: HeadMeta; layout: KitLayoutProps; t: KitStrings & ThemeStrings;
  entries: EntryCard[]; terms: TermsView; related: EntryCard[]; comments: CommentsView; fields: FieldsView;
}
```

**What returns a `Response`:**
- the not-published status page (route line 124);
- the locale 301 (129);
- site redirects (159);
- the 410 (168).

The search route stays a view: it sets `no-store` and renders.

**What stays in the route file:** re-throwing render errors (117–121).

**Behaviour:** response headers and cache tags are set exactly as today.

**Size:** the code goes into `view/{resolve,menus,cache,head,locale}.ts`, with no function over 150 lines.

### 3. `KitLayout`, the chrome and the kit words

```astro
---
import KitLayout from "@cloudhal/astro-renderer/components/KitLayout.astro";
---
<KitLayout {...view.layout}>
  <Fragment slot="head">…</Fragment>
  <Fragment slot="footer-region">…</Fragment>
  …page…
</KitLayout>
```

**Slots:** `head`, `header`, `before-main`, the default slot, `footer-region` (today's), `footer`, `body-end`.

**What moves into the package:**
- The markup emits only `.ch-*` classes and `data-ch-*` attributes, with no Tailwind utilities. The reading-column width becomes `--ch-measure`.
- The header, footer, menu panel and search dialog become package components.
- The markup that `chrome-client.ts` relies on becomes a documented contract inside the package.
- The prefs, chrome and search script tags move with the markup they drive. They are external files (`/_cloudhal/prefs.1.js`, `chrome.2.js` and the search script), already allowed by `SITE_CSP`'s `script-src 'self'` (`csp.ts:12`). `SITE_CSP` does not change.

**The theme's CSS** reaches every page through `virtual:cloudhal/theme-styles`, which `KitLayout` imports. It imports `/src/styles/global.css`, because a package layout cannot import a project file by relative path.

**Words.** The chrome, consent and notice words become a kit catalog, translated like the status-page catalog (RFC-0043, `i18n:import`). The precedence is:
1. the site's own overrides (`strings.ts:261`);
2. the theme's `strings.ts`;
3. the kit catalog.

So languages the theme already translates (tr, ja) keep their words.

### 4. `platform.css`

**Source and file.**
- The sources live in `packages/astro-renderer/src/styles/platform/*.css`.
- `scripts/platform-css.ts` compiles them into `packages/astro-renderer/src/styles/platform.css`, a generated, committed file. Its `--check` mode runs in `pnpm check`.
- The file joins AGENTS.md's list of generated files, and it is exported as `./styles/platform.css`.
- Until the thin starter ships (phase D), the current starter keeps its copies, and a test keeps them byte-equal to the package sources.

**How it is compiled.**
- The build uses `@import "tailwindcss/theme" theme(reference inline)` and `source(none)`, with no preflight and no utilities.
- It includes the package-owned colour remap, today in `tokens.css`, that maps Tailwind colours to `--ch-color-*`. Without it, `@apply border-zinc-200` would emit literal zinc and break colour seeds and dark mode.
- Hand-written Tailwind variables (`var(--spacing)`, `var(--text-sm)`, `var(--text-4xl)`) are rewritten as `--spacing(n)` or as literal values.

**Its cascade layers.** The file starts with Tailwind 4.3's own order statements:

```css
@layer properties;
@layer theme, base, components, utilities;
/* @property --tw-* registrations it reads, top level */
@layer components { @layer cloudhal { /* platform rules */ } }
```

Astro puts `injectScript("page-ssr")` imports at the top of each page module, so `platform.css` usually loads first. Declaring the order itself keeps the `cloudhal` layer above preflight and below utilities in both load orders. Unlayered theme and project CSS always win. The file uses no `!important`.

**Injection.** `cloudhal()` injects it with `injectScript("page-ssr", …)`, which reaches every page, injected and prerendered alike. Status pages carry their own CSS.

**Old copies** receive it too. Their own unlayered rules win property by property, so only properties and selectors they lack are filled in. A fix that *changes* a value an old copy already declares still does not reach it. The cost to old copies is a second, smaller download of rules they mostly have. `cloudhal({ platformCss: false })` turns the injection off. Because that edits `astro.config.mjs`, `deploy --release` then refuses, as for any edit.

### 5. Kit mode and the theme modules

The thin starter opts in from `astro.config.mjs`:

```js
cloudhal({ /* today's options */, kit: { routes: { rss: true, llms: true, search: true, sitemap: true, robots: true } } })
```

**Route switches.** Each switch covers the root endpoint and its per-path twin:
- `rss` covers `rss.xml` and `[...path]/rss.xml`;
- `llms` and `search` work the same way;
- `sitemap` and `robots` are root only.

The catch-all route is always injected in kit mode.

**Injected routes.**
- They are added with `injectRoute({ pattern, entrypoint, prerender: !(cloudflare || dev) })`. The entry paths contain no `_`-prefixed folder, because Astro treats those as private.
- Astro 7.4 warns on identical static routes and same-shaped on-demand routes. It skips pairs of prerendered routes, and catches identical generated URLs only at build time (`prerenderConflictBehavior`, default `warn`).
- So kit mode fails the build when any project route file has the same normalised pattern as an injected route (`[...slug]` counts as `[...path]`), and the error names both files.
- Without `kit`, nothing is injected.

**Middleware.** The locale middleware is added with `order: "post"`, which is where project middleware runs today. It is idempotent through a flag in `Astro.locals`, so an old `src/middleware.ts` that re-exports it does no harm.

**Theme modules.** These follow the `THEME_HOOKS_ID` precedent (`integration.ts:71-73`), with root-relative `/src/…` imports and types in `astro-env.d.ts`:
- `virtual:cloudhal/theme-data` re-exports the data files `src/blocks.ts`, `settings.ts`, `fonts.ts`, `icons.ts` and `strings.ts`. The endpoints import only this module.
- `virtual:cloudhal/theme` re-exports `src/theme.ts`, which imports components. Only the catch-all route imports it.
- `virtual:cloudhal/theme-styles`: see §3.

They live in a new `integration/kit.ts`, because `cloudhal()` is already on the size baseline.

### 6. Theme hooks

```ts
// src/theme.ts (thin starter): components only
import { defineTheme } from "@cloudhal/astro-renderer/view";
export default defineTheme({
  templates: {
    entry: Article, breadcrumbs: Breadcrumbs, postTerms: PostTerms, relatedPosts: RelatedPosts,
    archive: Archive, search: Search, notFound: NotFound,
  },
  components: { contentList: LatestPosts }, // today's SectionComponents
  blocks: { testimonial: Testimonial },     // today's BlockComponents
  // optional: layout (wraps <KitLayout {...props}> and fills its slots), head, bodyEnd
});
```

- **Template props.** Each template gets exactly the props the dispatch passes today, plus `view`. For example, `Article` gets `{entry, terms, locale, t, media, blocks, blockTypes, fields}` and `Archive` gets `{archive, t, media}`. So the templates an owner already has keep working.
- **Route kinds.** The route kind `not-found` maps to `notFound`. A `page` route renders the package `Sections`. The kit draws `/menu`. An `entry` route renders `breadcrumbs`, `entry`, `postTerms`, `relatedPosts` and the package `Comments`, in that order.
- **Data hooks** (`ARCHIVE_PAGE_SIZE`, `NAV_CATEGORIES`, `RELATED_POSTS`, `collectionIndex`) move to `settings.ts` in the thin starter, so endpoints can read them without loading components. `theme.ts`'s named exports are still read as a fallback.
- **`head` and `bodyEnd`** may use bundled `<script>` tags only: inline code is blocked by `SITE_CSP`.
- **Status-page hook.** `status-hook.ts:57` reads `mod.default?.statusPage ?? mod.statusPage`.
- **`defineTheme` is optional.** The named exports are still read, and `templates` is the only addition kit mode needs.

### 7. `overlaysHeader`

```ts
// src/blocks.ts (data)
{ name: "promo-hero", where: ["section"], …, overlaysHeader: "inverse" } // one of HERO_SURFACES
```

**What it means.** A block type may declare that, as a page's first section, it paints a hero surface. That surface gives the header its text role (RFC-0025 §2).

**Where it is read.**
- `resolveChrome` gains an optional `blockTypes` argument, and `heroSurface` accepts a first `component` section whose type declares `overlaysHeader`.
- The route's call passes it. `Base.astro:105`'s site-only fallback is unchanged.
- The page and site data still decide whether the header is transparent.

**Where it is checked.**
- `checkBlockType` (`blocks.ts:553`) checks the value and requires `where` to include `"section"`.
- `list_block_types` reports it, and `get_chrome`'s description (`chrome-tools.ts:54`) stops saying "only … a Band".
- A block whose surface comes from a prop can declare the wrong one. `render_page`'s header-contrast check is the guard.

**Old copies** call `resolveChrome` without `blockTypes` and keep a solid header.

### 8. Migration: `cloudhal upgrade --files`

This settles RFC-0049's decision 1. It also amends RFC-0049's invariant 1 and §6, so that `upgrade --files` may remove and write platform files. The owner runs `upgrade`, then the install, then `upgrade --files`, then `doctor`, and the `cloudhal-site-upgrade` skill gains that step.

1. **Preconditions.** It refuses unless all of these hold:
   - the installed `@cloudhal/cli` equals the target;
   - the target has the kit;
   - the affected paths are clean in git.

   In a project without git, it copies each file it removes to `<path>.cloudhal-old` first. `--dry-run` prints the plan.
2. **The route unit.** The catch-all route, `Base.astro` and the four chrome components form one unit, because they import each other.
   - If every file in the unit is an unedited copy (RFC-0049's starter index), the whole unit and the unedited endpoints are removed, and `kit` is added to `astro.config.mjs`.
   - If any file in the unit is edited, nothing in it is removed and kit mode stays off. Each file gets a `<path>.cloudhal-new` copy, and the report names the hook. For the route patch on that customized site, the hook is `overlaysHeader`.
3. **CSS.** Unedited platform CSS files are removed. The new short `global.css` keeps an `@import` for every edited platform CSS file that stays.
4. **User files are never written.** `theme.ts` and `settings.ts` are left alone, and the report prints the `templates` snippet to add. Kit mode reads the named exports, so the project builds before the owner adds it.

There is no 3-way merge. After migration a thin project's platform zone is small configuration (§1), and `.cloudhal-new` copies plus hooks cover edited files.

`theme-check` compares the thin starter's files once phase D ships. A project in the old layout is reported as "older release layout" with the `upgrade --files` hint; its refusal semantics do not change.

### Invariants

1. Without `kit`, no route is injected and no project file changes meaning. The only visible effect is `platform.css`.
2. `platform.css` never beats unlayered theme or project CSS, or a Tailwind utility.
3. `SITE_CSP` and the external-script model are unchanged.
4. Templates receive today's props, so a template that works today works in kit mode.
5. `upgrade --files` never writes a user-zone file, and never removes part of the route unit.

## Alternatives considered

| Option | Pros | Cons | Why not |
|---|---|---|---|
| Inject routes whenever the project lacks the file | No opt-in | Re-adds endpoints deleted on purpose; prerendered collisions go undetected | Explicit `kit` |
| Ship platform CSS as source, `@import`ed by the theme's Tailwind | `@apply` resolves against theme tokens | Old copies never import it | Precompiled and injected |
| Unlayered `platform.css` | Simple | Ties or wins against owner rules, depending on load order | Nested `cloudhal` layer, order declared |
| New template props (`ThemeView` only) | One clean shape | Breaks every owner's templates | Today's props plus `view` |
| `@cloudhal/theme-blog` now | Template fixes reach owners | A second package; overrides unsettled | RFC-0018 keeps theme packages |
| `eject` / named overrides (RFC-0018 18b) | Owners can take any file | Re-creates the drift | Dropped; hooks instead |
| 3-way merge of edited platform files | Edits survive | `.astro` conflicts need a person | `.cloudhal-new` copies and hooks |

## Compatibility & migration

- **Contracts.** No JSON Schema changes. The public interfaces that change are:
  - `BlockType.overlaysHeader`;
  - `resolveChrome`'s optional argument;
  - `./view` (`loadView`, `getStaticPaths`, `ThemeView`, `defineTheme`), `KitLayout`'s props and slots, the `.ch-*`/`data-ch-*` markup contract and `./styles/platform.css`;
  - `cloudhal({ kit, platformCss })`;
  - `upgrade --files`.

  RFC-0049 §7's promise covers them as exports a released starter imports.
- **RFC-0018.** This RFC supersedes §2's route injection and 18b, and replaces the view shapes in §3. The shipped `./kit` exports are kept. RFC-0018's `@layer cloudhal` idea (§2) is adopted here.
- **Existing copies** keep their routes, layout and CSS, and gain `platform.css` underneath (invariant 1). The release notes list the visible changes.
- **Frozen fixtures** (`old-theme-compat.test.ts`) keep a non-kit `astro.config.mjs`. Each asserts its expected `platform.css` changes, and a thin fixture is added.
- **What switches together in phase D:** `init`, the template repository, the release bundle (built from the CLI's starter, RFC-0046 §4) and `theme-check`.
- **Self-host.** The Docker image installs the signed bundle (`deploy/docker/install.mjs`), so it moves to the thin layout when the bundle does.
- **Previews.** Studio's preview and `render_page` open the site's preview URL. Injected routes answer there, because they are not prerendered in dev.
- **Changesets.** `@cloudhal/astro-renderer`, `@cloudhal/core-ts`, `@cloudhal/mcp-server` and `@cloudhal/cli` each get one. Injecting `platform.css` into old copies is a visible change, so it is a `minor`.

| Phase | Work | Acceptance |
|---|---|---|
| A | `./view` (`loadView`, `getStaticPaths`); the starter route calls it | Golden HTML byte-identical; frozen fixtures pass; `size:check` passes |
| B | `platform.css` sources, compile script and injection | 0 px screenshot diff for the current starter at 390 and 1440; layer order read from the browser in both load orders; every `--tw-*` read has its `@property`; each frozen fixture's expected changes asserted |
| C | `KitLayout`, chrome components, kit catalog; the current starter uses them | 0 px screenshot diff for the current starter; chrome JS tests green |
| D | Kit mode, theme modules, template hooks, `overlaysHeader`; the thin starter; `init`, template, bundle and theme-check switch | A thin project renders identically under `cloudhal dev`, static `cloudhal build` and the Site Worker; a custom-hero fixture gets the transparent header without a route file |
| E | `upgrade --files` | Each frozen fixture migrates or reports correctly; an edited route keeps the whole unit and kit off; no user file is written |

**Rollback.** Phases A–C are internal refactors that the current starter consumes. D and E are opt-in through `kit`.

## Security & policy impact

- **CSP.** `SITE_CSP` and the external-script model do not change. The scripts move together with the markup they drive. Theme `head`/`bodyEnd` components can add only bundled scripts.
- **No new scopes or approval points.** Agents still write data only. `overlaysHeader` is data, checked by `checkBlockType` and guarded by `render_page`'s contrast check.
- **Route injection** fails the build on a collision. It never shadows a route silently.

## Open questions

1. **Should `platform.css` reach old copies automatically, or only with an opt-in?** Recommendation: automatically, with the opt-out and the release-note list.
2. **Should `tokens.css` move to a package `@import` in the thin starter?** Recommendation: yes (`@cloudhal/astro-renderer/styles/tokens.css`), with the owner's colours in `site.css`. The colour remap inside `platform.css` is package-owned either way.
3. **Should the kit catalog ship every Studio language, or only the languages the starter's `strings.ts` covers today (en, tr, ja), with more added on demand?** Recommendation: every language, through `i18n:import`, as the status pages do.

## Decisions (2026-12-04)

The owner (Halil) accepted this RFC on 2026-12-04 with the recommended answers ("Yes, accept it"). So:

1. **`platform.css` reaches old copies automatically.** `platformCss: false` opts out. Each release lists the visible changes it makes to old copies.
2. **`tokens.css` becomes a package import** (`@cloudhal/astro-renderer/styles/tokens.css`) in the thin starter, and the owner's colours go in `site.css`. The colour remap inside `platform.css` is package-owned.
3. **The kit catalog ships every Studio language** through `i18n:import`, as the status-page catalog does. Site overrides, then the theme's `strings.ts`, still come first.
