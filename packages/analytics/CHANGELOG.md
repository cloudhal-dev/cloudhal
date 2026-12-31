# @cloudhal/analytics

## 0.21.1

### Patch Changes

- @cloudhal/core-contracts@0.21.1
  - @cloudhal/storage@0.21.1

## 0.21.0

### Patch Changes

- Updated dependencies [62fe0b4]
  - @cloudhal/storage@0.21.0
  - @cloudhal/core-contracts@0.21.0

## 0.20.0

### Patch Changes

- Updated dependencies [b8a2a91]
- Updated dependencies [7914191]
  - @cloudhal/storage@0.20.0
  - @cloudhal/core-contracts@0.20.0

## 0.19.0

### Patch Changes

- Updated dependencies [5b4148c]
- Updated dependencies [2fa0865]
- Updated dependencies [49c355e]
- Updated dependencies [0d396f7]
  - @cloudhal/storage@0.19.0
  - @cloudhal/core-contracts@0.19.0

## 0.18.0

### Patch Changes

- Updated dependencies [2dc60bb]
- Updated dependencies [b7eb589]
- Updated dependencies [269f255]
  - @cloudhal/storage@0.18.0
  - @cloudhal/core-contracts@0.18.0

## 0.17.0

### Patch Changes

- Updated dependencies [adf4ea9]
- Updated dependencies [7deb121]
- Updated dependencies [22373dd]
- Updated dependencies [5d39ee3]
- Updated dependencies [caf59e1]
  - @cloudhal/core-contracts@0.17.0
  - @cloudhal/storage@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [5fcb093]
- Updated dependencies [568aa3c]
- Updated dependencies [12b6d85]
  - @cloudhal/storage@0.16.0
  - @cloudhal/core-contracts@0.16.0

## 0.15.0

### Patch Changes

- Updated dependencies [ad4e395]
- Updated dependencies [4dedce6]
- Updated dependencies [71e5c84]
- Updated dependencies [8ac9694]
- Updated dependencies [e3b28af]
  - @cloudhal/core-contracts@0.15.0
  - @cloudhal/storage@0.15.0

## 0.14.0

### Patch Changes

- bfbb0e9: Agents acting for a person are a crawler class of their own in analytics (RFC-0056 phase D, ADR-0058).
  - New class `agent` (`CrawlerClass`). `UA_TABLE_VERSION` is 2: ChatGPT-User, Claude-User and Perplexity-User, which fetch a page because a person just asked, move from `ai` to `agent`. The class is looked up by the stored name, so older rows of these three show as agents too.
  - On Cloudflare, `verifiedSignalOf(request.cf)` reads the verified-bot signals (`botManagement.verifiedBot`, `botManagement.signedAgent`, `verifiedBotCategory`) and `classifyUserAgent`, `buildRenderEvent` (`verified`) and the beacon handler classify by them before the user agent. A signed agent or the "AI Assistant" category is `agent`; other categories map to `search`, `ai`, `social`, `monitor` or `other`. A verified client whose user agent names no crawler of the same class is stored as `signed-agent` or `verified-*`. A beacon from a verified bot or agent is not counted as a page view (reason `bot` or `agent`); the reply is the same `204`.
  - The signals are read for analytics only: no answer, access check or proof step depends on them (invariant 7). The site Worker's render events pass them on; nothing else reads them.
  - `analytics-event`'s `AnalyticsCrawlerName` description says the name can come from the verified-bot signals (no shape change).
- Updated dependencies [e91447a]
- Updated dependencies [bfbb0e9]
- Updated dependencies [2fd11bf]
- Updated dependencies [1c8f1bc]
- Updated dependencies [abace72]
- Updated dependencies [5223f99]
- Updated dependencies [f80e377]
- Updated dependencies [aebdcc3]
- Updated dependencies [2077754]
- Updated dependencies [197fc9e]
- Updated dependencies [753cca5]
- Updated dependencies [09fbdd3]
- Updated dependencies [c2319ec]
- Updated dependencies [c8a462c]
- Updated dependencies [f0ed39a]
- Updated dependencies [d18c2fc]
- Updated dependencies [1d09c70]
- Updated dependencies [d4f5b67]
  - @cloudhal/core-contracts@0.14.0
  - @cloudhal/storage@0.14.0

## 0.13.0

### Patch Changes

- Updated dependencies [c2ee0b1]
- Updated dependencies [c9b03e4]
- Updated dependencies [15ac095]
  - @cloudhal/core-contracts@0.13.0
  - @cloudhal/storage@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies [71e377e]
- Updated dependencies [4360189]
- Updated dependencies [0fb2f95]
- Updated dependencies [e8eabce]
- Updated dependencies [c0e8651]
- Updated dependencies [fd496b4]
- Updated dependencies [42ee52a]
- Updated dependencies [b16a16e]
  - @cloudhal/storage@0.12.0
  - @cloudhal/core-contracts@0.12.0

## 0.11.0

### Patch Changes

- Updated dependencies [5f4ce1b]
  - @cloudhal/storage@0.11.0
  - @cloudhal/core-contracts@0.11.0

## 0.10.1

### Patch Changes

- @cloudhal/core-contracts@0.10.1
  - @cloudhal/storage@0.10.1

## 0.10.0

### Patch Changes

- Updated dependencies [61825b8]
- Updated dependencies [74d7098]
  - @cloudhal/core-contracts@0.10.0
  - @cloudhal/storage@0.10.0

## 0.9.0

### Patch Changes

- Updated dependencies [3b8e846]
  - @cloudhal/core-contracts@0.9.0
  - @cloudhal/storage@0.9.0

## 0.8.0

### Patch Changes

- Updated dependencies [b6cf70f]
- Updated dependencies [d107895]
  - @cloudhal/core-contracts@0.8.0
  - @cloudhal/storage@0.8.0

## 0.7.3

### Patch Changes

- @cloudhal/core-contracts@0.7.3
  - @cloudhal/storage@0.7.3

## 0.7.2

### Patch Changes

- @cloudhal/core-contracts@0.7.2
  - @cloudhal/storage@0.7.2

## 0.7.1

### Patch Changes

- @cloudhal/core-contracts@0.7.1
  - @cloudhal/storage@0.7.1

## 0.7.0

### Patch Changes

- Updated dependencies [6057871]
- Updated dependencies [d363160]
  - @cloudhal/storage@0.7.0
  - @cloudhal/core-contracts@0.7.0

## 0.6.5

### Patch Changes

- b0ebd95: Slug and name trims run in one linear pass instead of `/^-+|-+$/g` (CodeQL js/polynomial-redos, #168). This covers `slugify`, `foldName` and `slugifyFilename` in core-ts (the new `trimChar` is exported from `@cloudhal/core-ts/names`), heading ids in astro-renderer, and Studio's option, media and entry slugs. Results are unchanged. These trims were already linear in practice, because a run of other characters was collapsed to one `-` first. These inputs were quadratic and are linear now: analytics' `datasetName` on a long run of `_` inside a deployment name; json-render component keys in `fromJsonRender` (`./interop`); trailing whitespace in directive blocks and on comment lines; trailing `/` in request paths (the playground guard and route matching in api, analytics paths, the renderer's link localizing and redirect splats, the docs Worker). The new `trimEndChar` is exported from `@cloudhal/core-ts/names` too.
  
  Also in 0.6.3, with no changeset at the time (#161): Studio's "Not published" badges and its "unknown" scheduler state show their status dot again. They used a Badge variant without a dot colour and rendered no dot.
- Updated dependencies [b0ebd95]
  - @cloudhal/storage@0.6.5
  - @cloudhal/core-contracts@0.6.5

## 0.6.4

### Patch Changes

- @cloudhal/core-contracts@0.6.4
  - @cloudhal/storage@0.6.4

## 0.6.3

### Patch Changes

- @cloudhal/core-contracts@0.6.3
  - @cloudhal/storage@0.6.3

## 0.6.2

### Patch Changes

- 8a30e30: The `./testing` subpath now ships. The published packages pointed `./testing` at `dist/src/testing.js` and `.d.ts`, but the build left those files out, so importing `@cloudhal/{storage,analytics,comments,schedules}/testing` failed with ERR_MODULE_NOT_FOUND. The suites run on your own vitest, 3 or later, which is an optional peer dependency. `@cloudhal/storage`'s Miniflare helpers also load your own `miniflare`, an optional peer of any version. The ranges are wide on purpose. When a direct dependency's optional peer does not match the copy in your project, npm stops with ERESOLVE, even if nothing imports `./testing`. No semver range matches the prerelease miniflare that wrangler currently brings in, so with a narrower range npm would install a second miniflare beside it.
- Updated dependencies [970c8a1]
- Updated dependencies [6cb7945]
- Updated dependencies [8a30e30]
  - @cloudhal/storage@0.6.2
  - @cloudhal/core-contracts@0.6.2

## 0.6.1

### Patch Changes

- @cloudhal/core-contracts@0.6.1
  - @cloudhal/storage@0.6.1

## 0.6.0

### Patch Changes

- Updated dependencies [321e8be]
  - @cloudhal/core-contracts@0.6.0
  - @cloudhal/storage@0.6.0

## 0.5.0

### Patch Changes

- Updated dependencies [672b993]
  - @cloudhal/core-contracts@0.5.0
  - @cloudhal/storage@0.5.0

## 0.4.0

### Patch Changes

- Updated dependencies [c287a09]
  - @cloudhal/core-contracts@0.4.0
  - @cloudhal/storage@0.4.0

## 0.3.13

### Patch Changes

- @cloudhal/core-contracts@0.3.13
  - @cloudhal/storage@0.3.13

## 0.3.12

### Patch Changes

- @cloudhal/core-contracts@0.3.12
  - @cloudhal/storage@0.3.12

## 0.3.11

### Patch Changes

- Updated dependencies [55deb41]
  - @cloudhal/core-contracts@0.3.11
  - @cloudhal/storage@0.3.11

## 0.3.10

### Patch Changes

- @cloudhal/core-contracts@0.3.10
  - @cloudhal/storage@0.3.10

## 0.3.9

### Patch Changes

- @cloudhal/core-contracts@0.3.9
  - @cloudhal/storage@0.3.9

## 0.3.8

### Patch Changes

- @cloudhal/core-contracts@0.3.8
  - @cloudhal/storage@0.3.8

## 0.3.7

### Patch Changes

- @cloudhal/core-contracts@0.3.7
  - @cloudhal/storage@0.3.7

## 0.3.6

### Patch Changes

- @cloudhal/core-contracts@0.3.6
  - @cloudhal/storage@0.3.6

## 0.3.5

### Patch Changes

- @cloudhal/core-contracts@0.3.5
  - @cloudhal/storage@0.3.5

## 0.3.4

### Patch Changes

- @cloudhal/core-contracts@0.3.4
  - @cloudhal/storage@0.3.4

## 0.3.3

### Patch Changes

- @cloudhal/core-contracts@0.3.3
  - @cloudhal/storage@0.3.3

## 0.3.2

### Patch Changes

- @cloudhal/core-contracts@0.3.2
  - @cloudhal/storage@0.3.2

## 0.3.1

### Patch Changes

- Updated dependencies [4a46df0]
  - @cloudhal/storage@0.3.1
  - @cloudhal/core-contracts@0.3.1

## 0.3.0

### Patch Changes

- Updated dependencies [c70d3fa]
  - @cloudhal/storage@0.3.0
  - @cloudhal/core-contracts@0.3.0

## 0.2.0

### Patch Changes

- @cloudhal/core-contracts@0.2.0
  - @cloudhal/storage@0.2.0

## 0.1.1

### Patch Changes

- @cloudhal/core-contracts@0.1.1
  - @cloudhal/storage@0.1.1

## 0.1.0

Initial public release. See the [README](https://github.com/cloudhal-dev/cloudhal#readme) and the [docs](https://github.com/cloudhal-dev/cloudhal/tree/main/docs).
