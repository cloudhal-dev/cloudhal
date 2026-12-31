# create-cloudhal

## 0.21.1

### Patch Changes

- Updated dependencies [dfaa3c2]
- Updated dependencies [5e1cc8c]
  - @cloudhal/cli@0.21.1

## 0.21.0

### Patch Changes

- Updated dependencies [87cfd7c]
  - @cloudhal/cli@0.21.0

## 0.20.0

### Patch Changes

- 2bda914: Callouts and field errors are readable in the dark scheme. A callout had a fixed light background under light text (1.1:1); its tone is now a tint over the page's own colour, and error text follows the scheme. New projects also get readable corrections and search highlights. A project with its own copy of `blocks.css`, `article.css` or `search.css` keeps its copy: change `bg-sky-50` to `bg-sky-500/10` there, and the other tones the same way.
- Updated dependencies [68dae03]
- Updated dependencies [5acf666]
- Updated dependencies [7914191]
  - @cloudhal/cli@0.20.0

## 0.19.0

### Patch Changes

- Updated dependencies [1596cd5]
- Updated dependencies [19e1bb5]
- Updated dependencies [d2a6529]
- Updated dependencies [7c17561]
- Updated dependencies [5b4148c]
- Updated dependencies [7c40a2d]
- Updated dependencies [f0d436e]
- Updated dependencies [49c355e]
- Updated dependencies [0be1683]
- Updated dependencies [b202344]
- Updated dependencies [e6ecdaa]
- Updated dependencies [b9f9946]
- Updated dependencies [dbe8295]
- Updated dependencies [0d396f7]
  - @cloudhal/cli@0.19.0

## 0.18.0

### Patch Changes

- Updated dependencies [96c0a75]
- Updated dependencies [b7eb589]
- Updated dependencies [2a9162a]
  - @cloudhal/cli@0.18.0

## 0.17.0

### Patch Changes

- Updated dependencies [adf4ea9]
- Updated dependencies [22373dd]
- Updated dependencies [e5f6ca1]
- Updated dependencies [b65e32f]
- Updated dependencies [5d39ee3]
  - @cloudhal/cli@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [ae4d57b]
- Updated dependencies [568aa3c]
- Updated dependencies [6d6d981]
- Updated dependencies [3456f87]
- Updated dependencies [eb54d35]
  - @cloudhal/cli@0.16.0

## 0.15.0

### Patch Changes

- Updated dependencies [f8fccdb]
- Updated dependencies [ad4e395]
- Updated dependencies [8ac9694]
  - @cloudhal/cli@0.15.0

## 0.14.0

### Minor Changes

- c86686e: New projects render surfaces in markup 2 (RFC-0052 §6): the blog starter's `src/theme.ts` sets `markup: 2`, so Tabs draw as a real tablist driven by the small `tabs` module. Existing projects stay on markup 1 until they add `markup: 2` to their own `defineTheme`.

### Patch Changes

- Updated dependencies [18de2cc]
- Updated dependencies [e91447a]
- Updated dependencies [c24b227]
- Updated dependencies [6bf3219]
- Updated dependencies [af5457c]
- Updated dependencies [68a935f]
- Updated dependencies [b1353bd]
- Updated dependencies [1c8f1bc]
- Updated dependencies [f180f4f]
- Updated dependencies [afd35f6]
- Updated dependencies [5430712]
- Updated dependencies [9b9096d]
- Updated dependencies [7755c12]
- Updated dependencies [f80e377]
- Updated dependencies [649d8e1]
- Updated dependencies [3fe3705]
- Updated dependencies [b27f64e]
- Updated dependencies [fd94d62]
- Updated dependencies [d714428]
- Updated dependencies [f0ed39a]
- Updated dependencies [f8c91ab]
- Updated dependencies [8797e8d]
- Updated dependencies [93e36e4]
- Updated dependencies [27e0b3c]
- Updated dependencies [594004a]
- Updated dependencies [c86686e]
  - @cloudhal/cli@0.14.0

## 0.13.0

### Minor Changes

- eecef17: `npm create cloudhal` projects get the RFC-0049 project guide that `cloudhal init` now writes: `cloudhal.ownership.json`, `AGENTS.md` with the managed agent rules, `CLAUDE.md`, the `cloudhal-theme-block` and `cloudhal-site-upgrade` skills, and `src/styles/site.css` for your own CSS.
- 8ca81b7: New projects use the thin layout (RFC-0050 phase D). The blog starter that `cloudhal init` and `npm create cloudhal` copy keeps only its theme: `src/theme.ts` (`defineTheme` with the templates, section components and block components), `src/settings.ts` (the design settings and the data hooks `ARCHIVE_PAGE_SIZE`, `NAV_CATEGORIES`, `RELATED_POSTS` and `collectionIndex`, moved from `theme.ts`), its components, words, fonts, block types and the theme's own CSS. `astro.config.mjs` switches on kit mode, so `@cloudhal/astro-renderer` serves the routes, the endpoints, the layout and the locale middleware, and its `platform.css` styles Cloudhal's markup. `src/pages/`, `src/middleware.ts` and 17 stylesheets in `src/styles/features/` are gone; `global.css` imports the tokens from `@cloudhal/astro-renderer/styles/tokens.css`. New sites render the same pages as before, pixel for pixel, with a compiled stylesheet about 45% smaller.
  
  **Existing projects keep working unchanged.** Their own routes, layout and stylesheets stay where they are, `upgrade` never writes them, and `cloudhal deploy` builds them as they are. The starter index keeps the removed paths with their hooks, so `cloudhal info` and `cloudhal doctor` treat them as before.
  
  - `deploy --release` refuses a project with its own routes as before; the message now says it has the older release layout and to deploy it with `cloudhal deploy`.
  - The managed block in `AGENTS.md` lists only the thin starter's platform files (with a line for an older project's copies); the marker stays `v=1`. The `cloudhal-site-upgrade` skill names the same files.
  - The template sync removes the template's routes, middleware and package stylesheets, and its pull request says why.

### Patch Changes

- Updated dependencies [1cf292b]
- Updated dependencies [c639669]
- Updated dependencies [16505fa]
- Updated dependencies [ff334fc]
- Updated dependencies [9ab09e1]
- Updated dependencies [b6817d2]
- Updated dependencies [0f5f225]
- Updated dependencies [7d1188f]
- Updated dependencies [eecef17]
- Updated dependencies [2ba1204]
- Updated dependencies [4d3a123]
- Updated dependencies [8ca81b7]
- Updated dependencies [6c7c29c]
- Updated dependencies [8ea7b1b]
  - @cloudhal/cli@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies [ae08828]
- Updated dependencies [1cde17d]
- Updated dependencies [1c187a4]
- Updated dependencies [b456c34]
- Updated dependencies [ec7ea96]
- Updated dependencies [f215f7d]
- Updated dependencies [e8eabce]
- Updated dependencies [fd496b4]
- Updated dependencies [0842229]
- Updated dependencies [4e175b1]
- Updated dependencies [42ee52a]
- Updated dependencies [be8f768]
- Updated dependencies [daf3dad]
- Updated dependencies [88ebb41]
- Updated dependencies [d53e5c0]
- Updated dependencies [43e6199]
  - @cloudhal/cli@0.12.0

## 0.11.0

### Patch Changes

- Updated dependencies [f4eee27]
- Updated dependencies [0c9ceb9]
- Updated dependencies [d4f0dcf]
- Updated dependencies [25e3632]
  - @cloudhal/cli@0.11.0

## 0.10.1

### Patch Changes

- Updated dependencies [3333de5]
  - @cloudhal/cli@0.10.1

## 0.10.0

### Patch Changes

- Updated dependencies [f41802b]
- Updated dependencies [49720db]
- Updated dependencies [74d7098]
- Updated dependencies [9501d81]
  - @cloudhal/cli@0.10.0

## 0.9.0

### Patch Changes

- Updated dependencies [bb43a16]
  - @cloudhal/cli@0.9.0

## 0.8.0

### Patch Changes

- Updated dependencies [dc519c0]
  - @cloudhal/cli@0.8.0

## 0.7.3

### Patch Changes

- Updated dependencies [403043b]
  - @cloudhal/cli@0.7.3

## 0.7.2

### Patch Changes

- Updated dependencies [8526116]
- Updated dependencies [6de8d67]
- Updated dependencies [060a9c8]
  - @cloudhal/cli@0.7.2

## 0.7.1

### Patch Changes

- Updated dependencies [24fe76b]
  - @cloudhal/cli@0.7.1

## 0.7.0

### Patch Changes

- Updated dependencies [6057871]
- Updated dependencies [d363160]
- Updated dependencies [e6fe6eb]
  - @cloudhal/cli@0.7.0

## 0.6.5

### Patch Changes

- Updated dependencies [b0ebd95]
- Updated dependencies [c15218e]
  - @cloudhal/cli@0.6.5

## 0.6.4

### Patch Changes

- Updated dependencies [471087a]
- Updated dependencies [b073595]
  - @cloudhal/cli@0.6.4

## 0.6.3

### Patch Changes

- Updated dependencies [1dd79c2]
- Updated dependencies [7dddd88]
- Updated dependencies [b347d4a]
- Updated dependencies [f6bb8cb]
- Updated dependencies [28e9406]
  - @cloudhal/cli@0.6.3

## 0.6.2

### Patch Changes

- Updated dependencies [d91ef8f]
- Updated dependencies [330b650]
- Updated dependencies [2c18a7c]
- Updated dependencies [33ae911]
- Updated dependencies [68cd5a1]
  - @cloudhal/cli@0.6.2

## 0.6.1

### Patch Changes

- Updated dependencies [40dbfcb]
- Updated dependencies [4103a32]
- Updated dependencies [92c3867]
  - @cloudhal/cli@0.6.1

## 0.6.0

### Patch Changes

- Updated dependencies [5aced9a]
- Updated dependencies [3e93878]
- Updated dependencies [2e89658]
  - @cloudhal/cli@0.6.0

## 0.5.0

### Patch Changes

- Updated dependencies [0ba1e01]
- Updated dependencies [cc263c3]
- Updated dependencies [92d3362]
- Updated dependencies [05274d3]
  - @cloudhal/cli@0.5.0

## 0.4.0

### Patch Changes

- Updated dependencies [7f88a5a]
- Updated dependencies [f755ce6]
- Updated dependencies [f9062ce]
  - @cloudhal/cli@0.4.0

## 0.3.13

### Patch Changes

- Updated dependencies [6a39c6d]
  - @cloudhal/cli@0.3.13

## 0.3.12

### Patch Changes

- Updated dependencies [c2b3f2e]
- Updated dependencies [bc096b2]
  - @cloudhal/cli@0.3.12

## 0.3.11

### Patch Changes

- Updated dependencies [25b002c]
- Updated dependencies [55deb41]
- Updated dependencies [2d0a257]
- Updated dependencies [4cd475d]
- Updated dependencies [1d7998a]
- Updated dependencies [bb15690]
  - @cloudhal/cli@0.3.11

## 0.3.10

### Patch Changes

- Updated dependencies [46f59d5]
- Updated dependencies [c2cd92e]
  - @cloudhal/cli@0.3.10

## 0.3.9

### Patch Changes

- Updated dependencies [348a00a]
- Updated dependencies [304246e]
- Updated dependencies [6f002de]
  - @cloudhal/cli@0.3.9

## 0.3.8

### Patch Changes

- Updated dependencies [f646b76]
- Updated dependencies [da8fe6f]
- Updated dependencies [da8fe6f]
  - @cloudhal/cli@0.3.8

## 0.3.7

### Patch Changes

- Updated dependencies [0d6b49d]
  - @cloudhal/cli@0.3.7

## 0.3.6

### Patch Changes

- Updated dependencies [950fb3d]
  - @cloudhal/cli@0.3.6

## 0.3.5

### Patch Changes

- Updated dependencies [0a6ac44]
  - @cloudhal/cli@0.3.5

## 0.3.4

### Patch Changes

- Updated dependencies [94ca22c]
  - @cloudhal/cli@0.3.4

## 0.3.3

### Patch Changes

- Updated dependencies [54a524c]
  - @cloudhal/cli@0.3.3

## 0.3.2

### Patch Changes

- Updated dependencies [b2dfe81]
  - @cloudhal/cli@0.3.2

## 0.3.1

### Patch Changes

- Updated dependencies [4a46df0]
  - @cloudhal/cli@0.3.1

## 0.3.0

### Patch Changes

- Updated dependencies [346781b]
  - @cloudhal/cli@0.3.0

## 0.2.0

### Patch Changes

- Updated dependencies [01e3ccd]
- Updated dependencies [6612f2c]
  - @cloudhal/cli@0.2.0

## 0.1.1

### Patch Changes

- @cloudhal/cli@0.1.1

## 0.1.0

Initial public release. See the [README](https://github.com/cloudhal-dev/cloudhal#readme) and the [docs](https://github.com/cloudhal-dev/cloudhal/tree/main/docs).
