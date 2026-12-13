# Cloudhal blog starter

Created by `cloudhal init`. Pages, posts, categories, tags and redirects live in `.cloudhal/` (SQLite + blobs); this project only holds the theme: `src/components`, `src/styles`, `src/theme.ts` (the theme's components), `src/settings.ts` (design settings and theme settings), `src/strings.ts` (the theme's own words) and static files in `public/` (the favicon: `favicon.svg` plus a 16/32 px `favicon.ico` for older browsers and `/favicon.ico` requests; replace both with your own). Deployed, `public/` files are Workers static assets, answered before the Site Worker runs, so they never count as renders in analytics.

```bash
npm run dev       # live preview of the current graph (drafts visible)
npm run snapshot  # freeze the current state
npm run build     # static HTML from the published (or latest) snapshot
```

The same scripts run with `pnpm`, `yarn` or `bun run`; `npx cloudhal <command>` (or `pnpm cloudhal`, `yarn cloudhal`, `bunx cloudhal`) reaches every other command. Installing with pnpm 12 needs `pnpm-workspace.yaml`'s `allowBuilds` (written by `cloudhal init`) and with bun the `trustedDependencies` in `package.json`: SQLite, esbuild and workerd build or download their binaries when installed.

## What to commit
Everything but `.gitignore`'s list. `cloudhal.json` holds the project's settings (the site id, custom domains, analytics, comments …) and goes with the project; the content itself lives in `.cloudhal/`, which stays on your machine (or in the deployment: `cloudhal push` / `pull`). Secrets never go in `cloudhal.json`: `cloudhal deploy` keeps them in `.cloudhal/deploy/`.

To keep the content with the project as well, export it to a file and commit that file: `cloudhal export --out content/site.cloudhal`. A fresh clone then runs `cloudhal import content/site.cloudhal` before working; a clone that imported an earlier version picks up a newer one with `cloudhal import content/site.cloudhal --replace` ([site archives](https://cloudhal.dev/docs/guides/site-archives)).

`cloudhal.json` → `domains.site` (set with `cloudhal domain set <hostname>`) is also the address a static build (`cloudhal build`) writes into canonical links, the sitemap, feeds and `robots.txt`.

## Routes
The routes, the layout and the platform CSS come from `@cloudhal/astro-renderer` (the thin layout, RFC-0050): `kit` in `astro.config.mjs` switches them on, so this project has no `src/pages/` of its own. A page of your own still goes in `src/pages/` and wins over the catch-all for its path; giving it a path the kit serves (`/rss.xml`, `/[...path]` …) fails the build, naming both files.
- `/[...path]` — pages at their path, posts at their collection's permalink (`/<collection>/<slug>` unless Studio's Site settings › Collections or the `set_collection_permalink` tool moves them, e.g. to `/blog/<slug>`, with a 301 from the old URLs), category and tag archives at `/category/<slug>` and `/tag/<slug>` (`/page/<n>` for older posts). Anything else follows the site's redirects (301), answers 410 for a retired term, or 404. Each view is drawn by the templates in `src/theme.ts` (`templates`, `components`, `blocks`).
- Every view sits inside `KitLayout` (`@cloudhal/astro-renderer/components/KitLayout.astro`): the document, the header and its phone menu, the footer, the announcement and consent bars, the preview and translation notices and the search modal, from the site's data. `layout` in `src/theme.ts` wraps it and fills its slots with your own markup: `head`, `header` (replaces the header), `before-main`, `footer-region`, `footer` (replaces the footer) and `body-end`. Its words come from the kit's catalog in every Studio language; a word in `src/strings.ts` with the same key replaces it, and the site's `strings` setting goes over both.
- `kit.routes` switches the endpoints: `rss` (the site feed and a feed per category and tag, `/category/<slug>/rss.xml`), `sitemap`, `robots`, `llms` (`llms.txt`) and `search` (`search.json`, the search modal's answers, RFC-0029, where the deployment answers searches: `cloudhal dev`, the Cloudflare Site Worker). Cloudhal's `/_cloudhal/search.2.js` wires the modal; without it the header form opens `/search`.

## Styles (`src/styles`)
`global.css` (imported by `KitLayout` through `virtual:cloudhal/theme-styles`) loads Tailwind, `fonts.css`, `font-fallbacks.css`, the design tokens (`@cloudhal/astro-renderer/styles/tokens.css`: the `@theme` colors and the font pairings), this theme's own files in `styles/features/` (`prose.css`, `article.css`, `search.css`) and last `site.css`, your own CSS. `source("..")` on the Tailwind import is relative to `global.css`, so that import stays there.

The CSS for Cloudhal's own markup (sections, blocks, the header and menus, motion, search, comments …) is `platform.css`, which the integration adds to every page in the cascade layer `components.cloudhal`. Your unlayered CSS and Tailwind's utilities win over it, so a rule in `site.css` restyles any of it without `!important`. The reader's motion settings live there too: the theme animates nothing itself. An animation of your own is unlayered, so the reader's pause cannot stop it: put it under `@media (prefers-reduced-motion: no-preference)` and pause it with `:root[data-ch-motion-paused] .your-class { animation-play-state: paused; }`.

Fonts are self-hosted under `public/fonts/v1/` and cached for a year (`public/_headers`): files never change under a path, so a new font set goes in `public/fonts/v2/`. Each web font in the pairing stacks is followed by a metric-matched fallback from `font-fallbacks.css` (a system font scaled to the web font's width, ascent and descent), so the swap when the web font arrives does not move the text. That file is generated: after changing a font, run `pnpm fonts:fallbacks` in the monorepo.

**Inline styles and scripts are blocked.** The site's Content-Security-Policy allows only stylesheets and scripts served as files (`style-src 'self'`, `script-src 'self'`). Your CSS goes in `src/styles/` or a component's `<style>`, which Astro bundles into a file. A `<style>` in the `head` or `bodyEnd` hook is left out, with a warning. Astro's `transition:*` directives and `client:*` islands emit inline style or script, which the policy blocks. Use `@view-transition` and `view-transition-name` in CSS instead (the `pageTransition` setting already does this). `style=` attributes still work.

## Theme settings (`src/settings.ts`)
- `ARCHIVE_PAGE_SIZE` — posts per archive page (20).
- `NAV_CATEGORIES` — append top-level categories (by position) to the header after the pages; `false` for a pages-only menu.
- `RELATED_POSTS` — how many related posts to show under an article (0 hides the list).
- `collectionIndex` — the index page a collection's menu entry links to (`undefined`: Cloudhal's default, the page at the collection's prefix).

## Blocks (`src/blocks.ts`)
Typed blocks (RFC-0015) go in page sections and inside article and rich-text bodies. Cloudhal ships `callout`, `button`, `embed` and `faq`; this theme adds `testimonial`.
- **Declare** a type in `src/blocks.ts` (`blockTypes`): a plain English name shared by every theme (`pricing-table`, never `mytheme-pricing`), where it may go, its props in the JSON Schema subset, whether it wraps text, and an example. The file is data only, with type imports only (`import type { BlockType }`); the CLI checks every type.
- **Names.** Names starting with `ch-` belong to Cloudhal's future built-ins: `cloudhal deploy` and `cloudhal dev` refuse a theme type named `ch-…` or named like a built-in. A name that is a lowercased surface primitive (`card` beside `Card`) works, and `cloudhal doctor` warns about it. If a built-in ever takes a name your theme used, the site draws the built-in and logs `cloudhal.block_name_conflict` instead of failing. To rename a type, change it in `src/blocks.ts` and `theme.ts`, then move the stored content with `cloudhal blocks rename <old> <new>` (add `--dry-run` first, and `--remote` for the deployed site after deploying the new name). It writes drafts and one snapshot; review the diff and publish.
- **Render** it with a component in `theme.ts` → `blocks` (`{ testimonial: Testimonial }`). The component gets `{ props, content, contentHtml, media }`. `contentHtml` is the wrapped text, already rendered safely; props are checked against the type first. A built-in may be listed there too, to restyle it.
- `embed` shows a link card; Cloudhal's small player module turns it into the YouTube (no-cookie) or Vimeo player on click, and the page's CSP allows those two frames only where a video is shown. The kit's page route sets `x-cloudhal-embeds` for that (`usesEmbeds`); a route of your own that shows embeds sets it too.
- `cloudhal studio` and `cloudhal mcp` read the file, so Studio's forms and `/` menu and agents (`list_block_types`) offer the type. `cloudhal deploy` checks it and bundles it into the admin Worker.

## Design settings (`src/settings.ts`)
What Studio's Settings › Appearance, agents (`set_theme_settings`) and the generator may change about the look (RFC-0017): brand, link, background and text colors, the typeface and the corners. The file is data only, in the same JSON Schema subset as block props, with `x-contrast` rules that hold color pairs to WCAG AA and `x-labels` for the choices' words. `KitLayout` turns the site's values into `--ch-*` CSS variables and `data-ch-*` attributes (`themeVariables`), and `platform.css` and the theme's stylesheets use them. Add a setting by declaring it here and using its variable or attribute in your CSS.

## Analytics
Themes need nothing for analytics (RFC-0006). Deployed with `cloudhal deploy`, the Site Worker adds the first-party script tag to published pages while analytics are on (`cloudhal.json` → `analytics`, then per site in Studio). `cloudhal dev` records your own visits only with `"dev": true` in that block, which `astro.config.mjs` passes to the `cloudhal()` integration. Static builds (`cloudhal build`) carry no script. What is collected, and a paragraph for your privacy policy: `docs/guides/analytics-privacy.md` in the Cloudhal repository.

## Redirects in static builds
A static host cannot be told to answer with a status code by HTML alone. `cloudhal build` therefore writes each redirected path as a small meta-refresh page and also writes `dist/_redirects`, which Cloudflare (Workers/Pages static assets) and Netlify turn into real 301s. Deployed with `cloudhal deploy`, the Site Worker answers redirects itself.

## Upgrading Cloudhal
Run `npx @cloudhal/cli@latest upgrade`, then the install command it prints and `npx cloudhal doctor`. Which files are yours, which are Cloudhal's, and what each release keeps stable: [Upgrading](https://cloudhal.dev/docs/start/upgrading). Put your own CSS in `src/styles/site.css`.
