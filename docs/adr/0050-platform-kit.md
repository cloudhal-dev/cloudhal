# ADR-0050: Platform kit: `./view` and `KitLayout` in the renderer, a layered `platform.css` injected into every project, opt-in kit mode with injected routes, template hooks with today's props, `overlaysHeader`, and `upgrade --files`

- Status: Accepted
- Date: 2026-12-04 (decided by Halil). RFC-0050 was accepted on 2026-12-04 with every recommended answer. Lands with rollout phase A.
- Related:
  - RFC-0050; #396 (Gap 1).
  - RFC-0049 / ADR-0049: this ADR amends ADR-0049's decision 7, so that `upgrade --files` may write platform files.
  - RFC-0018: supersedes §2's route injection and 18b, and replaces §3's view shapes.
  - RFC-0015 / ADR-0030; RFC-0025 §2; RFC-0043; RFC-0046 §4 and §11b; ADR-0031.
- Sources:
  - Astro 7.4.7 `injectRoute`, `injectScript("page-ssr")` and route-collision detection (`create-manifest.js`).
  - Tailwind 4.3 cascade layers and `theme(reference inline)`.
  - [shadcn/ui changelog](https://ui.shadcn.com/docs/changelog) (`cn` moved into a package).

## Context

Every site project copies the platform plumbing:
- about 910 lines of route and layout;
- the chrome components;
- eight endpoints;
- about 3,100 lines of CSS for markup that our packages emit.

Fixes never reach existing copies. One example is #288's scrolly rule. Owners patch the route because there is no hook. On one real site, the owner patched it to put the header over a custom hero block.

## Decision

1. **`@cloudhal/astro-renderer/view`.**
   - `getStaticPaths` and `loadView(astro, options)` take over route lines 96–461.
   - `loadView` returns a `ThemeView`, or a `Response` for the not-published page, locale and site redirects, and the 410.
   - `./kit` (RFC-0018 18a) is unchanged.
2. **`KitLayout`, a package component, replaces `Base.astro`.**
   - The header, footer, menu panel and search dialog move with it.
   - It has slots `head`, `header`, `before-main`, default, `footer-region`, `footer` and `body-end`.
   - Its markup uses only `.ch-*` and `data-ch-*`.
   - The prefs, chrome and search script tags move with the markup. `SITE_CSP` is unchanged.
   - Theme CSS enters through `virtual:cloudhal/theme-styles`.
   - The chrome, consent and notice words form a kit catalog in every Studio language. Site overrides come first, then the theme's `strings.ts`, then the kit.
3. **`platform.css`.**
   - It is generated and committed, from `src/styles/platform/*.css`, by `scripts/platform-css.ts`, with `--check` running in `pnpm check`.
   - It is compiled with `tailwindcss/theme` `theme(reference inline)`, the package-owned colour remap and `source(none)`.
   - It starts with `@layer properties; @layer theme, base, components, utilities;` and wraps its rules in `@layer components { @layer cloudhal { … } }`.
   - `cloudhal()` injects it with `injectScript("page-ssr")` into every project, old copies included. Opt out with `platformCss: false`. Each release lists its visible changes.
   - The thin starter imports `@cloudhal/astro-renderer/styles/tokens.css`.
4. **Kit mode, opt-in through `cloudhal({ kit: { routes } })`.**
   - It injects the catch-all route and the endpoints that are switched on, with `prerender: !(cloudflare || dev)`.
   - If a project route has the same normalised pattern, the build fails.
   - The locale middleware runs once, at `order: "post"`.
   - `virtual:cloudhal/theme-data` holds the data files and `virtual:cloudhal/theme` holds the components.
   - The code lives in `integration/kit.ts`.
5. **Template hooks.**
   - `templates`: `entry`, `breadcrumbs`, `postTerms`, `relatedPosts`, `archive`, `search`, `notFound`.
   - Each receives today's exact props plus `view`.
   - `defineTheme` is optional; the named exports are still read. Data hooks move to `settings.ts`.
   - The status-page hook reads `default` first.
6. **`overlaysHeader`, a value in `HERO_SURFACES`, on a section block type.** `resolveChrome` accepts `blockTypes`, and `heroSurface` honours it. Page and site data still decide transparency. `render_page`'s contrast check is the guard.
7. **`cloudhal upgrade --files`.**
   - It runs after the install, on a clean tree; without git it writes `.cloudhal-old` backups first.
   - The route, `Base.astro` and the four chrome components are one unit. The unit is removed only if every file in it is unedited; otherwise each file gets a `.cloudhal-new` copy and kit mode stays off.
   - A short `global.css` keeps every edited platform CSS file.
   - It never writes a user-zone file and does no 3-way merge.
8. **`init`, the template, the release bundle and `theme-check` switch to the thin starter together**, in phase D.

## Alternatives considered

| Alternative | Pros | Cons | Why not |
|---|---|---|---|
| Inject routes whenever the file is missing | No opt-in | Re-adds deleted endpoints; prerendered collisions go undetected | Explicit `kit` |
| Platform CSS as source, `@import`ed by the theme | Resolves against theme tokens | Old copies never get it | Precompiled and injected |
| Unlayered `platform.css` | Simple | Order-dependent conflicts with the owner's CSS | Nested layer, with the order declared |
| `ThemeView`-only template props | One shape | Breaks every owner's templates | Today's props plus `view` |
| A theme package now | Template fixes ship | A second package; overrides are unsettled | Left to RFC-0018 |
| `eject` / named overrides | Owners take any file | Brings back the drift | Hooks instead |
| 3-way merge | Owner edits survive | `.astro` conflicts need a person | `.cloudhal-new` copies |

## Consequences

**Positive.**
- Platform fixes reach every project through `npm update`.
- A thin project's platform zone shrinks to configuration.
- Theme heroes get an official header hook.

**Negative.**
- Old copies download platform rules they mostly already have.
- The compiled CSS is a new generated file to keep current.
- `deploy --release` refuses a project that set `platformCss: false`.

**Risks.**
- A fix that changes a value an old copy already declares still does not reach it.
- A block can declare the wrong `overlaysHeader` surface.

Mitigations: release notes, the frozen-fixture assertions, and the contrast check.
