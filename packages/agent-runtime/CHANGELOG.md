# @cloudhal/agent-runtime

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

### Minor Changes

- 7deb121: The activity routes filter by audit channel (RFC-0061 phase 2, ADR-0062).
  
  - **Index:** migration `0048_audit_channel` adds `audit_channel ON audit (site_id, channel, id) WHERE channel IS NOT NULL`. It is numbered below `0049` and `0051` but still applies to databases that already have them, because the migrator applies every migration name not yet recorded.
  - **Filter:** `GET /api/sites/:siteId/activity` and `GET /api/activity` take `channel=studio|rest|mcp|schedule|cli`. Any other value is a 400. `audit:read` and the own-rows rule are unchanged: without `audit:read`, the channel narrows a person's own rows and never widens them.
  - **Runtime:** `@cloudhal/agent-runtime` exports `isAuditChannel`, plus `auditListQuery` and `AuditListFilter`, the SELECT that `AuditLog.list` runs.

### Patch Changes

- adf4ea9: Every audit row that current code writes now names its channel (RFC-0061 phase 1, ADR-0062). The channel is a contract: `AuditChannel` in `common.schema.json`, emitted in TypeScript and Rust; `AUDIT_CHANNELS` in `@cloudhal/agent-runtime` takes its type from it.
  
  - **The scheduler:** its own `release.publish` row records `schedule`.
  - **No principal:** a request with no verified principal records `rest`. That covers a server without auth (`cloudhal studio --no-auth`) and the public invite and reset-link routes.
  - **MCP:** the MCP logs of the admin Worker, `cloudhal studio` and `cloudhal mcp` default to `mcp`.
  - **Site build:** the `cloudhal` process's site-build log records `cli`.
  
  The channel still comes only from the route and the verified principal, never from a header, the query, the body, a tool argument or MCP `clientInfo`.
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

### Minor Changes

- f180f4f: Reader form destinations are a person's (RFC-0057 §6, P7c-2):
  
  - **Settings routes.** `GET`/`PUT /api/sites/:siteId/forms/settings` (CAS on `rev`), `POST …/forms/destinations/:destinationId/secret` (a new signing secret, shown once) and `PUT`/`DELETE …/forms/settings/secrets/turnstile`. They need `site:settings` and a person; agents never list or change a destination. They are mounted when `ApiDeps.forms` is set, and `/api/instance` reports `features.forms`.
  - **Recent sign-in.** Changing the destinations, or making a signing secret, needs a sign-in from the last 15 minutes (403 `fresh_sign_in_required`). Sessions carry `Principal.signedInAt`. Audit rows name a destination by id and provider only, never its address or secret. A removed destination's secret is deleted with it.
  - **Publishing.** A publish that adds or changes a Form is refused while the site's forms are off (`forms_off`) or no destination names the Form (`forms_no_destination`). Both are "needs a person" refusals: 409 over REST, a denial over MCP, checked again when an approval is carried out. `formsPublishProblem` in `@cloudhal/forms` and `formRefOf` in `@cloudhal/core-ts` hold the rule.
  - **Local.** `cloudhal studio` and `cloudhal mcp` use the project's form settings; secrets are sealed with `CLOUDHAL_FORMS_KEY`, else `<dataDir>/forms.key`, which Studio creates.
- 1bfbf82: Reader forms need a person (RFC-0053 §6, kept by RFC-0057 §6):
  
  - **A new scope, `forms:write`.** Adding or changing a Form, or any text, field or purpose under it, needs it. Editors and up hold it. Agent keys hold it only when a person grants it; no mode includes it by default.
  - **`formSignature`.** It covers a Form and everything it holds, as written. `surfaceForms`, `nodeForms` and `changedForms` are in `@cloudhal/core-ts/surfaces`.
  - **Writers without the scope.** The page, entry and site writers refuse an added or changed Form (`missing_scope`, 403) when they are reached through `withoutFormWrites(store)`. The MCP server and the REST API use that view for any caller without `forms:write`. Carry-over writers are covered too. A Form removed asks nobody for anything.
  - **Publishing.** A publish that adds or changes a Form waits for a person in every mode, `bypass` included. `pending_changes` says so in advance: `auto`'s new check code is `forms`, named before `structure`.
  - **Approving.** The person who approves such a publish or release needs `forms:write`, and so does a person publishing it through REST. A release carrying a Form is never scheduled by `auto` mode or by a local `bypass` agent alone.
  - **Helpers.** `pendingFormChanges` and `snapshotFormChanges` list the changes.
- f80e377: Audit node and channel columns, and the site's `live` setting (RFC-0058 phase A2).
  
  - **Migration `0037_audit_live`.** `audit` gains `node_kind`, `node_id`, `seq` and `channel`, all nullable: rows written before it keep nulls, only new rows are filled. The index `audit_node` on `(site_id, node_kind, node_id, id)` makes "who touched this node, through what" one query. The new table `live_settings` holds each site's `live` level.
  - **`AuditLog`.** `AuditEntry` gains `node` (`{ kind, id }`, kinds as the contract's `LiveNodeKind`), `seq` and `channel` (`studio`, `rest`, `mcp`, `schedule`, `cli`; `AUDIT_CHANNELS`). `list` filters by `node` and `channel`. `withChannel(channel)` returns the same log recording that channel on rows that name none, and `statementOf` is `statement` with that default, for batches.
  - **Who fills them.** MCP tool calls record `mcp`, or `schedule` inside an automation run, and the node their arguments name (`entryId`, `pageId`, `termId`, the site for `set_design`/`set_chrome`/`set_brand`/`set_theme_settings`, and the created node for `create_entry`/`create_page`). REST requests record `studio` for a person's session, `rest` for a key or an OAuth token and `cli` on `/api/admin/*` (the deployment token); body proposal decisions name their entry or page. The self-hosted site build's rows say `cli`. `seq` stays unset until rooms sequence writes.
  - **The `live` setting.** `LiveSettingsStore` in `@cloudhal/core-ts` (`off` until saved, `presence`; `LIVE_LEVELS` grows with later phases, `liveAtLeast` compares). `GET`/`PUT /api/sites/:siteId/live/settings` (`site:settings`, CAS on `rev`, audited as `live.settings`). It is operational, not graph data, so a snapshot rollback never changes it.

### Patch Changes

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

### Minor Changes

- c639669: RFC-0051 §4: `checkAutoPublish` takes `options.drops` (entry ids) and holds a publish that takes such an entry live for a person (`code: "drops"`), checked after `expires`; `checkAutoRelease` reads `ReleaseItemRisk.drops`.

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

- b0ebd95: MCP OAuth step-up follow-ups (RFC-0044 phase 1, #168). These stay latent until phase 2 gives connections a `grantId`. A policy denial for missing scopes now carries `missing`, the required scopes that neither the caller's scopes nor an own variant satisfy. The new `stepUpScopes(policy, principal, tool, args)` turns that into the scopes a token should ask for, using the same rules as the handler: a propose call's `proposeScopes`, the own variant the member's role holds (`content:write:own` for an Author, `content:draft:own` for a Contributor, `site:publish:own` for an Author's publish) and the member's role on the call's site (RFC-0034 A2), capped by their installation role as consent caps a token (an installation Contributor who is an Editor on one site is asked for `content:draft:own` there). A call that would still be denied with those scopes, such as a write in plan mode or a tool outside the declared skill, is not challenged. The `/mcp` step-up 403 asks for exactly that set and now leaves an audit row, like other denials. `createApi` throws when `mcp.oauth.resource` is not the public URL of `/mcp`. A playground refuses both OAuth protected-resource documents (`403 {error: "playground", block: "mcp"}`), as its route table already said.
- c15218e: Second ReDoS sweep (#174). Input that made a regex backtrack is now handled in linear time; results are unchanged.
  
  - **Unauthenticated password-reset request.** `POST /api/password-reset/request` (and invite creation) checks the address length before anything else, and the address check no longer backtracks: `a@` followed by many dots used to cost seconds of CPU per request. Public token endpoints (`/api/password-reset/*`, invite acceptance) refuse a JSON body over 64 KiB with `413 payload_too_large`, whether or not it declares a `content-length`.
  - **core-ts.** Redirect path normalising and matching (on every site request): `normalisePath`, `joinTarget`, and `ancestorPaths`, which no longer lists ancestors that no redirect can match: those longer than a `from` may be (1024 code points) or holding `//`. Directive lines in search text keep their braces on one line, so a directive whose `{…}` spans a lone `\r` is no longer read as one. Search text built at publish time: fenced code, links, images and tags. SVG upload checks: CSS comments, `url(…)` references (about cubic on `url(` followed by spaces) and width/height lengths (new `css-scan.ts`).
  - **schedules.** The feed check's CDATA, element and `<enclosure>`/`<media:content>` url scans, and `urlPath`.
  - **agent-runtime.** SKILL.md frontmatter lines (a line of spaces was quadratic).
  - **Studio** (in `@cloudhal/cli`): the markdown body editor's trailing-newline trims.
- Updated dependencies [b0ebd95]
  - @cloudhal/storage@0.6.5
  - @cloudhal/core-contracts@0.6.5

## 0.6.4

### Patch Changes

- @cloudhal/core-contracts@0.6.4
  - @cloudhal/storage@0.6.4

## 0.6.3

### Patch Changes

- bf20e64: MCP OAuth discovery (RFC-0044 §1, phase 1 of #144): with `mcp.oauth` set, the 401 of `/mcp` carries a `WWW-Authenticate` challenge naming the RFC 9728 protected resource metadata and the scopes to request, the metadata is served at both well-known forms, and a token principal calling a tool without a scope its member's role holds gets a `403 insufficient_scope` step-up challenge. Deployments do not set the option yet: the authorization server is phase 2.
- @cloudhal/core-contracts@0.6.3
  - @cloudhal/storage@0.6.3

## 0.6.2

### Patch Changes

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

### Minor Changes

- 3e93878: Collections stage 3 in the renderer (RFC-0042 step 3, ADR-0044). A collection's `expiry` gives every entry a derived gate (`min(availability.until, field date + grace)`; a date ends at the next day's start in the site's zone), applied by both published sources at render time: `unlist` keeps the entry's page but leaves `entries()`, `allEntries()`, term filters and archives, related posts, feeds, the sitemap, `llms.txt` and search (search rows' `gateUntil`); `hide` answers 404 like an expired `availability`. The gate index adds every derived instant and every value instant of date/datetime list fields, so the edge cache expires there without a purge; previews ignore derived gates and say "Ended on …". New theme APIs: `GraphSource.queryEntries` and `queryEntries(source, q)` (`./queries`) list a collection by its list fields (`where`, `orderBy`, `sort`, `filter`, `limit`, `offset`, `includeExpired`) with one evaluator on live and snapshot sources; `contentListEntries`; `GraphSource.routableEntries` (entries with a public URL, unlisted included); `withStructuredData` and `entryStructuredData` (`./seo`) replace the generic `BlogPosting` with the collection's JSON-LD preset when the entry has every required value. `ContentList.astro` honours `where`/`orderBy`, also for theme copies that pass a source's list. `entryHead` is unchanged, so old themes keep today's output; the blog starter calls `withStructuredData` and `contentListEntries`. The site Worker's `GET /__cloudhal/features` answers `{ "gates": 2 }`, and writers (store, API, MCP, bundle import) refuse a new or changed `expiry` with `409 gates_unsupported` until it does (`GateSupport.enforced(siteId, version)`, `EXPIRY_GATES_VERSION`). A live entry whose published change adds a derived gate or moves it earlier is never low risk in `auto` mode (`expiringEntries`, auto-check code `expires`, for publishes and releases). Sites without the new settings render as before.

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

- 4cd475d: Collection permalinks, step 3 (RFC-0038 §5): Studio's Site settings has a Collections section, one row per collection with the URL prefix before `/{slug}` and a real entry's address; saving goes through the site update, which writes the permanent redirect, and a path conflict shows on the row. The new MCP tool `set_collection_permalink` (`site:write`) moves a collection's URLs and always waits for a person, in every mode, with a prompt listing the old and new template, example entries' old and new URLs and the redirect; `dryRun: true` returns that plan without changing anything, and overlaps are refused before anyone is asked. `get_site` documents `collections`. `SiteGraphStore.updateSite(site, { dryRun: true })` runs every check without writing. A menu item for a collection links to a published page at the collection's permalink prefix when there is one, before the page that lists the collection. The blog starter's README describes collection permalinks. Only someone who may change site settings (`site:settings`) approves it: tool policies take a new `approverScopes`.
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
