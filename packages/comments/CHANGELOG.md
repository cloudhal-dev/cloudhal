# @cloudhal/comments

## 0.14.0

### Patch Changes

- 42d536f: Browser-agent readiness on sites (RFC-0056 phase A, ADR-0058).
  - Every visitor HTML response, preview and status page now sends `Permissions-Policy: tools=()` (`csp.ts`'s `TOOLS_POLICY`, `withToolsPolicy`, `addToolsPolicy`), added to a policy a route already set rather than sent twice; static builds write it into `_headers`. No page offers WebMCP tools yet; browsers without WebMCP skip the feature with a console warning.
  - The comment and report forms' `website` honeypot moves out of the `<form>` into a sibling (`data-hp-for`), still `aria-hidden` and out of the tab order. The comments module joins it to its form (`form` attribute) after the first trusted input event there, so a plain post or a browser agent filling the form's named controls never carries it. A post without it is treated as before; a filled one is still dropped.
  - The kit head links the locale's `llms.txt` (`<link rel="alternate" type="text/plain">`, `HeadMeta.llms`) only when kit mode serves it, and the home page's WebSite JSON-LD gains a `SearchAction` (`/search?q={search_term_string}`) only when site search answers.
  - `render_page` gains the `agent` check group (`RENDER_CHECK_GROUPS`, each such check marked `group: "agent"`): `agent-name` (links, buttons and widgets without an accessible name), `agent-autocomplete` (values outside HTML's autofill grammar), `agent-occluded` (a control covered at its centre point), `agent-cls` (layout shift above 0.1 before the page settled) and `agent-tool-form` (a `<form toolname>` with a bad or duplicate name, no `tooldescription`, fields without `toolparamdescription`, text over Chrome's budgets, or `toolautosubmit` on a form that asks for personal data or consent). They are warnings; the Chrome tier runs them on the gallery as failures.
- a68a949: The text rules reader forms need come first (RFC-0053 P6a, stage A).
  - **`email` without a regex.** The surface `email` check is now a linear scanner that accepts exactly what the old pattern did (`isSurfaceEmail`). The old pattern backtracked on long runs of dots, and reader forms will run it on posted text (hard rule 13).
  - **`daysBetween` and `age`.** Two new surface functions count whole days and completed years between `YYYY-MM-DD` dates. A missing date is today: the request's date on the server (`ResolveContext.today`) and the reader's in the browser.
  - **`surface.14.js`** (`surface.13.js` stays an alias) carries the same scanner and functions.
  - **The deny-list.** `formSensitiveWord` finds words that ask for credentials or payment data, in eight languages, through whole words and a few stems (`FORM_DENY_LIST_VERSION` 1). Stage B's form checks will refuse them.
  - **`@cloudhal/core-ts/text-fold`.** The folding helpers (`foldForMatch`, `foldLoose`, `wordTokens`, `compileWordList`, `matchesWordList`, plus the new `matchedEntry`) moved here from `@cloudhal/comments`, which re-exports them unchanged.
- Updated dependencies [18de2cc]
- Updated dependencies [e868322]
- Updated dependencies [c86686e]
- Updated dependencies [c83a7ac]
- Updated dependencies [71f55df]
- Updated dependencies [740ddf3]
- Updated dependencies [bd85cec]
- Updated dependencies [af5457c]
- Updated dependencies [8394dee]
- Updated dependencies [5d1812f]
- Updated dependencies [2fd11bf]
- Updated dependencies [a68a949]
- Updated dependencies [08be825]
- Updated dependencies [ab981e3]
- Updated dependencies [68a935f]
- Updated dependencies [8797e8d]
- Updated dependencies [14f6ddc]
- Updated dependencies [48b8f9a]
- Updated dependencies [2618346]
- Updated dependencies [67428d0]
- Updated dependencies [68098bd]
- Updated dependencies [0b13769]
- Updated dependencies [6722127]
- Updated dependencies [58b2318]
- Updated dependencies [b80afd2]
  - @cloudhal/core-ts@0.14.0
  - @cloudhal/core-contracts@0.14.0
  - @cloudhal/storage@0.14.0

## 0.13.0

### Patch Changes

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
  - @cloudhal/storage@0.13.0

## 0.12.0

### Patch Changes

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

## 0.11.0

### Patch Changes

- Updated dependencies [74ba722]
- Updated dependencies [5f4ce1b]
- Updated dependencies [107365c]
  - @cloudhal/core-ts@0.11.0
  - @cloudhal/storage@0.11.0
  - @cloudhal/core-contracts@0.11.0

## 0.10.1

### Patch Changes

- @cloudhal/core-contracts@0.10.1
  - @cloudhal/core-ts@0.10.1
  - @cloudhal/storage@0.10.1

## 0.10.0

### Patch Changes

- Updated dependencies [61825b8]
- Updated dependencies [74d7098]
  - @cloudhal/core-contracts@0.10.0
  - @cloudhal/core-ts@0.10.0
  - @cloudhal/storage@0.10.0

## 0.9.0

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
  - @cloudhal/storage@0.9.0

## 0.8.0

### Patch Changes

- Updated dependencies [dc519c0]
- Updated dependencies [b6cf70f]
- Updated dependencies [d107895]
  - @cloudhal/core-ts@0.8.0
  - @cloudhal/core-contracts@0.8.0
  - @cloudhal/storage@0.8.0

## 0.7.3

### Patch Changes

- Updated dependencies [5cb0a5d]
  - @cloudhal/core-ts@0.7.3
  - @cloudhal/core-contracts@0.7.3
  - @cloudhal/storage@0.7.3

## 0.7.2

### Patch Changes

- Updated dependencies [060a9c8]
  - @cloudhal/core-ts@0.7.2
  - @cloudhal/core-contracts@0.7.2
  - @cloudhal/storage@0.7.2

## 0.7.1

### Patch Changes

- Updated dependencies [24fe76b]
  - @cloudhal/core-ts@0.7.1
  - @cloudhal/core-contracts@0.7.1
  - @cloudhal/storage@0.7.1

## 0.7.0

### Patch Changes

- Updated dependencies [6057871]
- Updated dependencies [d363160]
  - @cloudhal/storage@0.7.0
  - @cloudhal/core-ts@0.7.0
  - @cloudhal/core-contracts@0.7.0

## 0.6.5

### Patch Changes

- b0ebd95: Slug and name trims run in one linear pass instead of `/^-+|-+$/g` (CodeQL js/polynomial-redos, #168). This covers `slugify`, `foldName` and `slugifyFilename` in core-ts (the new `trimChar` is exported from `@cloudhal/core-ts/names`), heading ids in astro-renderer, and Studio's option, media and entry slugs. Results are unchanged. These trims were already linear in practice, because a run of other characters was collapsed to one `-` first. These inputs were quadratic and are linear now: analytics' `datasetName` on a long run of `_` inside a deployment name; json-render component keys in `fromJsonRender` (`./interop`); trailing whitespace in directive blocks and on comment lines; trailing `/` in request paths (the playground guard and route matching in api, analytics paths, the renderer's link localizing and redirect splats, the docs Worker). The new `trimEndChar` is exported from `@cloudhal/core-ts/names` too.
  
  Also in 0.6.3, with no changeset at the time (#161): Studio's "Not published" badges and its "unknown" scheduler state show their status dot again. They used a Badge variant without a dot colour and rendered no dot.
- Updated dependencies [b0ebd95]
- Updated dependencies [b0ebd95]
- Updated dependencies [c15218e]
  - @cloudhal/core-ts@0.6.5
  - @cloudhal/storage@0.6.5
  - @cloudhal/core-contracts@0.6.5

## 0.6.4

### Patch Changes

- @cloudhal/core-contracts@0.6.4
  - @cloudhal/core-ts@0.6.4
  - @cloudhal/storage@0.6.4

## 0.6.3

### Patch Changes

- @cloudhal/core-contracts@0.6.3
  - @cloudhal/core-ts@0.6.3
  - @cloudhal/storage@0.6.3

## 0.6.2

### Patch Changes

- 8a30e30: The `./testing` subpath now ships. The published packages pointed `./testing` at `dist/src/testing.js` and `.d.ts`, but the build left those files out, so importing `@cloudhal/{storage,analytics,comments,schedules}/testing` failed with ERR_MODULE_NOT_FOUND. The suites run on your own vitest, 3 or later, which is an optional peer dependency. `@cloudhal/storage`'s Miniflare helpers also load your own `miniflare`, an optional peer of any version. The ranges are wide on purpose. When a direct dependency's optional peer does not match the copy in your project, npm stops with ERESOLVE, even if nothing imports `./testing`. No semver range matches the prerelease miniflare that wrangler currently brings in, so with a narrower range npm would install a second miniflare beside it.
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
  - @cloudhal/core-contracts@0.6.2

## 0.6.1

### Patch Changes

- Updated dependencies [40dbfcb]
- Updated dependencies [028f396]
  - @cloudhal/core-ts@0.6.1
  - @cloudhal/core-contracts@0.6.1
  - @cloudhal/storage@0.6.1

## 0.6.0

### Patch Changes

- Updated dependencies [321e8be]
- Updated dependencies [3e93878]
- Updated dependencies [90d0828]
- Updated dependencies [84c6d94]
  - @cloudhal/core-contracts@0.6.0
  - @cloudhal/core-ts@0.6.0
  - @cloudhal/storage@0.6.0

## 0.5.0

### Patch Changes

- Updated dependencies [672b993]
- Updated dependencies [cc263c3]
- Updated dependencies [92d3362]
- Updated dependencies [bd5af88]
  - @cloudhal/core-contracts@0.5.0
  - @cloudhal/core-ts@0.5.0
  - @cloudhal/storage@0.5.0

## 0.4.0

### Patch Changes

- Updated dependencies [c287a09]
- Updated dependencies [3c4453e]
  - @cloudhal/core-contracts@0.4.0
  - @cloudhal/core-ts@0.4.0
  - @cloudhal/storage@0.4.0

## 0.3.13

### Patch Changes

- Updated dependencies [6a39c6d]
  - @cloudhal/core-ts@0.3.13
  - @cloudhal/core-contracts@0.3.13
  - @cloudhal/storage@0.3.13

## 0.3.12

### Patch Changes

- Updated dependencies [84d1fc3]
  - @cloudhal/core-ts@0.3.12
  - @cloudhal/core-contracts@0.3.12
  - @cloudhal/storage@0.3.12

## 0.3.11

### Patch Changes

- Updated dependencies [55deb41]
- Updated dependencies [2d0a257]
- Updated dependencies [4cd475d]
  - @cloudhal/core-contracts@0.3.11
  - @cloudhal/core-ts@0.3.11
  - @cloudhal/storage@0.3.11

## 0.3.10

### Patch Changes

- @cloudhal/core-contracts@0.3.10
  - @cloudhal/core-ts@0.3.10
  - @cloudhal/storage@0.3.10

## 0.3.9

### Patch Changes

- @cloudhal/core-contracts@0.3.9
  - @cloudhal/core-ts@0.3.9
  - @cloudhal/storage@0.3.9

## 0.3.8

### Patch Changes

- @cloudhal/core-contracts@0.3.8
  - @cloudhal/core-ts@0.3.8
  - @cloudhal/storage@0.3.8

## 0.3.7

### Patch Changes

- @cloudhal/core-contracts@0.3.7
  - @cloudhal/core-ts@0.3.7
  - @cloudhal/storage@0.3.7

## 0.3.6

### Patch Changes

- @cloudhal/core-contracts@0.3.6
  - @cloudhal/core-ts@0.3.6
  - @cloudhal/storage@0.3.6

## 0.3.5

### Patch Changes

- @cloudhal/core-contracts@0.3.5
  - @cloudhal/core-ts@0.3.5
  - @cloudhal/storage@0.3.5

## 0.3.4

### Patch Changes

- @cloudhal/core-contracts@0.3.4
  - @cloudhal/core-ts@0.3.4
  - @cloudhal/storage@0.3.4

## 0.3.3

### Patch Changes

- @cloudhal/core-contracts@0.3.3
  - @cloudhal/core-ts@0.3.3
  - @cloudhal/storage@0.3.3

## 0.3.2

### Patch Changes

- @cloudhal/core-contracts@0.3.2
  - @cloudhal/core-ts@0.3.2
  - @cloudhal/storage@0.3.2

## 0.3.1

### Patch Changes

- Updated dependencies [4a46df0]
  - @cloudhal/storage@0.3.1
  - @cloudhal/core-ts@0.3.1
  - @cloudhal/core-contracts@0.3.1

## 0.3.0

### Patch Changes

- Updated dependencies [c70d3fa]
  - @cloudhal/storage@0.3.0
  - @cloudhal/core-ts@0.3.0
  - @cloudhal/core-contracts@0.3.0

## 0.2.0

### Patch Changes

- Updated dependencies [6612f2c]
- Updated dependencies [82fa917]
  - @cloudhal/core-ts@0.2.0
  - @cloudhal/core-contracts@0.2.0
  - @cloudhal/storage@0.2.0

## 0.1.1

### Patch Changes

- @cloudhal/core-contracts@0.1.1
  - @cloudhal/core-ts@0.1.1
  - @cloudhal/storage@0.1.1

## 0.1.0

Initial public release. See the [README](https://github.com/cloudhal-dev/cloudhal#readme) and the [docs](https://github.com/cloudhal-dev/cloudhal/tree/main/docs).
