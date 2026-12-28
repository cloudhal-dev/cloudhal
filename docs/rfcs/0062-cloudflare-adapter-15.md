# RFC-0062: Building with `@astrojs/cloudflare` 15 while Wrangler keeps deploying

- Status: phases 1–3 accepted (2026-12-28, by the coordinating agent session, under the authority the owner delegated to it on 2026-12-11). They change nothing for users. Phase 4 and open questions 2 and 3 are still proposed and wait for the owner. Phases 1 (#915), 2 (#916) and 3 (#917) are built.
- Corrections (2026-12-28, #916): what building phase 2 showed to be different is in §"What phase 2 found". It wins over §1 and §2 where they differ. What phase 3 (#917) found is in §"What phase 3 found".
- Author: Halil (Madraka), drafted with Claude · Date: 2026-12-28
- Issue: #891
- Related: ADR-0012 (Cloudflare deployment), RFC-0046 (release bundles, `deploy --release`), RFC-0047 / ADR-0047 (self-host on workerd), RFC-0049 (project ownership, `cloudhal upgrade`, `toolchain_skew`), RFC-0050 (platform kit).
- Code read (`origin/main` at `30dc7532`, 2026-12-28):
  - `packages/cli/src/cloudflare/{config,build,admin,wrangler}.ts`, `packages/cli/src/commands/deploy/{prepare,ship,resources,workers-builds,doctor-precheck}.ts`, `commands/deploy/release/{configs,checks,theme-check}.ts`;
  - `packages/cli/src/project-guide/{dependency-set,toolchain,zones}.ts`, `packages/cli/src/selfhost/{bundle,bundle-check,workerd-config}.ts`;
  - `scripts/release-bundle/{read-build,manifest,lifecycle}.ts`, `packages/astro-renderer/{package.json,src/cloudflare-entry.ts}`, `starters/blog`, `docs/guides/deploy-button.md`, `docs/start/upgrading.md`.
- Sources: every link below was read on 2026-12-28. **[tested]** marks what a throwaway project showed the same day (§"What was tested"). **[not confirmed]** marks what nobody has shown yet.

## Summary

Adapter 15 stops reading `wrangler.jsonc` and writes its build to a new place, and its documentation says to deploy with a new command, `cf`. We should take the new build and leave the deploy alone: the CLI writes the small `cloudflare.config.ts` the adapter needs, then hands the result to Wrangler in the form `deploy --release` already uses. The work goes in steps. The CLI learns both adapters first, and new projects move to 15 only after named conditions are met, with a fresh look on 2027-02-15.

## Motivation

- **The bump cannot simply be taken.** Adapter 15.0.0 (2026-12-11) uses version 2 of Cloudflare's Vite plugin, always loads `cloudflare.config.ts` from the project root, and writes to `.cloudflare/output/v1/` ([release notes](https://github.com/withastro/astro/releases/tag/%40astrojs%2Fcloudflare%4015.0.0)). A project with `wrangler.jsonc` and no `cloudflare.config.ts` fails its build **[tested]**. Every Cloudhal project is one. It also needs Astro `^7.5.0` (the package's own range; Astro's [guide](https://docs.astro.build/en/guides/integrations-guide/cloudflare/) says 7.4.0).
- **Staying on 14 means staying on a frozen version.**
  - 14.4.11 (2026-12-10) is the last 14.x, and there is no maintenance tag on npm ([versions](https://www.npmjs.com/package/@astrojs/cloudflare?activeTab=versions)).
  - Earlier majors stopped the day the next one came out, or before. 12.x ended on 2026-03-10, the day of 13.0.0. 13.x ended on 2026-06-09, before 14.0.0.
  - The April 2026 advisory [GHSA-88gm-j2wx-58h6](https://github.com/advisories/GHSA-88gm-j2wx-58h6) lists 13.1.10 as its only fix, six weeks after 12.x ended.
  - Astro promises security fixes for [one previous major](https://docs.astro.build/en/upgrade-astro/#extended-maintenance) of Astro. The page does not mention adapters, so whether that covers adapter 14 is **[not confirmed]**.
- **It is not urgent.** No known advisory affects 14.4.11. The plugin under adapter 14 still gets fixes: v1 moved to the [`latest-1` tag](https://github.com/cloudflare/workers-sdk/releases/tag/%40cloudflare%2Fvite-plugin%401.72.2), and 1.72.4 came out on 2026-12-23. Neither project gives an end date.
- **What staying costs over time.** Adapter 14 accepts Astro `^7.4.0`, so it will not install with an Astro 8. We found no Astro 8 pre-release or date. Fixes now land for 15 only, such as [#19191](https://github.com/withastro/astro/pull/19191), merged on 2026-12-28.

### What the new tools cover today

| Part | State on 2026-12-28 | Declared stability |
|---|---|---|
| Vite plugin v2 | 2.0.0 on 2026-12-08, now 2.2.3. Reads only `cloudflare.config.ts` ([v1 to v2](https://developers.cloudflare.com/workers/vite-plugin/v2-beta/)) | [Stable](https://github.com/cloudflare/workers-sdk/releases/tag/%40cloudflare%2Fvite-plugin%402.0.0) |
| `cf` command | 1.0.0 on 2026-12-08, now 1.4.0 | Stable, but 1.2.0 and 1.3.0 [broke generated commands](https://github.com/cloudflare/cf/releases) |
| Deploy, secrets | [`cf deploy`](https://developers.cloudflare.com/cf/projects/) with `--prebuilt`, `--dry-run`, `--secrets-file`; `cf workers secrets` | Stable. It creates resources but does not write their ids back to the config |
| D1 migrations | `cf d1 migrations list` and `apply` | Stable. We use neither tool's (see below) |
| Durable Object migrations | Only the new `exports` form. `cf migrate` leaves ours as [required manual work](https://developers.cloudflare.com/cf/wrangler/migrate/) | Stable, and [cannot be undone](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/) |
| Workers Builds, Deploy button | [Supported](https://developers.cloudflare.com/workers/platform/deploy-buttons/). For a `cf` project the button asks for no resource names and ignores the `deploy` script | Stable |
| Test harness | [`@cloudflare/test-server`](https://developers.cloudflare.com/workers/testing/test-server/) 0.3.2 | **Experimental**: "its API may change in minor versions" |
| Wrangler 4 | Still released (4.177.0 on 2026-12-22) and no [end date](https://developers.cloudflare.com/workers/wrangler/deprecations/). Its banner now recommends `cf` | Stable |

Cloudflare's migration page says "Wrangler cannot deploy applications built with Vite plugin v2." That is true of the output as it stands: Wrangler finds no Worker in it **[tested]**. It is not true of the files inside: given a config that names them, Wrangler accepts them unchanged **[tested]**.

### What in Cloudhal the adapter really touches

An installation has two Workers. The adapter builds only one of them.

| Part | Affected? | Why |
|---|---|---|
| Site Worker build (`cloudflare/build.ts`) | **Yes** | Returns a fixed path, `dist/server/wrangler.json` |
| Site Worker deploy (`deploy/ship.ts`) | **Yes** | Relies on a pointer file, `.wrangler/deploy/config.json`, that plugin v1 writes and v2 does not |
| Release bundle builder (`release-bundle/read-build.ts`) | **Yes** | Takes assets and runtime settings from `dist/` |
| `@cloudhal/astro-renderer` | **Yes** | Its peer range is `^14.3.0`. The entry's `@astrojs/cloudflare/handler` import still exists in 15 **[tested]** |
| Cloudflare tests in `packages/cli/test` (11 files) | Through the build | They start Wrangler's `createTestHarness` on the built config, and that still works **[tested]** |
| Admin Worker (`cloudflare/admin.ts`, `packages/cloudflare` and its 8 workerd tests) | No | Wrangler bundles it. It holds every Durable Object, the `migrations` array and the crons |
| D1 schema migrations | No | The admin Worker runs them itself (ADR-0012 §5) |
| Secrets, D1 and R2 creation | No | Separate Wrangler commands |
| `deploy --release`, `release-verify`, self-host | No | They read the signed bundle, not the build directory |
| `cloudhal dev`, `studio`, static builds | No | The starter loads the adapter only when `CLOUDHAL_TARGET=cloudflare` |

## Proposal

### 1. The CLI writes `cloudflare.config.ts` for the build, and only for the build

When the installed adapter is 15, `buildSiteWorker` writes this file, runs `astro build`, and removes it again, also after a failure:

```ts
// Generated by cloudhal for this build.
export default {
  worker: {
    name: "my-site",
    entrypoint: "@cloudhal/astro-renderer/cloudflare-entry",
    compatibilityDate: "2026-10-01",
    compatibilityFlags: ["nodejs_compat"],
  },
};
```

- **Four fields are enough.** Bindings, domains, cache and rate limits stay in `wrangler.jsonc`, from which Wrangler deploys. A config with every binding and one with these four produced the same code; only source maps, their comments and the file-name hashes differed **[tested]**. So there is no second list of bindings to keep equal.
- **It imports nothing**, so a project does not need `cf` **[tested]**.
- **A file we did not write is never touched.** If the project already has a `cloudflare.config.ts` without our first line, the build stops and says so.
- **One gap.** A theme page that is prerendered *and* reads a binding would find none at build time. The kit's own routes prerender nothing on Cloudflare. Whether any project does this is **[not confirmed]**; phase 2 tests it.

### 2. The output is handed to Wrangler

The CLI writes `.cloudhal/deploy/site/wrangler.jsonc`: the config `siteWorkerConfig()` makes today, plus the fields `releaseConfig()` already adds for signed bundles (`main`, `base_dir`, `no_bundle`, `rules`, `assets`). They point into `.cloudflare/output/v1/workers/default/`. The main module's name comes from `worker.config.json` there, never from a constant.

It then writes `.wrangler/deploy/config.json` pointing at that file, as plugin v1 does now. `ship.ts`, the tests and a hand-typed `wrangler deploy` keep working without knowing which adapter ran. Wrangler followed such a pointer and listed all bindings and a `--secrets-file` secret **[tested]**.

The CLI also puts a `.gitignore` containing `*` in `.cloudflare/`, so no project has to edit its own.

### What phase 2 found

- **`wrangler deploy` refuses to run while `.cloudflare/output/v1/` exists.** It stops with "a project that builds for the Cloudflare CLI" and says to run `cf deploy`, pointer or not. A dry run skips that check, so the tests below did not show it. The CLI therefore moves the build to `<deploy directory>/site/` (`.cloudhal/deploy/site/` by default), beside its Wrangler config, and the config points there **[tested]** with a real `wrangler deploy` 4.171.1 against a stand-in API on localhost.
- **Four fields lose the source maps.** Plugin 2 makes them only when it sees `observability`, which is not one of the four. `cloudhal()` now asks for them, so stack traces in Workers Logs stay readable.
- **`rules` name every module.** The build's manifest is `partial`, with an empty module list, so the list comes from the files in `bundle/`.
- **The gap of §1 does not exist for a theme's own pages.** `cloudhal()` renders every page in `src/pages/` per request on Cloudflare, whatever its `prerender` says **[tested]** on 14 and 15. It remains for prerendered routes that another integration adds.
- **Adapter 14 also put the `vars` of `wrangler.jsonc` in `process.env` during the build**; 15 does not see them. No Cloudhal code reads them there; a theme's own build code could.
- **Two builds of one project at once:** the second is refused, because both would empty and fill the same output directory. On 14 nothing changes.

### What phase 3 found

2026-12-28, #917.

- **There was no second layout left to read.** After phase 2 the dry run writes the modules of both adapters to `.cloudhal/deploy/out/site/`, under the same names. Only two things still came from paths that adapter 14 alone writes: the public files (`dist/client`), so a bundle of a 15 build stopped with an error, and the compatibility date and flags (`dist/server/wrangler.json`), for which the builder would have used its own default without a word. `read-build.ts` now follows Wrangler's pointer, `.wrangler/deploy/config.json`, to the config that names both, on either adapter. The default is gone: a build without a date is refused.
- **A bundle of an adapter 14 build is byte for byte what it was** **[tested]**: old and new builder over the same dry run.
- **The two adapters give the same bundle** **[tested]**: same manifest but for the modules' sizes and hashes, same public files, same module names but for the hash in them. The code differs in the adapter's own path in the package store and in where the build directory lies, which Astro notes in `entry.mjs`. Neither holds a source map.
- **They serve the same** **[tested]**: status, headers and body of pages, feed, sitemap, search, a missing page and `/__cloudhal/features`, in Wrangler's test harness and in workerd through `cloudhal selfhost start` with a stand-in S3 store. Only the `ETag` of static files differs, because both local servers make it from the file's time.
- **Two builds of one project differ only in Astro's key**, on 15 as on 14 **[tested]**.
- **Bundles of both adapters name local paths of the machine that built them**: the `.astro` files of the checkout and the build directory, which Astro writes into the code. It is not new, and 15 adds none.
- **[not confirmed]**: an older CLI or an older self-host image with a 15 bundle. The manifest has no field that could tell them apart.

`packages/cli/test/cloudflare-release-bundle.test.ts` keeps this true: the adapter 15 job runs it on 14, then on 15, and compares.

### 3. What stays on Wrangler, and why

Everything after the build: both deploys, secrets, resource creation, the admin Worker and the test harness. Three reasons, the first of them decisive:

1. **The admin Worker cannot come back.** `cf` supports Durable Objects only through `exports`. "Once a Worker has been deployed with `exports`, subsequent deploys cannot return to the legacy `migrations` array." Every published release bundle and every older CLI sends `migrations`. One `cf deploy` would lock an installation out of all of them.
2. **The Deploy button would skip Cloudhal.** For a `cf` project it runs `npx cf deploy --prebuilt` "even if package.json defines build or deploy scripts", so the admin Worker would never be created. If both config files exist, Cloudflare uses the Wrangler one. The template therefore keeps its committed `wrangler.jsonc`.
3. **People would have to sign in again.** `cf` does not reuse [Wrangler's login](https://developers.cloudflare.com/cf/wrangler/).

### 4. Existing projects

**No project has to change anything, and nobody edits a config file.**

| What someone does | What happens |
|---|---|
| Updates `@cloudhal/*` only (`npm update`, the template's Dependabot) | Stays on adapter 14, which keeps working |
| Runs `cloudhal upgrade` after the starter has moved | The adapter, Astro and Wrangler move together with `@cloudhal/*` (`PLATFORM_TOOLCHAIN`). `wrangler.jsonc` is unchanged |
| Installs adapter 15 alone, with today's CLI | `cloudhal deploy` already stops with `toolchain_skew`, because of the peer range (read in the code, not run). From phase 2 on it works; `cloudhal upgrade` moves the project back to the starter's 14 until phase 4 |
| Follows the adapter's own hint, `npx cf migrate --bundler vite` | It fails: [that flag is gone](https://github.com/withastro/astro/issues/19085) **[tested]**. Without the flag it would replace the project's `dev`, `build` and `deploy` scripts with `cf` ones **[tested with `--dry-run`]** |

The last row is the real trap. Phase 1 makes the `toolchain_skew` text for this adapter say "run `cloudhal upgrade`; do not run `cf migrate`", and the upgrade guide says the same.

The peer range becomes `^14.3.0 || ^15.0.0`. Adapter 14 support cannot be dropped quietly: the template pins the adapter exactly and its Dependabot updates only `@cloudhal/*`, so dropping 14 would break those projects on a normal update.

### 5. Phases

One PR each. Phases 1 to 3 change nothing for users and can start now.

| Phase | Change | Tests | Way back |
|---|---|---|---|
| 1 | `buildSiteWorker` returns a described output (main module, module and asset directories, config path) instead of a fixed path. Clearer `toolchain_skew` text. | Unit tests on small fixtures of both layouts; the existing Cloudflare tests unchanged | Revert |
| 2 | The generated `cloudflare.config.ts`, the hand-over to Wrangler, `.cloudflare/` in the ignored paths (`zones.ts`, `starter-files.ts`). Peer range widened. | A second CI job runs the Cloudflare tests with adapter 15; a foreign `cloudflare.config.ts` is refused; the file is gone after a failed build; the prerender case of §1 | Revert, narrow the peer range |
| 3 | `read-build.ts` reads both layouts | The same starter built with 14 and 15 gives a valid bundle with the same manifest shape, and both serve the same pages. The adapter 15 one passes the self-host bundle check | Revert |
| 4 | **Only when §6 is met:** catalog, starter and template move to 15, the Dependabot ignore goes, the guides are updated | Everything on 15; the older starters' builds stay on 14; one real deploy and one self-host start before the release | Set the starter back to 14.4.11. A project does the same in `package.json` and reinstalls |

Two builds never match byte for byte, because Astro puts a new random key in `entry.mjs` each time **[tested]**. Comparisons must leave that key out.

### 6. When new projects move, and when we look again

Phase 4 starts when all three hold:

1. Adapter 15 has had a release after 15.0.0 that fixes [#19189](https://github.com/withastro/astro/issues/19189).
2. The adapter 15 CI job has been green for 14 days in a row.
3. One real installation has been deployed with 15, rolled back to 14 and deployed again without loss.

**On 2027-02-15 we look again**, whatever the state. Three events bring that forward: an advisory fixed only in 15, an Astro 8 pre-release, or an end date for plugin v1 or Wrangler 4.

### Upstream bugs that matter to us

- [#19189](https://github.com/withastro/astro/issues/19189): with Vite 8.4.6, which we use, `astro dev` fails its dependency scan on any page with an `export`. Pages still load, and `cloudhal dev` does not load the adapter. A [fix](https://github.com/withastro/astro/pull/19190) is open.
- [#19037](https://github.com/withastro/astro/issues/19037): 15 ignores Astro's `outDir`. Upstream calls this intended, so the new path is here to stay.
- [workers-sdk #17889](https://github.com/cloudflare/workers-sdk/issues/17889): the Miniflare 5 build that plugin 2.2.3 brings is slow on large gzip responses. Local only. Our tests stay on the pinned Miniflare 4; the two side by side is **[not confirmed]**.
- If we used `cf`: [removed crons keep running](https://github.com/cloudflare/cf/issues/1059), and [`cf deploy` stops in CI](https://github.com/cloudflare/cf/issues/1139) after a deploy made through the API.

## What was tested

A small Astro 7.5.3 site with adapter 15.0.0, Wrangler 4.177.0 and `cf` 1.4.0, a custom entry like ours, and D1, R2, analytics, rate limit, email, domain and variable settings. No account, no login; deleted afterwards.

- The build fails with `wrangler.jsonc` alone, and passes when both files exist.
- `wrangler deploy --dry-run` rejects the new output directly. Through a `no_bundle` config it accepts it, and the ten modules it would upload are byte-identical to the build's.
- `createTestHarness` serves that config: a page, a health route that sees D1 and R2, and a static file.
- `cf deploy --prebuilt --dry-run` works without an account and reports the same upload size.
- A leftover pointer from an adapter 14 build makes `wrangler deploy` fail with a clear error. It does not ship the old code, because the build empties `dist/`.

**[not confirmed]**: any real upload to Cloudflare. Phase 2 confirmed Cloudhal's real entry and kit routes on 15, and Wrangler 4.171.1, the version we pin.

## Alternatives considered

| Option | Pros | Cons | Why not |
|---|---|---|---|
| A. Stay on 14, look again later | No work now; 14 works today | Frozen version. A security fix or Astro 8 would force this whole change in a hurry | Phases 1–3 cost little and remove that pressure |
| **B. Build with 15, deploy with Wrangler, in steps** | Both adapters work; nobody's project changes; bundles and self-host unaffected | We own a small translation that neither vendor supports | **Recommended** |
| C. Move everything to `cf` now | The path both vendors document | Admin Worker locked out of older bundles and CLIs; button skips Cloudhal; new login; experimental test harness | Costs users something and gives them nothing yet |
| D. `cf` for the site Worker only | Vendor-supported build and deploy for that Worker | Two deploy tools, two logins, two sets of errors in one `cloudhal deploy` | More to go wrong than the translation it saves |

**The strongest argument against B** is that Cloudflare says Wrangler cannot do this. We would depend on the inside of `.cloudflare/output/v1/`, which could change in a plugin minor. The path carries a version, our reader would refuse a layout it does not know, and CI on 15 would show a change before users see it. If it broke for good, option D is the fallback, and the admin Worker still would not move.

## Compatibility & migration

**Signed release bundles** list modules and assets by path, and the manifest does not say which adapter built them. The format does not change.

| Case | Result |
|---|---|
| Older CLI, newer bundle (built with 15) | Works. The existing minimum Wrangler check (`wrangler-too-old`) still applies |
| Newer CLI, older bundle (built with 14) | Works. The bundle brings its own modules and compatibility date |
| Project on 14, bundle built with 15, or the reverse | Works: `--release` builds nothing, and the theme check compares source files, not versions |
| Older self-host image, newer bundle | Works as today: the image's workerd must know the bundle's compatibility date (ADR-0047) |
| Newer self-host image, older bundle | Works. Nothing in the image uses the adapter or Wrangler |

These come from reading the code; phase 3 tests them. Two rules keep them true:

1. **No adapter field in the manifest.** Older verifiers refuse unknown fields.
2. **The `migrations` array stays in `packages/cli/src/cloudflare/config.ts`.** `release-bundle/lifecycle.ts` reads it from that file.

Published bundles are never rebuilt.

## Security & policy impact

- No change to permissions, scopes, secrets or audit. Secrets still go to Wrangler through short-lived files; none is ever written to `cloudflare.config.ts` or `.cloudflare/`.
- `cloudflare.config.ts` is code that runs during the build, like `astro.config.mjs`. Ours holds only literals.
- Moving off a frozen adapter is the security gain. Until phase 4, someone has to watch its advisories.

## Open questions

1. **Start phases 1–3 now, or wait for 2027-02-15?** Decided on 2026-12-28 (see Status): now. They change nothing for users, and they turn a forced move into a version bump.
2. **How long does the CLI support adapter 14?** Recommended: at least two minor releases and 90 days after phase 4, whichever is later, and ending only with a release note and a clear `toolchain_skew` message. Until then both CI jobs run.
3. **Do we plan a move to `cf` at all?** Recommended: not now. Open a separate RFC if Cloudflare gives Wrangler 4 an end date, or lets `cf` deploy a Worker that uses `migrations`.
