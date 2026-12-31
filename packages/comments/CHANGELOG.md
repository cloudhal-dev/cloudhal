# @cloudhal/comments

## 0.21.1

### Patch Changes

- @cloudhal/core-contracts@0.21.1
  - @cloudhal/core-ts@0.21.1
  - @cloudhal/storage@0.21.1

## 0.21.0

### Patch Changes

- Updated dependencies [62fe0b4]
  - @cloudhal/storage@0.21.0
  - @cloudhal/core-ts@0.21.0
  - @cloudhal/core-contracts@0.21.0

## 0.20.0

### Patch Changes

- Updated dependencies [b8a2a91]
- Updated dependencies [68dae03]
- Updated dependencies [5acf666]
- Updated dependencies [7914191]
  - @cloudhal/storage@0.20.0
  - @cloudhal/core-ts@0.20.0
  - @cloudhal/core-contracts@0.20.0

## 0.19.0

### Patch Changes

- 19e1bb5: Cloudhal now follows D1's current limits (#907): 1,000 queries per Worker invocation on Workers Free, a `batch()` counted as one, and no query result over 50 MB.
  
  - **Large sites publish and list again.** Publishing, a first snapshot, and every list of a site's pages, entries or terms read node bodies 500 at a time. They were one query, which D1 ends once its result passes 50 MB (about 1,000 long posts in three locales). A site of up to 500 nodes still takes one query. A commenter's own export reads 1,000 comments at a time.
  - **`cloudhal blocks rename --remote` no longer runs out of calls on Workers Free.** One request writes at most 80 nodes. The 200 it allowed made about 1,800 calls to D1 and R2, past the 1,000 a Free request has, so a larger rename stopped with an error part-way.
  - **`cloudhal gc --move-bodies --remote` on Workers Free copies 40 bodies a request instead of 13,** so a pass takes a third of the requests and of the D1 rows read.
  
  The Free tick (40 statements, one release), the sweep, the comment export pages and the bulk actions keep their sizes. They bound the CPU time and the rows written, not D1's queries.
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
- Updated dependencies [d8e7faa]
- Updated dependencies [dbe8295]
- Updated dependencies [0cb93b7]
- Updated dependencies [0d396f7]
- Updated dependencies [99e818d]
- Updated dependencies [ba03d93]
  - @cloudhal/core-ts@0.19.0
  - @cloudhal/storage@0.19.0
  - @cloudhal/core-contracts@0.19.0

## 0.18.0

### Patch Changes

- Updated dependencies [96c0a75]
- Updated dependencies [2dc60bb]
- Updated dependencies [8825395]
- Updated dependencies [bddd5db]
- Updated dependencies [b7eb589]
- Updated dependencies [269f255]
  - @cloudhal/core-ts@0.18.0
  - @cloudhal/storage@0.18.0
  - @cloudhal/core-contracts@0.18.0

## 0.17.0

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

## 0.16.0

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

## 0.14.0

### Minor Changes

- 21e9b80: The reader form endpoint's core (RFC-0053 §3 as amended by RFC-0057 §5, P7d-1), all Worker-safe and storing nothing:
  
  - **The published page is the schema.** `parseFormRef` splits a post's `_form` with `indexOf`; `resolveForm` finds the Form in the published snapshot only (pages and entry body fences; drafts, other sites and unknown ids give `null`), memoised per isolate by `FormSpecCache`; `formSpecOf` reads its fields as published.
  - **Answers are checked against it.** `checkValues` cleans text (NFC, control characters out, a TextArea keeps line breaks), checks emails, phones, https URLs, numbers, days, options and flags with bounded loops and anchored patterns, and names fields and codes only. `readFormBody` takes urlencoded or JSON (multipart is 415), 64 KiB raw, 16 KiB of text and 36 keys, and keeps a CheckboxGroup's repeated key as a list.
  - **The pipeline.** `handleFormPost` runs origin, body, Form, honeypot, proof (proof of work with the new `ChallengeKind` `"form"`, Turnstile, or no script when the site allows it, labelled `no-script`), rate limits (`CommentLimiter` and the optional `FORMS_RL` binding keyed by `formRateLimitKey`), fields and blocked words, then builds the `FormSubmission` and delivers it. `handleFormChallenge` issues challenges; `formResponse` answers JSON or a `303` to `#<form id>-sent|-error|-busy`.
  - **Delivery.** `deliverForm` sends to every destination in parallel (5 s each, 10 s in all): signed JSON for webhooks and sheet scripts (a `302` counts only for a sheet script, and no redirect is followed), urlencoded fields for form endpoints, a mail with the JSON attached for mailboxes (`Reply-To` only when opted in), and a request to a `FORM_<NAME>` service binding. Failures are reported by code and destination id only.

### Patch Changes

- c24b227: Site search's rate limit and the origin-trial token (RFC-0056 phase C1).
  - `search.json` and `/search` are limited per client by an HMAC of the client's network (an IPv6 address by its /64) under a per-isolate key, as comments are, instead of by the raw address. The allowance is unchanged: 60 tokens refilled at one a second, `search.json` costing 1 and the search page 2, then `429` with `Retry-After`. Locale paths (`/tr/search.json`, `/tr/search`) now count too. Requests without an address the runtime vouches for (the self-host image without `CLOUDHAL_BEHIND_PROXY`) share one bucket five clients' size instead of going unlimited. The 429 step moved from the site Worker entry to `search-limit.ts` (`searchLimited`). `cloudhal dev` stays unlimited and static builds have no search.
  - `@cloudhal/comments` exports the client key it counts by as `IsolateClientKeys` (`client-key.ts`); `CommentLimiter.clientKey` uses it, with the same keys as before.
  - `cloudhal.json` `agents.originTrialToken`: a Chrome origin-trial token, or a map from hostname to token. It is checked when the config is read (a base64 string of at most 6,144 characters; lower-case hostnames, at most 50). The kit head draws it as `<meta http-equiv="origin-trial">` on visitor pages for the request's hostname (`HeadMeta.originTrial`, `@cloudhal/astro-renderer/origin-trial`), never on previews or status pages. `cloudhal deploy` writes it as the site Worker var `CLOUDHAL_ORIGIN_TRIAL` (a deploy key for `deploy --release`); `cloudhal dev` and `build` set the same var for their render.
  - `cloudhal doctor` gains three warnings read offline from the token itself: `origin_trial_expired`, `origin_trial_unreadable` and `origin_trial_origin`.
- 42d536f: Browser-agent readiness on sites (RFC-0056 phase A, ADR-0058).
  - Every visitor HTML response, preview and status page now sends `Permissions-Policy: tools=()` (`csp.ts`'s `TOOLS_POLICY`, `withToolsPolicy`, `addToolsPolicy`), added to a policy a route already set rather than sent twice; static builds write it into `_headers`. No page offers WebMCP tools yet; browsers without WebMCP skip the feature with a console warning.
  - The comment and report forms' `website` honeypot moves out of the `<form>` into a sibling (`data-hp-for`), still `aria-hidden` and out of the tab order. The comments module joins it to its form (`form` attribute) after the first trusted input event there, so a plain post or a browser agent filling the form's named controls never carries it. A post without it is treated as before; a filled one is still dropped.
  - The kit head links the locale's `llms.txt` (`<link rel="alternate" type="text/plain">`, `HeadMeta.llms`) only when kit mode serves it, and the home page's WebSite JSON-LD gains a `SearchAction` (`/search?q={search_term_string}`) only when site search answers.
  - `render_page` gains the `agent` check group (`RENDER_CHECK_GROUPS`, each such check marked `group: "agent"`): `agent-name` (links, buttons and widgets without an accessible name), `agent-autocomplete` (values outside HTML's autofill grammar), `agent-occluded` (a control covered at its centre point), `agent-cls` (layout shift above 0.1 before the page settled) and `agent-tool-form` (a `<form toolname>` with a bad or duplicate name, no `tooldescription`, fields without `toolparamdescription`, text over Chrome's budgets, or `toolautosubmit` on a form that asks for personal data or consent). They are warnings; the Chrome tier runs them on the gallery as failures.
- 02f56f5: `form.1.js` (RFC-0053 §3, RFC-0057 P7e). A surface that holds a Form loads the new form module. It posts the answers as JSON with a proof of work, solved off the page's thread in a worker that is the module itself. It keeps the submission id until a post is received, so a receiver can drop a repeat. While the post is pending, the send button shows "Sending…". Field errors are marked by code (`aria-invalid`, a `form-field-error` part, the new kit words `formFieldMissing` and `formFieldInvalid`, drafted in every language), and focus moves to the first one. The notes show as they do without scripts. Only a same-site redirect is followed. `@cloudhal/comments` exports its solver as `./client/solver` for the build.
- a68a949: The text rules reader forms need come first (RFC-0053 P6a, stage A).
  - **`email` without a regex.** The surface `email` check is now a linear scanner that accepts exactly what the old pattern did (`isSurfaceEmail`). The old pattern backtracked on long runs of dots, and reader forms will run it on posted text (hard rule 13).
  - **`daysBetween` and `age`.** Two new surface functions count whole days and completed years between `YYYY-MM-DD` dates. A missing date is today: the request's date on the server (`ResolveContext.today`) and the reader's in the browser.
  - **`surface.14.js`** (`surface.13.js` stays an alias) carries the same scanner and functions.
  - **The deny-list.** `formSensitiveWord` finds words that ask for credentials or payment data, in eight languages, through whole words and a few stems (`FORM_DENY_LIST_VERSION` 1). Stage B's form checks will refuse them.
  - **`@cloudhal/core-ts/text-fold`.** The folding helpers (`foldForMatch`, `foldLoose`, `wordTokens`, `compileWordList`, `matchesWordList`, plus the new `matchedEntry`) moved here from `@cloudhal/comments`, which re-exports them unchanged.
- Updated dependencies [18de2cc]
- Updated dependencies [e91447a]
- Updated dependencies [938f4ea]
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
- Updated dependencies [1c8f1bc]
- Updated dependencies [f180f4f]
- Updated dependencies [abace72]
- Updated dependencies [03ddc56]
- Updated dependencies [1bfbf82]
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
