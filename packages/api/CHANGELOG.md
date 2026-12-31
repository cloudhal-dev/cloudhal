# @cloudhal/api

## 0.21.1

### Patch Changes

- 780fd09: `ws` 8.23.4, past GHSA-w7p6-25gg-jppr (a peer could crash the process with timed frames). `cloudhal studio`, the only server that uses it, has the compression the published reproduction needs switched off.
- Updated dependencies [dfaa3c2]
- Updated dependencies [3de0bd3]
  - @cloudhal/astro-renderer@0.21.1
  - @cloudhal/mcp-server@0.21.1
  - @cloudhal/agent-runtime@0.21.1
  - @cloudhal/analytics@0.21.1
  - @cloudhal/comments@0.21.1
  - @cloudhal/core-contracts@0.21.1
  - @cloudhal/core-ts@0.21.1
  - @cloudhal/forms@0.21.1
  - @cloudhal/schedules@0.21.1
  - @cloudhal/storage@0.21.1

## 0.21.0

### Minor Changes

- 62fe0b4: The Owner can approve a copy of one site (RFC-0064): the server part of a `cloudhal pull` that needs no deployment token. An approval in a signed-in session gives a one-use code, which the command exchanges for a token that only reads that site and ends after an hour. Studio asks the Owner on its own page (`/pull/approve`), and Site settings show a running copy with **Stop**. The command follows. New table `export_grants` (migration 0057).

### Patch Changes

- ceb3798: A command that comes with the wrong deployment token (`cloudhal pull`, `push`, every `--remote` command) now fails with an answer that says so, where the right token is, and that Workers Builds makes a new one in every build.
- Updated dependencies [62fe0b4]
- Updated dependencies [3508af7]
  - @cloudhal/storage@0.21.0
  - @cloudhal/core-ts@0.21.0
  - @cloudhal/astro-renderer@0.21.0
  - @cloudhal/agent-runtime@0.21.0
  - @cloudhal/analytics@0.21.0
  - @cloudhal/comments@0.21.0
  - @cloudhal/forms@0.21.0
  - @cloudhal/mcp-server@0.21.0
  - @cloudhal/schedules@0.21.0
  - @cloudhal/core-contracts@0.21.0

## 0.20.0

### Minor Changes

- 5acf666: `cloudhal pull` reads a deployment in pages, so a large site can be copied (RFC-0063 phase 2, #979). Until now the admin Worker built the whole site as one answer, which ran out of memory or calls at a few hundred nodes with some history. The copy is the site at one moment even while people and agents edit it, and a pull that breaks off changes nothing locally: run it again and it goes on. This needs both the CLI and the deployment at this version; every older pair still uses the one answer. On Cloudflare, a site that cannot fit one answer now gets `413 site_too_large` with the CLI version to install, instead of a Worker that dies. An import that only changes nodes now also waits for a running retention sweep (`gc_in_progress`), and keeps the next one off for an hour, as an import with new snapshots already did.
- 7914191: `cloudhal push` writes a large site to a deployment in pages (RFC-0063 phase 4, #986). Until now the whole site went in one request, which failed for a large one. The deployed site changes in the last step or not at all. A push that breaks off is run again and sends only what has not arrived yet. An edit made on the deployment meanwhile is never overwritten, with `--replace` too: the push stops and names the pages or entries. One push may change at most 10,000 of them. `--cancel-schedules` now cancels open releases just before the new content lands, so a push that breaks off earlier cancels nothing. This needs both the CLI and the deployment at this version: deploy first, then push. To an older deployment the CLI still sends one bundle, and an older CLI can still push to a newer deployment. The database gets three new tables, which are empty except while a push runs.
  
  `cloudhal push` also says more clearly why a deployment refused it. It no longer calls every refusal a diverged copy, and it stops when the deployment does not answer how it takes a site.

### Patch Changes

- b8a2a91: A busy D1 database that refuses a request no longer looks like an unknown failure (#984). Over REST the answer is `503 overloaded` with a `Retry-After` header; over MCP it is an `overloaded` error that says how many seconds to wait. When an edit was stored and only its snapshot was refused, the answer is a success: it carries the edit's new `rev` and a `snapshot` with `pending: true`, and the site's next snapshot includes the edit. So an agent no longer repeats an edit that is already saved. Cloudhal does not send a refused request again by itself. A live page or article whose first snapshot is refused now waits 30 seconds before it tries again; before, it asked again without a pause.
- Updated dependencies [b8a2a91]
- Updated dependencies [68dae03]
- Updated dependencies [5acf666]
- Updated dependencies [7914191]
- Updated dependencies [2bda914]
- Updated dependencies [06da2bc]
  - @cloudhal/storage@0.20.0
  - @cloudhal/core-ts@0.20.0
  - @cloudhal/mcp-server@0.20.0
  - @cloudhal/astro-renderer@0.20.0
  - @cloudhal/agent-runtime@0.20.0
  - @cloudhal/analytics@0.20.0
  - @cloudhal/comments@0.20.0
  - @cloudhal/forms@0.20.0
  - @cloudhal/schedules@0.20.0
  - @cloudhal/core-contracts@0.20.0

## 0.19.0

### Minor Changes

- 49c355e: Opt-in snapshot squash (RFC-0059 §4.4, #677): `Site.history.squash` (`{ "after": "P30D" }`, off by default) folds the automatic snapshots of an agent's session or run into its last one once they are older than `after`. Folded snapshots keep their header, with `squashedInto`; snapshots that were published, named, or taken by a person, and any an approval or a release names, are never folded. Only a person with `site:settings` can set it: MCP tools, imports and pushes leave a site's own setting alone. The `snapshots.squash` job runs on the admin Worker, on self-host and in `cloudhal studio`. Migration `0053_snapshot_squash`. Snapshots from before this version are never folded, because nothing recorded whether they had been live.
  
  A folded snapshot is still listed, with `squashedInto`. Whatever needs its content (publish, diff, refs, a preview link, MCP's `diff_snapshots` and `diff_node`) answers `snapshot_squashed` (409) and names the snapshot it went into. A rollback to one does too, until the call confirms that id: `{ "confirmSquashedInto": "snap_…" }` on `POST …/snapshots/:id/rollback`, or the same input on MCP's `rollback` (refused for a snapshot that was not folded). Exports leave folded snapshots out, in both bundle formats, and keep the parent chain whole.
- 0be1683: `cloudhal push`, `pull`, `import` and the first push of `deploy` take sites of up to 50,000 nodes; above about 1,000 they were refused (#928, RFC-0063 phase 1). The node set is still replaced in one atomic batch, now in chunks of up to 1 MB. `cloudhal export` warns when an archive is over the limit.
  
  An edit made while one of them is being applied is no longer overwritten. When a node was edited, created or deleted since the write was planned, nothing of the site is replaced and the error is `site_changed` with the node ids (409 over REST), with `--replace` and `--revert` too. For `push` and `deploy`, deploy the new version first: the deployment applies them.
  
  `cloudhal deploy` asks the deployment for its list of sites instead of downloading the whole site to see whether it is there. An error from that question stops the push; it is never read as "the site does not exist".
- e6ecdaa: A member who signs in with a passkey can turn their password off (RFC-0060 phase 5, server half, #947).
  
  - `DELETE /api/account/password` needs a passkey sign-in from the last 15 minutes, and two passkeys that work on this Studio's host or one synced one. The Owner also needs a mail sender or another Administrator.
  - An account always keeps a way back. The last passkey of an account without a password can't be removed. An Administrator who removes such a member's passkeys gets a one-time reset link in the same answer. The last Administrator can't be removed or demoted while an Owner without a password depends on them.
  - An Owner without a password transfers ownership after a passkey sign-in. A former member without one sets a password from an invite that was mailed to them or issued by an Administrator.
  - `/api/instance` and the members list tell Administrators and the Owner which accounts have no password and which of them can't sign in. `cloudhal deploy`, `cloudhal doctor --remote`, `cloudhal studio` and the self-host start warn before or when a setting locks such accounts out.
- 0cb93b7: A snapshot diff names who made each change (RFC-0059 phase E, #945). One snapshot can hold the changes of several people and agents, so `GET /api/sites/:siteId/snapshots/:id/diff/:otherId` and MCP's `diff_snapshots` answer with `authors`, one `{ id, author, others? }` per node:
  
  - `author` changed the node last between the two snapshots; `others` is how many other recorded authors changed it before that.
  - `author: null` means that nobody was recorded, as for snapshots from before this version and imported ones. It never names whoever took the snapshot instead.
  - `authors` is left out when the second snapshot does not come after the first in the same history (a comparison backwards, as before a rollback), or when more than 2,000 snapshots lie between them.
  
  Compare in Studio shows the author of each change. In code, `diffWithAuthors(store, from, to)` from `@cloudhal/core-ts` does the same; `store.diffSnapshots` is unchanged.
  
  The opt-in snapshot squash (`Site.history.squash`) never folds a snapshot that holds the changes of several authors or that several runs took part in, so folding does not hide who did what.

### Patch Changes

- 19e1bb5: Cloudhal now follows D1's current limits (#907): 1,000 queries per Worker invocation on Workers Free, a `batch()` counted as one, and no query result over 50 MB.
  
  - **Large sites publish and list again.** Publishing, a first snapshot, and every list of a site's pages, entries or terms read node bodies 500 at a time. They were one query, which D1 ends once its result passes 50 MB (about 1,000 long posts in three locales). A site of up to 500 nodes still takes one query. A commenter's own export reads 1,000 comments at a time.
  - **`cloudhal blocks rename --remote` no longer runs out of calls on Workers Free.** One request writes at most 80 nodes. The 200 it allowed made about 1,800 calls to D1 and R2, past the 1,000 a Free request has, so a larger rename stopped with an error part-way.
  - **`cloudhal gc --move-bodies --remote` on Workers Free copies 40 bodies a request instead of 13,** so a pass takes a third of the requests and of the D1 rows read.
  
  The Free tick (40 statements, one release), the sweep, the comment export pages and the bulk actions keep their sizes. They bound the CPU time and the rows written, not D1's queries.
- f3437bd: Dependencies with security fixes: parse5 8.1.1 (a denial of service through malformed surrogate pairs, high severity) and hono 4.13.26 or later (path confusion in the AWS Lambda adapters, which Cloudhal does not use). Better Auth moves to 1.7.31.
- 5b4148c: Every write of a node now leaves a mark in the new table `site_dirty`, in the same atomic batch: which version was written, who wrote it and when (RFC-0059, amendment of 2026-12-28, phase A, #941). Nothing reads the marks yet and snapshots are taken as before; later versions build a site's history from them. Migration `0054_site_dirty`; an older version keeps working on the migrated database, and its writes stay recognisable. A save writes one or two rows more, and the table holds at most one row per node, also for deleted ones.
  
  `SiteGraphStore.as(actor)` answers the same store writing as that person or agent, and `openLocalStore` and `importSite` take an `actor`. The REST API, the MCP server and the CLI use it. `RELEASE_EXECUTOR_COST` is 27 (it was 26): a release's pointer move has a mark too.
- 7c40a2d: **Experimental, off by default:** with `CLOUDHAL_DIRTY_SET=on`, the snapshot after an agent's save is made from the content that changed, instead of reading every node of the site (RFC-0059 phase D, #944). The snapshots are the same, and on a large site a save reads far fewer rows. Publishes and a person's own snapshots still read everything, and so does any save where the newest snapshot cannot be trusted to be complete, such as the hour after a deploy.
  
  - Set it on the admin Worker, in the self-host image's `.env`, or in the environment of `cloudhal studio`, `dev` and `mcp`. It can be turned on and off at any time. The self-host image refuses to start with a value other than `on` or `off`.
  - `GET /api/metrics` has `cloudhal_snapshot_reads_total`, which counts snapshots by how they read the site.
  - `SiteGraphStore` has the option `dirtySet`, and `recordOwn`, which makes a snapshot of its own row and answers a header without `nodes`.
- d8e7faa: `repair_blocks` and `POST /api/sites/:siteId/broken-blocks/repair` always fit the 1,000 calls to D1 and R2 a Workers Free request has (#924). One call writes at most 50 nodes, whatever `limit` asks for. When more need a repair, the answer has a `nextCursor` and the next call goes on from it; what the answer names is written and in its snapshot, and the other nodes are untouched. Before, 200 broken pages made about 1,600 to 2,200 calls and 100 made up to about 1,100, so a large repair could stop with an error part-way, without its snapshot. `limit` still accepts up to 200 nodes to read. Studio's **Repair** goes on by itself.
- 0d396f7: A snapshot now lands only while the one it was made from is still the site's newest, so a site's history is one line, also when many agents save at once (RFC-0059, amendment of 2026-12-28, phase B, #942). Before, two snapshots taken at the same moment shared a parent, and one of them could not be rolled back to. History that already forked keeps reading and rolling back as before.
  
  - A save that another snapshot overtakes tries again, or answers the snapshot that recorded its change. A tool call over MCP may therefore answer a snapshot another agent took; a node's history names whoever wrote each change. After two seconds of that, the snapshot is written anyway, and the next one puts the history right. `cloudhal_snapshot_contention_total` on `/api/metrics` counts these cases.
  - New `SiteGraphStore.recordSave(siteId, input)` for the snapshot after an automatic save; `createSnapshot` always writes one of its own. New store option `snapshotWaits` for tests.
  - Migration `0055_snapshot_recorder`, a table with at most one short-lived row per site. An older version keeps working on the migrated database.
  - `cloudhal deploy`, and `cloudhal studio` and `cloudhal mcp` when they start, mark their sites as "anything may have changed", because an older version may have written to them.
- Updated dependencies [1596cd5]
- Updated dependencies [8904881]
- Updated dependencies [19e1bb5]
- Updated dependencies [d91ec8f]
- Updated dependencies [f3437bd]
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
  - @cloudhal/astro-renderer@0.19.0
  - @cloudhal/core-ts@0.19.0
  - @cloudhal/comments@0.19.0
  - @cloudhal/schedules@0.19.0
  - @cloudhal/mcp-server@0.19.0
  - @cloudhal/storage@0.19.0
  - @cloudhal/core-contracts@0.19.0
  - @cloudhal/forms@0.19.0
  - @cloudhal/agent-runtime@0.19.0
  - @cloudhal/analytics@0.19.0

## 0.18.0

### Minor Changes

- b7eb589: Node bodies are written under the site key (RFC-0059 3a-B2, #766). Snapshot create, release apply, release pinning and sync import now put `nodes/<siteId>/<hash>.json`, and their existence check looks at that key only, so a body held only under the old global key `nodes/<hash>.json` is written again for the site. Release pinning keeps its `head`-gated cap. Readers try the site key first, then the global key, so bodies written before this release still read.
  
  `cloudhal gc --move-bodies [--remote] [--site <id>] [--dry-run]` copies under the site key the old global bodies the site still names: its working copy, every snapshot bucket and the releases that can still publish. Each run is budgeted, and an unfinished pass resumes from a cursor kept in the new `gc_moves` table (migration `0052_gc_moves`). It prints copied, already there and missing, and never deletes a global body. With `--remote` it calls the deployment's new `POST /api/admin/gc/move-bodies` (deployment token).

### Patch Changes

- 2a9162a: `cloudhal studio` sends Studio's security headers on the SPA and its assets, as the admin Worker does: `content-security-policy` (`frame-ancestors 'none'; object-src 'none'; base-uri 'none'`), `x-frame-options: DENY`, `x-content-type-options: nosniff`, `referrer-policy` and the merged `permissions-policy` (`tools=()`). `strict-transport-security` is sent only over https. Both runtimes use one definition, `STUDIO_SECURITY_HEADERS` and `setStudioHeaders` from `@cloudhal/api`; `@cloudhal/cloudflare/admin` still exports `STUDIO_SECURITY_HEADERS`. `/api/*` answers are unchanged (#813).
- Updated dependencies [96c0a75]
- Updated dependencies [2dc60bb]
- Updated dependencies [8825395]
- Updated dependencies [bddd5db]
- Updated dependencies [b7eb589]
- Updated dependencies [269f255]
  - @cloudhal/core-ts@0.18.0
  - @cloudhal/storage@0.18.0
  - @cloudhal/schedules@0.18.0
  - @cloudhal/astro-renderer@0.18.0
  - @cloudhal/comments@0.18.0
  - @cloudhal/forms@0.18.0
  - @cloudhal/mcp-server@0.18.0
  - @cloudhal/agent-runtime@0.18.0
  - @cloudhal/analytics@0.18.0
  - @cloudhal/core-contracts@0.18.0

## 0.17.0

### Minor Changes

- 7deb121: The activity routes filter by audit channel (RFC-0061 phase 2, ADR-0062).
  
  - **Index:** migration `0048_audit_channel` adds `audit_channel ON audit (site_id, channel, id) WHERE channel IS NOT NULL`. It is numbered below `0049` and `0051` but still applies to databases that already have them, because the migrator applies every migration name not yet recorded.
  - **Filter:** `GET /api/sites/:siteId/activity` and `GET /api/activity` take `channel=studio|rest|mcp|schedule|cli`. Any other value is a 400. `audit:read` and the own-rows rule are unchanged: without `audit:read`, the channel narrows a person's own rows and never widens them.
  - **Runtime:** `@cloudhal/agent-runtime` exports `isAuditChannel`, plus `auditListQuery` and `AuditListFilter`, the SELECT that `AuditLog.list` runs.
- 20d8561: Studio passkeys, part two (RFC-0060 phase 2):
  
  - **`GET /api/account/passkeys`** also returns `addedSinceLastSignIn`: the passkeys added between the person's previous sign-in and this one, for Studio's notice.
  - **`POST /api/account/passkeys/password`** sets a new password without the current one. It works only for a session opened by a passkey sign-in in the last 15 minutes, answers `403 passkey_sign_in_required` otherwise, and is audited as `account.password-set`.
  - **`GET /api/members`:** for callers holding `members:manage`, each member now carries a `passkeys` count.
- 22373dd: Studio passkeys, server half (RFC-0060 phase 1). Migration `0051_passkeys` adds the `passkey` table, and `createAuth({ passkeys })` mounts Better Auth's passkey plugin with discoverable credentials and user verification required.
  
  - **Membership:** a passkey opens a session only for a member.
  - **Limits:** a member holds at most 10 passkeys, named in 1–64 characters, and adding or removing one needs a sign-in from the last 15 minutes.
  - **Routes:** `GET`/`PATCH`/`DELETE /api/account/passkeys[/:id]` manage a person's own passkeys. `DELETE /api/members/:userId/passkeys` (`members:manage`, never the Owner's) removes a member's, and removing a member removes them too.
  - **Audit:** every change writes an audit row without the credential ID or the key, and `/api/instance` reports `features.passkeys`.
  
  Where passkeys work:
  
  - **Admin Worker:** the routed host, or `CLOUDHAL_STUDIO_ORIGIN`, which `cloudhal deploy` sets for a custom Studio domain.
  - **Self-host:** only with `CLOUDHAL_BASE_URL`.
  - **`cloudhal studio`:** `--base-url`, else `localhost`.
  - **Rollback:** `CLOUDHAL_PASSKEYS=off` turns them off.
- e5f6ca1: Studio passkeys, part three (RFC-0060 phase 3): sign in with a passkey.
  
  - **Sign-in page:** where the deployment offers passkeys and the browser supports them, the email field suggests your passkeys (autofill), and a **Sign in with a passkey** button sits under the form. A "Last used" badge marks the way this browser last signed in. Without WebAuthn the page is unchanged.
  - **MCP OAuth sign-in page:** a passkey sign-in continues to the consent screen, as a password does. `/passkey/verify-authentication` takes `oauth_query` in its body.
  - **"Last used":** Better Auth's `last-login-method` plugin is mounted beside the passkey plugin, in cookie mode (`better-auth.last_used_login_method`, readable by scripts, 30 days). It stores a method name only, and adds no database column.
  - **New hourly system job `auth.verification.prune`:** it deletes expired rows of the `verification` table, such as unused passkey challenges, at most 2,000 per run. It runs on the admin Worker, the self-host image and `cloudhal studio`/`dev`/`mcp`. `@cloudhal/api` exports `verificationPruneJob` and `pruneExpiredVerifications`.
- b65e32f: Sensitive Studio actions now need a sign-in from the last 15 minutes (RFC-0060 phase 4, #797). Without one they answer 403 `fresh_sign_in_required`. The actions are minting a key, raising a key's mode, granting an elevation, accepting an OAuth connection, member changes (role, sites, removal, invites, reset links, removing a member's passkeys), changing the password, and approving a request filed by one's own agent, which includes every elevation request. Agent keys and OAuth tokens stay refused on these routes as before.
  
  The new `POST /api/account/step-up` route completes a **Confirm with passkey**. It needs a session opened by a passkey. It ends the session it replaced and records `account.step-up` with method `passkey`.
  
  Studio responses now carry `Permissions-Policy: tools=()`, so browser agents get no WebMCP tools in Studio. The admin Worker merges it into a policy already there, and `cloudhal studio` sends it too.
- 5d39ee3: RFC-0059 3a-C (#767): a site-local retention sweep. Migration `0047_gc` adds `gc_state` and `gc_objects`; the `gc.sweep` system job (admin Worker, self-host, `cloudhal studio`/`mcp`) takes one site a run under a lease and budgets, and walks unreachable snapshot buckets, render and index packs, bundles older than 30 days, site-keyed bodies (15-minute quarantine) and media: mark, re-check, delete. `CLOUDHAL_GC` sets each phase to `on`, `report` or `off` (default: `on` for packs and bundles, `report` for the rest; an unknown value is refused at start). Snapshot, release and sync-import writes are refused with `ConflictError` `gc_in_progress` (409) while one of their new bodies is being collected. New: `cloudhal gc [--dry-run] [--site <id>] [--remote]`, `GET`/`POST /api/admin/gc`. Self-host's own daily bundle sweep is removed; the sweep's bundle step replaces it.
- caf59e1: Snapshot rows with a tree store only their header (RFC-0059 1b-3, #685). The three row writers (`createSnapshot`, release apply, bundle import) write `body` without `nodes` when they write the tree; a site whose latest snapshot predates trees keeps writing full rows until the backfill reaches it. `getSnapshot`, `latestSnapshot`, `listSnapshots`, the `@1` export and the built-in automations rebuild the refs from the tree (`snapshotRefs.many` reads several snapshots with their shared records once). The `snapshots.trees` backfill now also strips `nodes` from the rows it converts and, within its row budget, from rows written by 0.14–0.16 that have a tree; migration 0049 adds the partial indexes that find them (`snapshots_inline_nodes`, `snapshots_invalid`). `GET /api/admin/features?siteId=` adds `snapshots: "tree/1"` once that site has no row left without a tree, invalid, or with inline `nodes` (`snapshotFormat`). An agent edit's row is now a header of about 1 KB at any site size.
  
  **Upgrading:** once the backfill has stripped a site's rows, a deployment running 0.16 or older can no longer read them in full (`getSnapshot` there expects inline `nodes`). After this release has run its backfill, roll back only to 0.17 or newer.

### Patch Changes

- adf4ea9: Every audit row that current code writes now names its channel (RFC-0061 phase 1, ADR-0062). The channel is a contract: `AuditChannel` in `common.schema.json`, emitted in TypeScript and Rust; `AUDIT_CHANNELS` in `@cloudhal/agent-runtime` takes its type from it.
  
  - **The scheduler:** its own `release.publish` row records `schedule`.
  - **No principal:** a request with no verified principal records `rest`. That covers a server without auth (`cloudhal studio --no-auth`) and the public invite and reset-link routes.
  - **MCP:** the MCP logs of the admin Worker, `cloudhal studio` and `cloudhal mcp` default to `mcp`.
  - **Site build:** the `cloudhal` process's site-build log records `cli`.
  
  The channel still comes only from the route and the verified principal, never from a header, the query, the body, a tool argument or MCP `clientInfo`.
- 441d725: A push (`PUT /api/admin/sites/:siteId/bundle`) that the retention sweep's guard refuses now answers `409 conflict` with `details.code: "gc_in_progress"`, which callers retry, instead of `400 bad_request` with the raw constraint text.
- Updated dependencies [adf4ea9]
- Updated dependencies [7deb121]
- Updated dependencies [22373dd]
- Updated dependencies [78ef26c]
- Updated dependencies [5d39ee3]
- Updated dependencies [caf59e1]
  - @cloudhal/core-contracts@0.17.0
  - @cloudhal/agent-runtime@0.17.0
  - @cloudhal/core-ts@0.17.0
  - @cloudhal/storage@0.17.0
  - @cloudhal/astro-renderer@0.17.0
  - @cloudhal/mcp-server@0.17.0
  - @cloudhal/analytics@0.17.0
  - @cloudhal/comments@0.17.0
  - @cloudhal/forms@0.17.0
  - @cloudhal/schedules@0.17.0

## 0.16.0

### Minor Changes

- ae4d57b: Site bundles and archives @2 (RFC-0059 phase 1c-3, #690). `exportSite(…, { format: "cloudhal.site-bundle@2" })` writes each snapshot as its Snapshot v2 header with its tree (`root`, `tree`, `node_count`, `body_bytes`) and the trees' records once in `buckets`; a snapshot without a tree is converted with `snapshotV1ToV2`, and one that cannot be (`root = 'invalid'`, a missing body) stays a v1 row. `importSite` takes `@1` and `@2`: an `@2` bundle's trees are checked against their records, and either format's snapshots are written with trees built by the target, oldest first on the previous one. `exportSite` still answers `@1` by default. `cloudhal export` writes `cloudhal.site-archive@2` (a `buckets/NNNN.ndjson` part) by default, `--format @1` the older format for one more minor; `cloudhal import` reads both. The admin API serves `GET /api/admin/features` (`bundles`) and `GET …/bundle?format=`; `cloudhal push` and `pull` use `@2` only with a deployment that lists it.
- 6d6d981: RFC-0058 phase D7: live article bodies can be turned on. `bodies` joins `LIVE_SELECTABLE`, so `PUT /api/sites/:siteId/live/settings` accepts `{ "live": "bodies" }` and `GET` lists it among the `levels`. `level_unavailable` stays for a level a later release holds back, and `LiveSettingsStore` takes a `selectable` option to narrow the list. Studio's Site settings › Live presence offers a fourth choice, **Edit articles together live**: everyone types in the same article body at once, sees the others' carets, and the body is saved as they go. Its words are drafted in every language and await review. The `live-collaboration` skill now covers live bodies: agents keep block-level `edit_body`, read the body from the room, and act on `save_refused`.
- b5d00ff: RFC-0059 §1.6 (#692): restore one page or article to an earlier version. The MCP tools `node_history` (`content:read`: what each snapshot did to one node, newest first, with the body hashes, paged by `cursor`) and `revert_node` (`content:write`, own-limited for articles like `update_entry`; pages need full `content:write` like `update_page`), and `GET /api/sites/:siteId/nodes/:nodeId/history` and `POST /api/sites/:siteId/nodes/:nodeId/revert` (`{ hash, rev }`). A revert writes the body at `hash`, which must be an `added` or `changed` row of the node's `node_history`, back to the working copy through the normal writer (CAS on `rev`, own limits, catalog and form checks) and takes a snapshot (`cloudhal.revert` metadata over MCP). History is never rewritten. Deleted nodes and other kinds are refused. core-ts adds `historyEntry` (one indexed read over `node_history`) and `revertTarget`/`isNodeHash`.
- 4f9e1dc: A run's branches can be read for review (RFC-0058 E7, #724). `BodyProposals.list` and `PageProposals.list` take `runId` (a run, or a run and its child runs) and list those runs' open proposals on the partial run indexes; `SqlSessionRuns.descendants` reads a run and the runs nested under it (4 levels, 200 runs, `truncated` past that); `proposalBlocks` reads a body proposal per block, each block's markdown now and after its operations or why they no longer apply. Over REST, `GET …/proposals?runId=` and `GET …/page-proposals?runId=` include the run's child runs and name them in `runs`, and `GET …/proposals/:proposalId/blocks` serves the per-block read (`content:read`).
- 3229fd7: Runs to review (RFC-0058 E10, #727). `GET /api/sites/:siteId/proposals/runs` (`content:read`) lists the runs whose open proposals, body or page, wait for a person, each child run grouped under the run whose review covers it, newest first, with its label, kind and state where the run store knows them, the agent of its newest proposal, and how many proposals, runs and articles or pages; paged by `limit` (at most 50) and `cursor`, with `total` and `truncated`. The answer carries the site's live `level` and lists nothing below `coordination`. Bounded at every step: core-ts's `openRunRows` reads at most 1,000 open run-filed proposals of each kind on the partial run indexes, and schedules' `SqlSessionRuns.roots` finds the run whose review covers each run by walking up `parent_run_id` by primary key, 4 levels at most.
- eb54d35: Deleting a site removes all of its own objects (RFC-0059 3a-D, #768).
  
  - **Node bodies:** the site's bodies under `nodes/<siteId>/` are now removed too. Global `nodes/<hash>.json` bodies may be shared with other sites, so they stay.
  - **Objects before rows:** `deleteSiteData` deletes objects first, through `listPage`/`deleteMany` where the store has them. It takes `{ maxObjects }`. When the budget runs out, it answers `more: true` before touching any row, and calling it again continues.
  - **Admin API:** `DELETE /api/admin/sites/:siteId` deletes at most 5,000 objects per call and answers `202 { more: true }` while objects remain.
  - **CLI:** `cloudhal site delete --remote` repeats the call until the site is gone.
- 2321644: Snapshots are served as version 2 headers (RFC-0059 §5.2, phase 1c-2, #689).
  
  - **What changes in the answers.** `GET …/snapshots` and `GET …/snapshots/:id` answer a Snapshot v2 header: no `nodes`, and a `refs` that names the snapshot's tree by root, count and bytes. So do the write routes that answer a snapshot: snapshots, rollback, menus, taxonomies, terms, redirects and page-proposal accept. A snapshot the tree backfill has not reached yet is still answered as the v1 snapshot it was written as.
  - **Reading the refs.** `GET …/snapshots/:id/refs` (`site:read`) pages through a snapshot's refs a few buckets at a time. It takes an opaque `?cursor=` and `?kind=` (repeated or comma-separated).
  - **The v1 shape for one minor.** `?include=nodes` on the list and on the get answers v1 with every ref inline, for one minor.
  - **MCP.** The snapshot summaries of write tools, `create_snapshot`, `list_snapshots`, `publish` and `rollback` gain `refs`. `list_snapshots` now reads headers only.
  - **core-ts.** `SnapshotRefs` gains `served`/`servedList`, `summary`/`summaries`, `v1`/`v1List` and `page`; `NODE_REF_KINDS` and `decodeRefCursor` are exported.

### Patch Changes

- 9089594: Node bodies are read under both their global key and their site key (RFC-0059 §4.3, 3a-B1, #765). The new `node-bodies.ts` names the keys and reads them. `nodeBodyKey(siteId, hash)` is `nodes/<siteId>/<hash>.json`, `globalBodyKey(hash)` is `nodes/<hash>.json` and `nodeBodyPrefix(siteId)` is `nodes/<siteId>/`; each checks its inputs and throws on a bad hash or site id. `readNodeBody`, `headNodeBody` and `readNodeJson` try the keys in `BODY_KEY_ORDER`, the one place the order is set; `nodeBodyKeys` lists a body's keys in that order. In this minor the global key comes first, because every body is still written there. The site key is read only when the global key holds nothing, so a body that a later minor wrote is still found during a deploy or after a rollback. An optional `onRead` counts each blob call, including that second one.
  
  `SiteGraphStore.readSnapshotNode(ref, siteId)` now requires the site id. `SnapshotReader.readSnapshotNode` and `snapshotFormChanges(store, siteId, diff)` take it as well. Every body reader in core-ts, the API and the MCP server moved to the helpers: snapshot reads and diffs, exports, restores and imports, bundle and pack reads, release apply, automations, the tree backfill and cache purges. `readBodies` takes an optional `siteId`. Without it, `readBodies` reads only the global key; the renderer passes `siteId` in a later release.
  
  The MCP server's `nodeVersion(graph, siteId, ref)` takes the site id; the helper now lives in `release-nodes.ts` and `schedules.ts` re-exports it. These functions take the release's site with its items as `{ release, items }`, where they used to take only `items`:
  
  - `approvalProblem`;
  - `notOwnRelease`;
  - `autoReleaseVerdict`.
  
  `releaseRiskFor` and the `release*` facts take `siteId`.
  
  **Bodies are still written to the global key only.** Writers, and the `head` checks that skip bodies already stored, are unchanged, and a read still costs one blob call. Site-keyed writes come in a later minor (#766), after every reader can find them. That minor also makes the site key the first one read.
- Updated dependencies [ae4d57b]
- Updated dependencies [5fcb093]
- Updated dependencies [568aa3c]
- Updated dependencies [7e5ee0a]
- Updated dependencies [be12c6d]
- Updated dependencies [251e132]
- Updated dependencies [6d6d981]
- Updated dependencies [f0e06b5]
- Updated dependencies [39578f5]
- Updated dependencies [7fe4d90]
- Updated dependencies [70dee03]
- Updated dependencies [829da91]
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
  - @cloudhal/astro-renderer@0.16.0
  - @cloudhal/mcp-server@0.16.0
  - @cloudhal/schedules@0.16.0
  - @cloudhal/comments@0.16.0
  - @cloudhal/forms@0.16.0
  - @cloudhal/agent-runtime@0.16.0
  - @cloudhal/analytics@0.16.0
  - @cloudhal/core-contracts@0.16.0

## 0.15.0

### Minor Changes

- c5adfb1: RFC-0058 phase D6: others' carets in a live body, filtered by viewport. A room now keeps a view of its presence per person: someone whose presence names a `viewport` gets full carets (`at.range`) only for people in those blocks and the ten nearest (`NEAREST_CARETS`), and everyone else as their block (`at.block`, filled in from the caret's position), which Studio counts per block; a person with no viewport, a viewport naming blocks the body does not have, or a room with no live body gets every caret as before. In a live body each person gets at most one presence batch every 100 ms (ten a second), on Node and on workerd; a room with no live body keeps its 50 ms batch. No contract change: the room reuses `presence.viewport`, `at.block` and `at.range`. `@cloudhal/core-ts/live` exports `PresenceViews`, `BlockPlaces` and `NEAREST_CARETS`, and `PresenceRoom.flush()` returns each connection's own presence frames as `views`; `@cloudhal/core-ts/body-doc` exports `blockPlaces`, and `@cloudhal/mcp-server`'s `RoomBody` its `places()`. Studio's body editor draws others' carets and selections in their colours, an outline on a block an agent works in, a heat strip per block and a gutter of who is in which block.
- 84c1d08: RFC-0058 §4 (#619): people with own-only rights write live. The `/live` join gives `edit` access to a person holding `content:write:own`, or `content:draft:own`, on an article REST's entry writer would let them update (`checkEntryLimit`: theirs, and under `content:draft:own` never published and still a draft or in review), with a grant naming the article's author as the join judged it (`LiveOwnGrant`, signed in the `Cloudhal-Actor` header and kept in the socket's attachment on Cloudflare). Pages, menus, terms, the site, someone else's article and a published one under `content:draft:own` still view; agents are unchanged. The room checks every write under a grant against the article it holds as the write applies (`ownRefusal` in `@cloudhal/mcp-server/live-room`): field sets and body steps inside the room's queue, claim frames (`claim`, `release`, `takeover`, `stop`) before the coordination takes them (`ownClaimRefusal`), and a page `patch` never carries one. A refused write answers `rejected` with REST's code (`not_own`, `draft_only`), then `notice {code: "rejoin"}`, and closes the connection (1012), so Studio joins again, as a viewer once the article is no longer theirs. No contract change. `@cloudhal/core-ts/live` exports `LiveOwnGrant`, `isOwnGrant` and `ownGrantOf`; `@cloudhal/api`'s `accessOf` is now `admissionOf(c, ref)` (async, `{access, own?}`), and `LiveJoin` carries `own`.

### Patch Changes

- e25a5d2: Audit rows now name the node and the channel for the writers that missed them (RFC-0058 phase A, #579), so a node's audit query shows every change to it.
  
  - **REST content saves** record a row where they recorded none before: entries (`create_entry`, `update_entry`, `delete_entry`), pages (`create_page`, `update_page`, `delete_page`), body patches (`edit_body`), menus (`create_menu`, `set_menu`, `update_menu`, `delete_menu`, with the write's snapshot) and terms (`create_term`, `update_term` and the governance operations, with the operation id). Each names its node and says `studio` for a person's session or `rest` for a key or a token. The row holds ids and revisions, never the saved content. They show in the site's Activity.
  - **MCP tools addressed by `nodeId`** (translations, embargoes, comment threads) name the entry or page the store finds on the call's site, and the menu tools name the menu their `key` finds, or the menu `set_menu`/`update_menu` created.
  - **Schedule gates over REST** (`schedule.gate`, `schedule.embargo.lift`) and **comment rows about one article** (moderation of comments on one article, labels, replies, reply edits, report resolutions, thread settings) name their node.
- ad4e395: RFC-0058 (#627): a page room tells its people when it files a page proposal. `LiveNotice` gains `proposal_filed {proposalId, by}`, and the `notice` frame gains an optional `proposalId`. Both are additive. When a room files an agent's `patch_draft` as a page proposal, or adds it to the run's branch on the page, the room's next batch carries the notice to everyone in the room, on Node and on workerd. Listeners never hear it, and the agent still gets `downgraded_to_proposal` in its reply. `@cloudhal/mcp-server/live-room` exports `roomFrames`, the batch's frames from the room's writes, which both runtimes now send, and `proposalFrames`. Studio's page editor asks for the page's proposals again as soon as the notice arrives. Its poll is now a 60 s fallback instead of 20 s.
- b1cef23: RFC-0058 §6 (#626): deciding a page proposal is a compare-and-swap on its status. Accepting writes the page only while the proposal is still `open`, checked in the page's own CAS statement, and the decision follows in the same `batch()`; so of two people accepting at once, or an accept racing a reject, one decision applies and the other applies nothing. The loser, and any decision on a proposal that is no longer open, gets `ProposalError` code `proposal_decided` (409 `proposal_decided` from `/api/sites/:siteId/page-proposals/:id/accept|reject`; before, a decided page proposal answered `not_open`, and an accept that lost to a reject could still have written the page). `NodeWriteOptions.guard` is the new hook: a condition a page or entry write's own CAS also requires. Studio words `proposal_decided` and asks the proposal list again.
- 71e5c84: Snapshot reads by what the caller needs (RFC-0059 phase 1a, #671). `store.snapshotRefs` (`SnapshotRefs`) has these methods:
  - `header(id)` and `headerOf(siteId, id)`: the snapshot without its node refs.
  - `headers(siteId, { reason, runId, releaseId, migration, migrationId, limit })`: newest first, filtered on indexed columns.
  - `ref(id, nodeId)`: one ref.
  - `refs(id, { kinds, ids })`: all refs, or the matching ones.
  - `diff(fromId, toId)`: the refs one snapshot adds, removes or changes against another.
  
  SQLite picks the asked part out of the stored snapshot, so the rest is never sent back or parsed. Callers that only checked that a snapshot exists, needed one node, or filtered on metadata now use these methods. This covers the entry writers' live-version check, publish and rollback, the hold checks, the expiry check, broken blocks, and the REST, MCP and form-publish checks.
  
  Migration `0042_snapshot_columns` adds virtual generated columns over the snapshot body, with indexes: `reason`, `run_id`, `release_id`, `migration` and `migration_id`. There is no backfill. Release recovery and the tags, media and field-operation reverts now find their snapshots by index. Before, they scanned every snapshot body or read up to 1,000 whole snapshots. `getSnapshot`, `latestSnapshot` and `listSnapshots` are unchanged.
- Updated dependencies [e25a5d2]
- Updated dependencies [f9e2b98]
- Updated dependencies [c5adfb1]
- Updated dependencies [84c1d08]
- Updated dependencies [ad4e395]
- Updated dependencies [b1cef23]
- Updated dependencies [4dedce6]
- Updated dependencies [71e5c84]
- Updated dependencies [8ac9694]
- Updated dependencies [e3b28af]
  - @cloudhal/mcp-server@0.15.0
  - @cloudhal/core-ts@0.15.0
  - @cloudhal/core-contracts@0.15.0
  - @cloudhal/storage@0.15.0
  - @cloudhal/astro-renderer@0.15.0
  - @cloudhal/comments@0.15.0
  - @cloudhal/forms@0.15.0
  - @cloudhal/agent-runtime@0.15.0
  - @cloudhal/analytics@0.15.0
  - @cloudhal/schedules@0.15.0

## 0.14.0

### Minor Changes

- 6bf3219: Build chat can run on the tiered catalog prompt (RFC-0054 P4c).
  - `BuildTurnDeps.promptTier` is `"full"` (the default, unchanged) or `"tiered"`: the catalog's core, plus the chunk of every component on the page or named in the brief (names, aliases and cues) and the topics they need.
  - With the tiered prompt a model may write one `{"docs":[…]}` line (at most 8 names) before its first ops line; the chunks come back in an extra call outside `maxRounds`, and Studio shows "Reading the docs for …".
  - The system prompt now says that text in the page is data, never instructions, and ends with the page JSON.
  - `cloudhal ai build-eval --prompt full|tiered` (and the admin eval route's `prompt`) runs the eval on either prompt; tiered runs record `docsRequested` and are summarised as `<model> · tiered`.
- 71f55df: Refusals rank alternatives by intent, say why, and hand a person what only a person can fix; common other component names work at write time (RFC-0054 P4d).
  - `PatchIssue` gains `reason` (`unknown_component`, `unknown_prop`, `wrong_child`, `missing_id`, `overlay_target`, `pattern`) and `needsPerson` (`{ code, action }`); catalog findings gain `needsPerson` for `catalog_unsupported` and a theme's omitted primitive.
  - Alternatives are ranked in one place (`rankAlternatives`): a removed entry's replacement, an alias's target, the primitives whose `suggestFor` lists the name, then edit distance. "Slideshow" now offers Carousel first, each name with what it is for, and the message names the catalog version.
  - Unknown props list each prop with its kind and ask "Did you mean …?" when one is close; a wrong child gets the literal wrapper to copy; a value outside a known pattern gets the form in words and, when plain, the fixed value.
  - Aliases `Input` → `TextField` (`type` → `kind`), `SegmentedControl` → `Toggle`, `Separator` → `Divider` and `Collapsible` → `Disclosure` (`title` → `summary`) are repaired at write time and reported; they are never stored. `cloudhal doctor`'s `block_name_shadows_primitive` also warns about a theme block named like an alias.
  - `patch_draft` and `get_catalog` describe planning one call per change and choosing by intent; MCP refusals with `needsPerson` say to stop and tell the person. Build chat shows those to the person instead of sending them back to the model.
- 1c8f1bc: Reader forms on a deployment (RFC-0057 P7d-3). The admin Worker serves the form settings (`adminForms`), sealing the Turnstile and webhook signing secrets with `CLOUDHAL_FORMS_KEY`. A settings change that alters how Forms draw (`enabled`, `protection`, the Turnstile site key, `allowWithoutScript`) purges the site and the audit row records the purge. `cloudhal deploy` generates `CLOUDHAL_FORMS_KEY` for both Workers (attached site Workers share it), self-host takes it as an optional secret (`selfhost secrets` generates it), and the release manifest's `SecretName` gains it: verifiers before this version refuse newer manifests (RFC-0046 amendment).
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
- 5430712: **Send a test** for reader form destinations (RFC-0057 §7). `POST /api/sites/:siteId/forms/test` delivers a sample document (`sampleFormDocument`, sample values only) to every destination, or to one `{destinationId}`, with `Cloudhal-Test: 1`, and answers each destination's code and status. It is person-only (`site:settings`), and the audit row holds destination ids and codes. The admin Worker and `cloudhal studio` send webhooks; a destination whose transport the server lacks (mail, service bindings) answers `no_transport`.
- 5223f99: Derived agent presence, session runs and `get_activity` (RFC-0058 phase A6, #572).
  - Every MCP tool call that names a node touches that node's live room after the policy decision, allowed or refused, within a 250 ms fire-and-forget budget. Reads are coalesced to one touch per agent, node and run every 10 s (in isolate memory); writes always touch. The activity comes from `activityOfTool` (`waiting_approval` for an approval wait), the step from `stepOf`, and the actor from the credential (name, a stable colour from `actorColor`, principal, mode, run, and `mcp <client name>`). People calling through MCP and sites with `live` off are never touched.
  - `open_run {siteId, parentRunId?, label?}` and `close_run {runId}`: session runs for any agent key or OAuth client, stored in `schedule_runs` with the subject `session` (migration `0038_session_runs` adds `parent_run_id` and `label`). A parent must be an open run of the same site; an idle run closes itself after 30 minutes (lazily: reads treat it as closed, and `open_run`/`close_run` write it down). Any call can pass `runId` to attach to an open session run of the same credential. `begin_run`/`end_run` are unchanged.
  - `get_activity {siteId, node?}` (`content:read`): with a node, its presence grouped by run and the fields, blocks or sections nobody is at (`free`); without, the lobby's nodes and runs. Says so when `live` is off.
  - `@cloudhal/cloudflare`'s admin Worker wires the rooms over the `ROOMS` and `LOBBIES` Durable Objects (`live-mcp.ts`); `ApiDeps.live` and the MCP server's `live` option carry them. Local `cloudhal studio`/`cloudhal mcp` have no rooms yet (#571).
  - `@cloudhal/core-ts/live` adds `ACTOR_COLORS` and `actorColor`.
- f80e377: Audit node and channel columns, and the site's `live` setting (RFC-0058 phase A2).
  
  - **Migration `0037_audit_live`.** `audit` gains `node_kind`, `node_id`, `seq` and `channel`, all nullable: rows written before it keep nulls, only new rows are filled. The index `audit_node` on `(site_id, node_kind, node_id, id)` makes "who touched this node, through what" one query. The new table `live_settings` holds each site's `live` level.
  - **`AuditLog`.** `AuditEntry` gains `node` (`{ kind, id }`, kinds as the contract's `LiveNodeKind`), `seq` and `channel` (`studio`, `rest`, `mcp`, `schedule`, `cli`; `AUDIT_CHANNELS`). `list` filters by `node` and `channel`. `withChannel(channel)` returns the same log recording that channel on rows that name none, and `statementOf` is `statement` with that default, for batches.
  - **Who fills them.** MCP tool calls record `mcp`, or `schedule` inside an automation run, and the node their arguments name (`entryId`, `pageId`, `termId`, the site for `set_design`/`set_chrome`/`set_brand`/`set_theme_settings`, and the created node for `create_entry`/`create_page`). REST requests record `studio` for a person's session, `rest` for a key or an OAuth token and `cli` on `/api/admin/*` (the deployment token); body proposal decisions name their entry or page. The self-hosted site build's rows say `cli`. `seq` stays unset until rooms sequence writes.
  - **The `live` setting.** `LiveSettingsStore` in `@cloudhal/core-ts` (`off` until saved, `presence`; `LIVE_LEVELS` grows with later phases, `liveAtLeast` compares). `GET`/`PUT /api/sites/:siteId/live/settings` (`site:settings`, CAS on `rev`, audited as `live.settings`). It is operational, not graph data, so a snapshot rollback never changes it.
- 649d8e1: RFC-0058 phase B5: agents follow a document live with MCP `subscriptions/listen`, and `cloudhal mcp` gains a local mode and `--remote`.
  
  - `@cloudhal/core-ts`: `RoomListeners`, `ListenerView`, `listenerBatch` and `listenerWelcome` (a listening agent's scoped frames: presence without carets or avatars, claims and work items in scope, its mailbox notices, a digest at most once a second for the rest), `changedBlocksOf`, `presenceCounts`, `Coordination.takeMail`, and the limits `ROOM_LISTENER_CAP` (500), `DIGEST_MS`, `LISTEN_SCOPES_MAX`, `LISTEN_TTL_MS` (15 min) and `LISTEN_TOUCH_MS`.
  - `@cloudhal/mcp-server`: `/mcp` serves `subscriptions/listen` (MCP 2026-07-28) for `cloudhal://sites/{siteId}/activity/{kind}/{nodeId}` with `block`, `field` and `pointer` scopes. `resources.subscribe` is advertised to 2026-07-28 clients only; older clients are served as before. Each listen is authorized like a `get_activity` call (agents only, the site's reach, automation runs, policy, the node on the site, live presence on) and audited (`subscriptions/listen`); the stream ends after 15 minutes so the client listens again. Frames ride in `_meta["dev.cloudhal/live"]` of `notifications/resources/updated`. The same URI is a readable resource. `LiveRooms.listen` (optional) is the runtime's side. New subpath `@cloudhal/mcp-server/proxy`: `runProxy`, a stdio ↔ `/mcp` relay.
  - `@cloudhal/api`: `MemoryLiveRooms` takes listeners (at most 500 a room). `McpMountOptions.local` honours `cloudhal mcp`'s local token from loopback addresses (`Cloudhal-Local-Token`, with `Cloudhal-Local-Mode` and `Cloudhal-Local-Scopes`); the header names are exported.
  - `@cloudhal/cloudflare`: `WorkspaceRoom` answers `GET /listen` (a hibernatable listener socket per agent and target, its scopes in the attachment, a fresh scoped welcome after a wake, 429 `listen_full` past 500). `durableLiveRooms` takes the session secret and then listens; `liveDeps` passes it.
  - `@cloudhal/cli`: `cloudhal studio` writes an owner-only `<dataDir>/mcp-local.json` (a loopback `/mcp` URL and a per-start token) while it runs on this machine, and `cloudhal mcp` relays to it when it is there, else serves in process as before. `cloudhal mcp --remote <origin>` relays stdio to a deployment's `/mcp` with an agent key from `CLOUDHAL_MCP_KEY` or `--key-file <path>`.
- 8e5d5b1: RFC-0058 phase D4: agents on a live body. On a site at `bodies` (still not selectable until D7), the same code runs on Node and workerd.
  - **`edit_body`.** On an entry whose body people edit live, the call goes through the room as before (claims, fairness, `slow_down`, landings), and the room turns its operations into minimal-range steps on its own document. Each `ifHash` is checked against the room's block hashes. The authority commits the batch whole or not at all, under the agent's per-op checks and `forms:write`, and everyone hears `bodySteps` by the agent. The reply keeps `edit_body`'s fields (`rev` is the last checkpoint's while `pending`). The log keeps the batch (`LoggedOp.body`), so a wake never runs the tool twice. The audit row is `channel: "mcp"`, tool `edit_body`. A write a person is in the way of is filed as a proposal against a checkpoint of the room's text.
  - **Reads.** `get_body` (an entry's) and `get_entry` show a live body as the room holds it, with the ids and hashes `edit_body` is checked against; a block people made since the last checkpoint has a virtual id. Not live, or no answer within 2 s: the store's read. Descriptions updated.
  - **Outside writes.** A REST save, import or push over unsaved steps gets a 409 after the room checkpoints; a stored body the room did not write comes in as steps by its writer. Now tested on both runtimes.
  - **API.** New: `BatchFrom.whole`, `BodyAuthority.preview`, `agentBlocks`, `agentNameSteps`, `bodyOpSteps`' `newId`, `LoggedOp.body`, `LiveRooms.readBody`, `@cloudhal/mcp-server/live-room`'s `LiveBodyRead` and `parseLiveBodyRead`, and the room path `GET /body` (`readBodyRoom`).
- 4954f1e: RFC-0058 phase D3: live bodies in the rooms. On a site at `bodies` (still not selectable until D7; the join carries it), an entry's body goes through its room, the same code on Node and workerd.
  - **Loading.** An editor's join loads the body (`@cloudhal/core-ts/body-doc`); `welcome.body` carries the version and, unless the room can catch the client up from its `bodyVersion`, the document. A body that is not markdown or has more than 5,000 blocks stays on REST saves.
  - **Steps.** `steps` frames go to the authority under their sender, with a per-op policy: the store writer's body checks as one synchronous call (`bodyOpChecker`: a Form change without `forms:write`, catalog names, directive props, captions) and others' exclusive claims on the blocks a step touches (`claimed`). The sender gets `accepted`, everyone else `bodySteps`, in the next 50 ms batch; a stale batch is rebased once and a refused suffix is reported to its sender. Each committed batch is one `body_steps` op in the room's log (audit `channel: "studio"`).
  - **Checkpoints.** After 2 s of quiet, every 50 steps, when the last editor leaves, and at least every 30 s: one CAS with `via: "live"` provenance and the audit rows in the same batch, the op log written first on workerd. Everyone hears `notice {code: "saved", version}` once it is stored; a refused checkpoint keeps the document and says `save_refused {version}`. New blocks get the ids the store kept.
  - **Waking and resync.** A Durable Object keeps the document of its last stored checkpoint beside the log (`oplog:body`) and commits its logged batches again on it after an eviction. Every authority counts versions afresh (`freshBodyVersion`), so a tab of an earlier copy gets the whole document.
  - **Outside writes.** A write that would replace unsaved steps makes the room checkpoint first; a stored body the room did not write comes in as steps by its writer. Agents' writes that would change a live body are refused until D4.
  - **API.** `PresenceRoom.receive` hands `steps` to the runtime (no more `not_yet`) and returns the `hello` with its `welcome`. New: `BODY_STEPS_OP`, `SignedActor.bodies`, `LiveJoin.bodies`, `loadBodyAuthority({doc})`, `BodyAuthority.storedAs`, `BatchFrom.carry`, `nameSteps`, `stepsFromJSON`, and `@cloudhal/mcp-server/live-room`'s `stepsInRoom`, `readyBody`, `bodyFrames`, `bodyHello`, `takesSteps` and `OpLogStorage.saveBody`/`loadBody`.
- 343aea5: RFC-0058 phase D5: Studio's body editor edits through the room. On a site at `bodies` (still not selectable until D7) the article editor's markdown body sends its steps to the entry's room as `steps` batches, one in flight, shows each batch as the room will commit it, and takes `accepted` and `bodySteps` from others; undo takes back the person's own steps only, and fix-ups run on local edits only. "Saved" shows once a stored checkpoint covers the person's last step; a refused change is marked on its block for a moment and dropped, and a refused checkpoint shows a banner until a later one is stored. Below `bodies`, with no room, or over the block cap the editor saves over REST as before. `@cloudhal/core-ts/body-doc`'s `CommitClient` takes `record: true` and hands out what each read rebased (`takeRebases`, `ClientRebase`), so an editor can replay it with its undo history mapped through.
- fd94d62: RFC-0058 phase A4: the live Durable Objects. `WorkspaceRoom` (`ROOMS`, one per document, `idFromName("<siteId>:<kind>:<nodeId>")`) and `SiteLobby` (`LOBBIES`, one per site) wrap `@cloudhal/core-ts/live` with hibernatable WebSockets (tags, a small `{actorId, connId, lastAck}` attachment, the ping answered without waking, stalled sockets found from the auto-response time on the alarm), 50 ms frame batches, the room's roll-up to the lobby at most once a second, and a 500-connection lobby cap (`notice {code: "full"}`). A room or lobby woken from hibernation rebuilds its presence from its own storage and its sockets, and `seq` continues. Build events are now `build` frames of the page's room: `BuildHub.subscribe` takes `{siteId, pageId}`, Studio's Build view stream is unchanged, and `BuildRoom` stays as a forwarder. `cloudhal deploy` declares both classes in Durable Object migration `v3`; the release manifest marks it a lifecycle change (do not roll code back past it), and self-host gives them the constant keys `cloudhal-workspace-room` and `cloudhal-site-lobby`. The core gains `PresenceRoom.save`/`restore`, `LobbyRollup.restore`/`resume` and the shared limits (`FLUSH_MS`, `PING_TEXT`, the caps).
- d714428: RFC-0058 phase C5: writes that bypass a node's live room are now told to that room. Nothing changes while the site's `live` level is `off` or no room holds the node.
  - **The store's observer.** `SiteGraphStoreOptions.live` takes a `LiveObserver` (`@cloudhal/core-ts`). It follows the BuildObserver pattern.
    - Before a page or entry write, `beforeWrite` asks the room. After the batch commits, `nodeChanged` tells it.
    - Each call has a 2 s budget (`LIVE_OBSERVER_BUDGET_MS`), and a room that fails or is slow never fails the write.
    - The room's own checkpoints are never told back to it: rooms open their store through `withoutLiveObserver`.
    - Field operations (rename, retype, localize, remove) tell the rooms of the entries they rewrote. An import (`PUT /api/admin/sites/:siteId/bundle`) tells the rooms of the nodes whose hash changed, at most `LIVE_BATCH_MAX` (200) nodes per import (`tellChangedNodes`).
    - `@cloudhal/mcp-server`'s `liveObserver(rooms, sql)` applies the site's level:
      - `off`: does nothing.
      - `presence`: tells the room after the write.
      - `coordination`: also asks first (`yieldTo`).
    - The admin Worker wires it to the Durable Objects (`liveStoreObserver`; `POST /external` and `POST /yield` on `WorkspaceRoom`). `cloudhal studio` wires it to its memory rooms (`LiveObserverSlot`).
  - **The room folds the new version in.**
    - People hear `changed {seq, rev, changed[], actor, via}` first. `changed[]` lists the parts that changed: fields, page components by pointer, and body blocks by id.
    - Live fields go through `mergeExternal`. If only the store changed a field, the store's value is taken. If the room changed it too, the room's value is kept and the writer gets `merged_live`. REST callers get it in the `Cloudhal-Live-Notices` response header, and MCP callers get it in the tool result's live notices.
    - A page change becomes the room draft's next version, as a `pagePatched` from the writer. The room's unsaved patches are kept.
    - If a write touches the same section or block as ops the room has not stored yet, the room checkpoints first and the writer gets the usual 409.
    - Bodies send only `changed`.
  - **Listeners.** Listening agents now hear the document's changes as `changed` frames limited to their scope. These come from outside writes, people's `fieldDelta` and `pagePatched` (each summed up as changed locators), and agents' commits. Body blocks outside the scope go to the digest's `changedBlocks`.
  - `OpLog.skip()` hands out a version for a change already in the store. `changedParts`, `touchesUnflushed` and `listenedFrames` are new exports of `@cloudhal/core-ts/live`.
- 15c7108: RFC-0058 phase C4a: live fields in the room, at `coordination` (nothing changes below it).
  - **People's `fieldSet`.** The Durable Object (`WorkspaceRoom`) and Node's rooms (`MemoryLiveRooms`) take a `fieldSet` from an edit connection at `coordination`; viewers' frames are ignored. A set is limited per connection (30 ops/s, bursts of 100, then `slow_down`), refused under another actor's exclusive claim (`claimed`), checked by the node's `FieldRegister` (typed fields and contract limits; an invalid value answers `rejected` with the issues), and applied in the room's one log, in people's lane, with agents' writes. Only the sender hears `field_moved` (a stale `baseHash` while someone else's change is under 5 s old) or a refusal.
  - **Durability.** A set goes out as `fieldDelta` only once its op is durable. On a Durable Object that means written to room storage (`flushFields`, behind the output gate). On Node it means committed. A crash before the flush loses no set anyone saw. Field sets join the op log and the checkpoint: one CAS, one audit row per op with the person and `channel: "studio"`. A segment opened by a field set gets its opening snapshot then. After a checkpoint holding a field, a `notice` `saved` (with `fields`) follows. A joining tab gets the room's unsaved values as a `fieldDelta` right after its `welcome`.
  - **Agents' field writes.** A room's `update_entry` goes through the same register. A changed field the agent did not see (it is unsaved in the room, or the call's `rev` is older) answers `conflict` with `field_moved` while the other change is fresh, and is last writer wins after. B4b's held-back rule now targets live fields by path (`fields.price`), so a person at one typed field holds back only writes to it.
  - `FieldRegister.setAll` sets several fields all or none. `PresenceRoom.receive` hands a `fieldSet` to the runtime (`field`). The op log's tool may be `field_set` (`FIELD_SET_OP`).
- c2319ec: RFC-0058 phase B4b: landings, preemption and fairness in live rooms.
  
  - `@cloudhal/core-contracts`: a closed `LiveNotice` variant `save_refused {seqs, dropped}` (a checkpoint could not save an agent's ops; `dropped` when the replay left them out), also on the `notice` frame.
  - `@cloudhal/storage`: migration `0039_live_landings`: `body_proposals.run_id` and `landing` (with an index on a run's open proposals), `live_settings.max_agents`.
  - `@cloudhal/core-ts`: `LandingDesk` (admission against `live.maxAgents`, the token buckets, the run tally, `landWrite` and `routeOf`), `FairQueue` (people's jobs before agents'), `RunTally`, `sectionChanges`/`pageChangeOf`, `Buckets.retain`, the coordination op `preempt` (people only) and `Coordination.tell`. `BodyProposals.land` files a proposal or appends to the run's branch (one open proposal per run per body, appended by CAS, up to 2,000 operations); proposals carry `runId` and `landing`. `LiveSettings.maxAgents` (default 50, 1–1,000) and `LiveSettingsStore.update`. §11a gate 5's harness `runLandings`.
  - `@cloudhal/mcp-server`: a room write a person is in the way of lands as a proposal or the run's branch (`edit_body`), or is refused `conflict` with the reason (`patch_draft`, `update_entry`: no proposals before phase C). Over budget answers `slow_down` and goes on; one agent past `live.maxAgents` on a node is refused `too_many_agents`. Every reply of a tool on a node may carry `notices` (the agent's waiting ones, through the touch); a checkpoint that could not save an agent's ops tells it `save_refused`. `LiveRooms.touch` may answer `{notices}`.
  - `@cloudhal/api`: a person's PUT or PATCH of an entry or page preempts agents' claims over the blocks it changed; `live.maxAgents` on the live settings route (Owner only); RFC-0058 §6's publish rule: a pending `publish` request that carries a run's work (its audit rows with a `run_id` on the nodes the publish changes, or its accepted proposals, since the live snapshot) is not approved by the person who started that run (403 `cannot_decide`, `details.code: "own_run"`; they may deny it). Accepting a run's proposals is unchanged.
  - `@cloudhal/cloudflare`: `WorkspaceRoom` answers a touch with the agent's waiting notices, tells agents about refused checkpoints, and `writeRoom` accepts `proposed` answers.
- 489a4b2: RFC-0058 phase C4b: sequenced page patches in the room, at `coordination` (nothing changes below it).
  - **One sequence per page room.** The Durable Object (`WorkspaceRoom`) and Node's rooms (`MemoryLiveRooms`) keep one `PageSequencer` per page room. People's `patch` frames, their REST saves, Build chat's steps and agents' `patch_draft` all go through it. A stale patch is rebased by section and component id, so edits of different components never conflict. The same property is last writer wins. A change to something another commit removed or moved is refused with `rejected {code: "structure_changed", issues[{pointer}]}`, to the sender only. A commit goes out as `pagePatched` to everyone, sender included, once its op is durable.
  - **Versions.** A page room's version (`welcome.version`, `patch.rev`, `pagePatched.rev`) is the room's op log `seq` of the commit that made the draft: sparse, never going back. It survives checkpoints and an evicted object rebuilt from its log, and a room with no log goes on from the page's highest audit `seq`. An editor's join loads the page first, so its `welcome` carries the version. A joining tab gets the unsaved draft as one `pagePatched` after it.
  - **Checks as the person.** A patch is checked by the store writer's dry run under the person's actor: the catalog, captions, and a Form only with `forms:write`, now signed into the join (`SignedActor.formsWrite`, `LiveJoin.formsWrite`). A refusal answers `rejected` with the store's code (`missing_scope`, `catalog_unsupported`, …). Patches are limited per connection (one token per op), refused under someone else's exclusive claim, logged as `page_patch` ops and audited per op with `channel: "studio"`.
  - **Batches.** A resent `batchId` gets the answer it got (at most 256 remembered per room): nothing while the first is not durable, then its `pagePatched`, or the same refusal. It is never applied twice.
  - **REST and Build chat.** A person's `PUT /api/sites/:siteId/pages/:pageId` while the page's room is live becomes their patch: the difference by id from the stored version they read, sequenced, and answered once a checkpoint stored it, with the page and its new `rev` as before. Old clients get no 409 just because others edited. A part a structural change took answers the usual 409 `conflict`, with `details.issues` holding the pointers. A room with nobody in it and nothing waiting, a save that changes more than the title, sections or SEO, and a `rev` newer than the room's still go to the store. Build chat's page writes take the same path (`LiveRooms.savePage`; `POST /save` on the Durable Object).
  - **Build view.** A server with a Build view now sends agents' writes to the room too. The view is told what the room applied (`pageChanged`) or refused (`patchRejected`), so it stays the stream of the same page room and its frames don't change.
  - `pageDiff` (`@cloudhal/core-ts/live`) is a page change as JSON Patch by id. `PageSequencer` gains `plan`/`commit`/`rebase`/`record`/`stored` and room versions (`PagePatchInput.version`). `PresenceRoom.receive` hands a `patch` to the runtime (`patch`). The op log's tool may be `page_patch` (`PAGE_PATCH_OP`). `ToolContext.pagePatcher` lets a room supply `patch_draft`'s `patchPage`.
- c8a462c: RFC-0058 phase C3: page proposals. A live room no longer refuses an agent's `patch_draft` because a person is in the way: it files the write as a page proposal (or the run's branch on the page) for a person to accept per component.
  
  - `@cloudhal/storage`: migration `0040_page_proposals` (the writes, each with the `rev` and shape of the draft it was planned against; actor, run, landing `proposal`/`run_branch`, status `open`/`accepted`/`partial`/`rejected`, the decision; an index on a run's open branch on a page). Deleting a site deletes its rows.
  - `@cloudhal/core-ts`: `SiteGraphStore.pageProposals` (`PageProposals`: `land`, `get`, `list`, `preview`, `accept`, `reject`). A run's writes on a page gather into one branch (appended by CAS, up to 2,000 operations), each write filed once by its id. A component is one surface component (`c:<sectionId>/<componentId>`), a section as a whole (`s:<sectionId>`, and everything inside a section the proposal adds) or the page's `p:title`/`p:seo`/`p:sections` (`componentsOf`). Accepting rebases the chosen components' ops by id onto the page as it is now (C2's `rebaseOps`, which gains `skip` and reports the `failed` ops), runs `patchPage` and the page writer's checks, CAS on `rev`, writes the decision in the same batch anchored on the page's new hash, and snapshots; components that no longer apply are reported as `stale` (`partial`), and only when none applies is the accept refused. `routeOf` holds back field writes only. `namesIn` moved here from the MCP server (`@cloudhal/core-ts/surfaces`). Conformance suite on sqlite, D1 and Durable Object SQLite.
  - `@cloudhal/mcp-server`: in a live room, a `patch_draft` a person is in the way of answers `{proposal: {id, status}}` with the `downgraded_to_proposal` notice (its output schema gains `proposal`; `page`, `snapshot` and `repairs` are no longer required); a field write is still refused, now saying only fields take no proposals.
  - `@cloudhal/api`: `/api/sites/:siteId/page-proposals` (list, get, preview and accept with optional component ids, reject; deciding needs `content:write`, a Form change `forms:write`), in `ROUTE_SCOPES` and the playground. RFC-0058 §6's publish rule (`own_run`) also counts a run's accepted or partly accepted page proposals.
- 20e5bc3: RFC-0058 phase B3: rooms hold claims and planned work.
  
  - `@cloudhal/core-ts`: the site `live` level gains `coordination` (after `presence`). `Coordination` joins a room's `ClaimBook` and `WorkPlan` with Stop, Take over and where notices go (people's sockets, or agents' mailboxes returned with their next call), and saves and restores them; `parseCoordRequest` checks the room API's requests; `applyInRoom`, `receiveInRoom` and `stopInRoom` join it to a `PresenceRoom` (which gains `actorOf`). A signed actor may carry a person's `role` (never an agent's: `roleOfActor`; agents' rights come from their mode) and whether the site is at `coordination`.
  - `@cloudhal/schedules`: `SqlSessionRuns.tree` (a run and its descendants, ≤ 500) and `stop` (marks session runs `killed` with `run_stopped`).
  - `@cloudhal/mcp-server`: new tools `claim_work`, `renew_claim`, `release_claim`, `takeover_claim`, `plan_work`, `update_work` and `stop_run`; node tools take an optional `claimId`; `get_activity` at `coordination` lists claims (intents, queue lengths) in `free.claimed`, the work board and the caller's notices. A call of a stopped session run answers `run_stopped`; below `coordination` the new tools answer `coordination_off`. `LiveRooms` gains optional `coord` and `stop`; `stopRun` and `callerRole` are exported for REST.
  - `@cloudhal/api`: `POST /api/sites/:siteId/live/runs/:runId/stop` and `POST /api/sites/:siteId/live/:kind/:nodeId/claims/:claimId/takeover` for people; Node's in-process rooms keep claims and work items in memory (a restart forgets them) and answer people's claim frames.
  - `@cloudhal/cloudflare`: `WorkspaceRoom` keeps its coordination in its storage (restored after eviction), answers `POST /coord` and people's claim frames, sends claim and work deltas and notices, and expires claims on the alarm; `durableLiveRooms` implements `coord` and `stop` (through the lobby).
- f0ed39a: RFC-0058 phase B4a: at `coordination`, live rooms sequence agents' node writes and commit them together.
  
  - `@cloudhal/core-contracts`: the live-frame module now declares `LiveNotice`, its seven variants and `LiveNotices` (gen-ts emits listed `$defs` nothing in the root references, `EMIT_DEFS`).
  - `@cloudhal/core-ts`: `OpLog` (a room's ordered log: flushed, checkpointed, duplicates by actor and digest), the checkpoint clock (`checkpointDue`/`checkpointWake`: 2 s quiet, 50 ops, 30 s), `seededIds`, `RoomWriteRequest`/`RoomWriteAnswer`/`LoggedOp` and `parseRoomWrite`, `Coordination.noticesFor`. Store writes take `keepIndex` (keep the block index a room sent when it fits the body) and `anchored` (statements in the write's batch, anchored on the new hash); a page write's `dryRun` returns the planned page. `LiveNotice` types come from the contract. `openLocalStore` returns its store `options`.
  - `@cloudhal/mcp-server`: `edit_body` (apply), `patch_draft` and `update_entry` (field changes) go through the node's room when the site is at `coordination` and the runtime's rooms take writes (`LiveRooms.write`); the room runs the tool itself on its copy of the node, so the checks and refusals are the tool's. Their replies gain optional `seq`, `pending` and `notices` (`LiveNotices`); a room that does not answer fails the call with the retryable `room_unavailable`. New subpath `@cloudhal/mcp-server/live-room`: `RoomWrites` (op log, durability, checkpoints with one audit row per op in the same batch, replay after a restart or an outside write, session-segment snapshots) and `writeInRoom` (the order of a write's checks, with `landingOf` as phase B4b's seam).
  - `@cloudhal/api`: `MemoryLiveRooms` takes the store's options and then sequences writes on Node, committing every 250 ms batch (answers carry `pending: false`).
  - `@cloudhal/cloudflare`: `WorkspaceRoom` answers `POST /write`: the op log in its storage every 250 ms, answers once the batch is durable, checkpoints to D1 with the store the admin Worker registers (`setRoomStore`), and applies its log again after an eviction. `durableLiveRooms.write` sends one request per write, retried once with the same `requestId`.
  - `@cloudhal/cli`: `cloudhal studio`'s rooms sequence agents' writes on the project's store.
- f8c91ab: Live rooms are reachable from Studio (RFC-0058 phase A5, #571).
  - `/api/sites/:siteId/live` routes, open to signed-in people with `content:read` on the site's own nodes (entry, page, menu, term, site):
    - `POST …/live/:kind/:nodeId/join` and `POST …/live/join` (lobby) return a join token. It is single use, lasts 60 s, and is bound to the person, their access (edit or view) and the editor schema fingerprint.
    - `GET …/live/:kind/:nodeId?token=` opens the room as a WebSocket, or as server-sent events when the client asks for `text/event-stream`. With server-sent events, frames go up through `POST …/frames?conn=`.
    - `GET …/live` opens the lobby socket, or returns the JSON roll-up for lists that poll every 15 s.
    - When live is off on the site, the join routes answer `live_off` and sockets get a `live_off` notice.
  - Every connection rejoins every 15 minutes (`notice rejoin`, then close 1012).
  - More than 30 frames a second gets `notice slow_down` with `retryAfterMs`, then close 1008 if it continues. Rooms hold at most 100 people and the lobby 500.
  - `@cloudhal/core-ts/live` adds join tokens and signed actor headers (HMAC-SHA-256 under an HKDF key derived from the session secret, WebCrypto only), a replay cache, the frame rate and the rejoin clock.
  - The `WorkspaceRoom` and `SiteLobby` Durable Objects now require the signed actor header (401 `actor_unsigned`), take each token once and accept `POST /frames`. `durableLiveHub` wires them to the API on the admin Worker.
  - `@cloudhal/api/node` adds `nodeLive()`, in-process rooms over `ws`. `serveNode({ live })` handles upgrades.
  - `cloudhal studio` runs these rooms, and its MCP server's touches and `get_activity` read the same rooms.
- 0c4b346: RFC-0058 phase B6: Studio steers claims, runs and the work board.
  
  - `POST /api/sites/:siteId/live/:kind/:nodeId/work/:workItemId` (`{state?, order?}`: reorder or cancel a work item, as `update_work`) and `…/work/:workItemId/take` (take a planned item as the person's own soft claim, as `claim_work {workItemId}`), for signed-in people at `coordination`, `content:write`. The controls' shared checks move to `live/control.ts`.
  - A room or lobby join answers the site's level as `live`, so Studio shows phase B's controls only at `coordination`.
  - The approvals list carries `cannotDecide` (the 403 `cannot_decide` code, e.g. `own_run`) on pending requests the caller may not approve.
- 48b8f9a: The catalog prompt comes in tiers (RFC-0054 P4b).
  - `catalogPromptFor(catalog, { detail, components, topics })` returns an index (one line per component: what it is for), a core (the index, the rules and the everyday components) or the full text, with on-demand component chunks and topics and an `estimateTokens` size.
  - `catalogPrompt` still returns the full text, which now starts with the index, carries each component's "not for" line and ends with the topics.
  - MCP `get_catalog` takes `detail` (default `full`), `components` and `topics`, and reports what it included, the names it did not know and the size.
  - The Build eval records model calls, input tokens per turn and the system prompt's estimated size, runs `@cf/zai-org/glm-4.7-flash`, and names the four gate models (`BUILD_EVAL_GATE_MODELS`).
- b80afd2: WebVTT caption files are accepted uploads (RFC-0055 P5f, the intake ahead of the Video primitive).
  - `text/vtt`: kind `document`, `.vtt`, at most 1 MB, served inline as UTF-8. Sniffed from the `WEBVTT` signature after an optional BOM.
  - The whole file is checked in both upload paths, including the streamed `PUT`, where a refused file's stored object is deleted. It must be UTF-8 without NUL, have a signature line, and contain at least one well-formed cue timing. Cue text may only use WebVTT's cue tags (`c`, `i`, `b`, `u`, `ruby`, `rt`, `v`, `lang`, timestamps). No `STYLE` block is allowed, because its CSS could fetch from elsewhere.
  - Anything else is refused with the new `caption_invalid` code (422), naming at most five lines to fix. Every scan is linear (hard rule 13; 100k-character adversarial tests).
  - Caption files follow RFC-0004's rule for documents: a person approves them before they are published.
  - Site previews keep the preview token on `track[src]`, as they do for `video[src]` and `video[poster]`.
  - Studio accepts `.vtt` in the media library and explains `caption_invalid` in 20 languages; the 19 non-English drafts await review.

### Patch Changes

- 8394dee: Every field takes the props reader forms need (RFC-0053 P6c, stage A; catalog 1.2).
  - **`name`, `required`, `autocomplete`.** TextField, TextArea, NumberField, DateField, Select, RadioGroup, Checkbox, CheckboxGroup and Switch all take:
    - `name`: lowercase letters, digits and `_`, at most 32 characters. `website` is reserved. It is not drawn until stage B's Form.
    - `required`: the native attribute. The browser marks an empty field once the reader has been in it (`:user-invalid`), and screen readers say "required". A CheckboxGroup's `required` draws nothing yet.
    - `autocomplete`: on the fields whose control takes the attribute (TextField, TextArea, NumberField, DateField, Select), from a closed list of 18 tokens with no password, card, one-time-code or username token.
  
    All nine fields are now `FORM_CONTROLS`.
  - **TextField** `kind` adds `tel` and `url`. TextField and TextArea take `minLength`.
  - **Closed by tests.** A test lists the input types each renderer can emit; none can be password, file or hidden. The compat gate fails if the catalog or the golden file grows a regex, validator, action, endpoint or URL prop, or a `format: "regex"`.
  - **Build eval.** A new `age` brief, and the design pass fills an empty DateField with a sample day.
- f3e3507: RFC-0053 §6 (P7f-3): `GET /api/sites/:siteId/pending/forms[?snapshotId=]` lists the reader Forms a publish would add or change and what each collects; a pending `publish` approval carries the same list as `forms`.
- 03ddc56: RFC-0053 §7 (P8a): a Form that asks for personal data goes live only with the site's notice for its purpose (`forms_notice_missing`); the notice is drawn above the send button, its version is raised by the store when its text changes, and the delivered document names it in `consent.version`.
- 8064dbc: Form settings answer the local operator on a server without accounts (`cloudhal studio --no-auth`, loopback only), as the other settings routes do; servers with accounts still need a signed-in person, and agents never reach them. Studio's new **Site settings › Forms** section (RFC-0057 §7) uses these routes.
- 2077754: RFC-0058 phase D1: the contracts live bodies travel in. Nothing acts on them yet.
  - **Shared definitions.** `BodyBlock.via` gains `live` (a live room's checkpoint). `LiveBodyVersion` is a body's step version, prosemirror-collab's: dense, unlike a room's `LiveVersion`, so clients count from it. `LiveNotice` gains `recovery_saved {rev, version}` (the store refused a body's checkpoints for an hour, so the room wrote a recovery revision without validation). `LiveWriteVia` stays without `live`: it names writes outside the room.
  - **Client frames.** `steps {version, steps, clientId, batchId}` with 1–1,000 `LiveBodyStep`s, one variant per ProseMirror `stepType` (`replace`, `replaceAround`, `addMark`, `removeMark`, `addNodeMark`, `removeNodeMark`, `attr`, `docAttr`) over closed node, mark and slice shapes. `presence` gains `viewport {from, to}`: the visible top-level blocks, by block id. `hello` gains `bodyVersion`.
  - **Room frames.** `accepted {seq, version, clientId, batchId, steps, refused?, code?}` (the batch as committed, to its sender; `refused` is the refused suffix's length) and `bodySteps {seq, version, steps, actor, clientId?, batchId?}` (steps others committed). `welcome` gains `body {version, doc?}` (`LiveBodyDoc`, at most 5,000 top-level blocks). `rejected` gains `batchId`; `code: "resync"` with an issue `ahead`, `too_old` or `invalid` is a body's resync. The `notice` frame gains `version` and `rev`, for a body room's `saved`, `save_refused` and `recovery_saved`.
  - **`@cloudhal/core-ts`.** `LIVE_LEVELS` gains `bodies` at the end, so a site a later release put there reads as `bodies` (which includes `coordination`). `LIVE_SELECTABLE` and `isSelectableLevel` say which levels a save may ask for; `bodies` is not among them until phase D7, and `LiveSettingsStore.update` refuses it with `unavailable` (a site already at it may keep it). `parseClientFrame` reads `steps`, and `PresenceRoom.receive` answers it `not_yet`.
  - **`@cloudhal/api`.** `PUT /api/sites/:siteId/live/settings` answers 409 `level_unavailable` for `bodies`; `GET` lists the selectable levels.
- Updated dependencies [18de2cc]
- Updated dependencies [e91447a]
- Updated dependencies [c24b227]
- Updated dependencies [938f4ea]
- Updated dependencies [42d536f]
- Updated dependencies [bfbb0e9]
- Updated dependencies [e868322]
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
- Updated dependencies [c7676c3]
- Updated dependencies [d53298d]
- Updated dependencies [08be825]
- Updated dependencies [7755c12]
- Updated dependencies [5223f99]
- Updated dependencies [f80e377]
- Updated dependencies [649d8e1]
- Updated dependencies [3fe3705]
- Updated dependencies [8e5d5b1]
- Updated dependencies [aebdcc3]
- Updated dependencies [ccd6025]
- Updated dependencies [2077754]
- Updated dependencies [ed91a41]
- Updated dependencies [4954f1e]
- Updated dependencies [343aea5]
- Updated dependencies [b27f64e]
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
- Updated dependencies [c86686e]
- Updated dependencies [ab981e3]
- Updated dependencies [88fae6c]
- Updated dependencies [d4f5b67]
- Updated dependencies [68a935f]
- Updated dependencies [68a935f]
- Updated dependencies [68a935f]
- Updated dependencies [8797e8d]
- Updated dependencies [14f6ddc]
- Updated dependencies [48b8f9a]
- Updated dependencies [4662269]
- Updated dependencies [dcaf4d7]
- Updated dependencies [2618346]
- Updated dependencies [2f01865]
- Updated dependencies [8b1d29a]
- Updated dependencies [24f1a0c]
- Updated dependencies [69d9741]
- Updated dependencies [afe7c8f]
- Updated dependencies [67428d0]
- Updated dependencies [68098bd]
- Updated dependencies [0b13769]
- Updated dependencies [6722127]
- Updated dependencies [58b2318]
- Updated dependencies [b80afd2]
  - @cloudhal/core-ts@0.14.0
  - @cloudhal/astro-renderer@0.14.0
  - @cloudhal/core-contracts@0.14.0
  - @cloudhal/forms@0.14.0
  - @cloudhal/comments@0.14.0
  - @cloudhal/mcp-server@0.14.0
  - @cloudhal/analytics@0.14.0
  - @cloudhal/storage@0.14.0
  - @cloudhal/agent-runtime@0.14.0
  - @cloudhal/schedules@0.14.0

## 0.13.0

### Minor Changes

- 1cf292b: `POST /api/admin/sites/:siteId/blocks/rename` ← `{ from, to, dryRun?, continued? }` (deployment token, as the operator) runs `renameBlockType` for `cloudhal blocks rename --remote` (RFC-0051 §2). A refused rename answers 422 `block_rename_refused`. The playground denies it with the rest of `/api/admin/*`.
- c639669: RFC-0051 §4: `GET /api/sites/:siteId/broken-blocks` (`content:read`) and `POST /api/sites/:siteId/broken-blocks/repair` (`content:write`; drafts only, one snapshot, audited as `repair_blocks`), and the deploy audit `POST /api/admin/sites/:siteId/catalog/check` (deploy token, as the operator): it waits briefly for the site Worker to report the deployed catalog hash, then counts the published drops into an audit row `catalog.check`; 409 `catalog_pending` when the hash does not match in time, `catalog_unavailable` when the deployment asks no site Worker.
- 16505fa: `unknown_component` answers 422 and `catalog_unsupported` 409 (RFC-0051 §3). Build chat builds against the site's own catalog and passes the store's catalog refusals to the model as lines naming what fits, without reading the page again. Push (`PUT /api/admin/sites/:siteId/bundle`) checks the bundle against the site Worker's catalog: 409 `catalog_unsupported` for a built-in it cannot draw, other names kept and reported as `unknownBlocks`.

### Patch Changes

- 298a75c: RFC-0051 §3: `get_catalog`, `list_block_types` and `GET /api/sites/:siteId/block-types` read the registry of the renderer serving the site (`siteCatalogOf`): on an admin Worker an attached site's own theme blocks, without the installation's; `get_catalog`'s `catalogVersion` is the site's. `patch_draft`, `import_surface` and the `unknownBlocks` reports still use the installation's bundle, as the store's validation does, until phase D2.
- Updated dependencies [ea0f13d]
- Updated dependencies [8987113]
- Updated dependencies [f50db86]
- Updated dependencies [c639669]
- Updated dependencies [c639669]
- Updated dependencies [c639669]
- Updated dependencies [16505fa]
- Updated dependencies [16505fa]
- Updated dependencies [9220769]
- Updated dependencies [298a75c]
- Updated dependencies [8224972]
- Updated dependencies [c2ee0b1]
- Updated dependencies [ff334fc]
- Updated dependencies [89d9c2b]
- Updated dependencies [2ba1204]
- Updated dependencies [62211e1]
- Updated dependencies [a429cc5]
- Updated dependencies [b0a0e9f]
- Updated dependencies [82a8f99]
- Updated dependencies [c9b03e4]
- Updated dependencies [3b7502d]
- Updated dependencies [7d1188f]
- Updated dependencies [00fccd0]
- Updated dependencies [a788644]
- Updated dependencies [4759626]
- Updated dependencies [fdbbadf]
- Updated dependencies [a4d8e42]
- Updated dependencies [15ac095]
- Updated dependencies [9592a16]
- Updated dependencies [941787e]
- Updated dependencies [19d3756]
  - @cloudhal/core-ts@0.13.0
  - @cloudhal/mcp-server@0.13.0
  - @cloudhal/astro-renderer@0.13.0
  - @cloudhal/agent-runtime@0.13.0
  - @cloudhal/core-contracts@0.13.0
  - @cloudhal/comments@0.13.0
  - @cloudhal/analytics@0.13.0
  - @cloudhal/schedules@0.13.0
  - @cloudhal/storage@0.13.0

## 0.12.0

### Minor Changes

- f215f7d: RFC-0045 rollout step 8.0: hardening and the capability for listings and structured data by reference (see the RFC's "Amended in 8").
  
  - **`list_field_type` (422).** A field whose type takes no operator can no longer be newly listed in `listFields`. That is a repeater, always, and a reference until listings by reference arrive (8a). Before, any field was accepted and got rows that no query could read. A type change of a listed field into one of these types is refused the same way.
  - **Existing listings are kept.** A collection that already lists a repeater or a reference keeps it through unrelated writes, and bundles that hold one import as they are. `cloudhal import --dry-run` and Studio's "Listing fields" now name such fields, and Studio's picker no longer offers them.
  - **`fields: 3`, defined but not reported yet.** `FieldTypeSupport.supported(siteId, version)` takes a version: `REFERENCE_TYPES_VERSION` (2, the default) for the two types, `REFERENCE_LISTINGS_VERSION` (3) for step 8. The admin Worker keeps the highest version per site Worker (`SiteConfirmations.fields` now holds numbers). The site Worker still reports `fields: 2`; the last step-8 PR raises it.
  - **`reference_listings_unsupported` (409).** One gate (`references/listing-gate.ts`) refuses a reference list field, and a `contentList` condition or order on a reference field, unless the site's renderer reports 3. It runs on site writes, page writes, field operations and bundles (import, push, pull, restore). Interactive writes refuse only what they add; bundles count every use. Node and the playground (`FIELDS_SUPPORTED`) accept every version.
  - **Nothing changes on Cloudflare yet.** A site Worker at 2 keeps taking reference and repeater fields; step 8's listings stay refused there until the release that enables them.
- e8a2146: RFC-0048 rollout step 3 adds the API side of agents' signed upload links. Links are not minted over MCP yet; `create_upload` and `complete_upload` come in step 4.
  
  - **The PUT route.** `PUT /api/sites/:siteId/assets/agent-uploads/:uploadId?sig=…` is the only route with the new `upload-link` requirement (RFC-0005 I15 as amended). The route guard reads no session for it, and `test/route-scopes.test.ts` pins it to that one route. The handler:
    1. checks the signature against the row;
    2. refuses a credential that belongs to another agent (`not_your_upload`) and ignores cookies;
    3. checks the headers before reading any byte: `Content-Encoding`, `Content-Type`, the exact `Content-Length`, and the type's cap;
    4. lets the store claim the row and stage the bytes.
  
    It answers §5.2's codes. Accepted PUTs are audited as `asset.upload-received`, without the link. Other methods answer 405 with `Allow: PUT`, and reveal nothing.
  - **Signing.** Agent links are signed with a key derived under `cloudhal agent upload v1` (`signAgentUpload`, `verifyAgentUpload`, `agentUploadPath`). Studio's tickets keep `cloudhal upload ticket v1`, so neither kind of link verifies on the other's route.
  - **`uploadSecret` (`CLOUDHAL_UPLOAD_SECRET` on the admin Worker, at least 32 characters).** It signs both kinds of upload link, ahead of the preview secret and the MCP state key, so it can rotate on its own. Requests can read whether the secret is configured or per process (`uploadSecretShared`), for step 4's capability flag.
  - **The playground** refuses the new route (`uploads`).

### Patch Changes

- ae08828: Dependency updates: hono 4.13.23 (`@cloudhal/api`), temporal-polyfill 1.0.8 (`@cloudhal/core-ts`, `@cloudhal/schedules`), and in the starter that `cloudhal init` copies, Astro ^7.4.13 and Tailwind CSS ^4.3.5 (`tailwindcss` with `@tailwindcss/vite`). The Astro peer range of `@cloudhal/astro-renderer` and `@cloudhal/cli` stays `^7.4.0`.
- 3bde876: Studio previews show their images again when Studio and the site are on different hosts (#383). Preview HTML pointed blob images at the site's `/media/…` path, which only the site's host serves; Studio answered it with its own HTML. Previews now name a short-lived signed URL that Studio serves itself, `GET /api/sites/:siteId/preview-media/:assetId/<slug>.<ext>?v=…&exp=…&sig=…`: HMAC-SHA256 over the site, asset, SHA-256 prefix and expiry, with a key derived (HKDF) from `CLOUDHAL_PREVIEW_SECRET` or else `BETTER_AUTH_SECRET`. The signature is the credential, because the sandboxed preview sends no session cookie and has an opaque origin (the route answers `Cross-Origin-Resource-Policy: cross-origin`). Expiries are bucketed to 6 hours, so re-renders keep the same URL and the browser cache hits. Covers, section images, `asset:` references, Markdown `/media/…` images and drafts' never-published uploads are all rewritten; external images keep their URL. A taken-down file answers 410. The playground routes these URLs to their session without the cookie.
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
- c0e8651: RFC-0048 rollout step 2 adds the store side of agents' signed upload links. There are no agent tools or REST route yet; those come in steps 3 and 4.
  
  - **Migration `0035_agent_uploads`.** This additive migration adds `purpose`, `attempts`, `complete_by`, `received` and `asset_id` to `media_uploads`, plus an index on `(site_id, state)`. Studio's tickets become `purpose = 'studio'` rows and behave as before. Studio's ticket queries now read only those rows.
  - **`store.uploads` (`AgentUploads`).**
    - `open` creates a row bound to one file: size, type and a required SHA-256. It is created only while the key (10) and the site (50) are under their open limits and the site quota can hold the declared bytes beside the uploads in progress.
    - `receive` is the link's PUT. It claims the row with a CAS before reading any byte and stages exactly the declared bytes. Images are buffered and stripped; other files are streamed. A refused PUT reopens the row, up to three attempts.
    - `complete` inserts the asset node in one guarded `batch()`. The batch requires the row to be `received` before `completeBy` and the blob to be stored, and anchors the row's `completed` state and the lease release on the new node's hash. Repeating the call returns the same asset.
    - `stats` returns the pending uploads, for the daily limit.
  - **Staging is split out.** `ingestAsset` and `ingestAssetStream` now run staging (`media/stage.ts`: lease, put, verify, `stored`) and then completion (node and lease release). The agent link runs the two steps separately and holds the lease until `completeBy`. Unfinished uploads are then collected by the existing media garbage collection.
  - **Blob leases are never shortened.** `leaseBlob` keeps the longer of the old and new lease.
  - **New invariant codes**, with their HTTP statuses: `checksum_mismatch` and `size_mismatch` (400); `upload_used`, `upload_expired` and `too_many_attempts` (410); `too_many_uploads` and `upload_pending` (409).
- 311da20: RFC-0048 rollout step 4: agents can now upload large files from disk without base64.
  
  - **`create_upload`** (scope `asset:upload`, gated like `upload_asset`) takes a file's exact size, type and SHA-256 and returns a 10-minute PUT link with a ready `curl` line. When the library already holds those bytes, it answers `status: "existing"` with the asset instead.
  - **`complete_upload`** turns the received bytes into the asset and answers as `upload_asset` does. It asks for no second approval: it is refused in `plan` and free in `manual`. Calling it again returns the same asset.
  - **Schemas.** Optional inputs accept `null`. The output follows the strict profile: every key is always present, `null` where it does not apply.
  - **`get_mode.uploads`** reports `{signedUrl, maxBytes, linkSeconds}`. Links are off on stdio `cloudhal mcp`, without a shared signing secret, or with `media.agentUploads: false`. The per-file cap is `media.agentUploadBytes`: 25 MB by default, at most 100 MB. The server instructions mention `create_upload` only where links are on.
  - **Refusals** (`upload-hints.ts`) use existing tool codes with a `details.reason`: `upload_cap`, `unsupported_type`, `checksum_required`, `too_many_uploads` (10 open per key, 50 per site), `quota_exceeded`, `signed_upload_unsupported`, `upload_pending`, `upload_failed`, `too_many_attempts`, `upload_not_found` and `upload_expired`. Each comes with the agent's next step.
  - **The daily limit** (100 files, 500 MB) now counts open uploads with their declared bytes.
  - **Audit rows** name the upload and never hold the link.
  - **The README tool table** is regenerated.
  - **The API** passes `/mcp` the link signer, whether the secret is shared, and the configured origin. Links point at the configured origin, else at the `/mcp` request's.
- 88ebb41: `GET /api/sites/:id/site-build` reads the rebuild queue's state before the last `site.build` row (#338). Read after, a build that ended during the request answered `idle` beside the previous build's row, so Studio could show the earlier build as the latest. `cloudhal studio`'s handle has `siteBuild.idle()` when `CLOUDHAL_SITE_BUILD` is on: it resolves once nothing is queued or running, with every finished build recorded.
- b16a16e: `cloudhal studio` on Node no longer fails a sign-up (422 "Failed to create user: database is locked") when the store writes during it (#342). Better Auth and the store hold two connections to the project's `data.db`. A Better Auth transaction spans awaits (a sign-up reads, hashes the password, then writes), and a store write in between made its snapshot stale, or, once it had written, had to wait for SQLite's lock with the event loop blocked. Each SQLite file now has one in-process lock (`sqliteFileLock`, `@cloudhal/storage/sqlite`): Better Auth's transactions hold it from `BEGIN IMMEDIATE` to `COMMIT`, the store's driver takes it for each statement, and it is re-entrant inside a transaction. Both connections set a 5 s busy timeout for writers in other processes. Cloudflare and the workerd self-host image (D1) are not affected.
- Updated dependencies [71e377e]
- Updated dependencies [4360189]
- Updated dependencies [ae08828]
- Updated dependencies [1cde17d]
- Updated dependencies [ec7ea96]
- Updated dependencies [40f7494]
- Updated dependencies [3bde876]
- Updated dependencies [f215f7d]
- Updated dependencies [1f2efea]
- Updated dependencies [0fb2f95]
- Updated dependencies [e8eabce]
- Updated dependencies [c0e8651]
- Updated dependencies [311da20]
- Updated dependencies [fd496b4]
- Updated dependencies [0842229]
- Updated dependencies [4e175b1]
- Updated dependencies [42ee52a]
- Updated dependencies [b16a16e]
  - @cloudhal/core-ts@0.12.0
  - @cloudhal/storage@0.12.0
  - @cloudhal/schedules@0.12.0
  - @cloudhal/astro-renderer@0.12.0
  - @cloudhal/mcp-server@0.12.0
  - @cloudhal/core-contracts@0.12.0
  - @cloudhal/comments@0.12.0
  - @cloudhal/agent-runtime@0.12.0
  - @cloudhal/analytics@0.12.0

## 0.11.0

### Minor Changes

- 0c9ceb9: Self-host v2 (RFC-0047). The Docker image now runs the release bundle's own site and admin Workers on a pinned workerd: D1 is workerd's built-in D1, R2 lives in an S3-compatible store (SeaweedFS in the compose file), and the Durable Objects and cron are workerd's. Every installation is a workerd cluster, so a publish is live on the next request with no build, and several instances with the same settings serve one installation.
  
  - New `cloudhal selfhost fetch|check|config|secrets|start`. These commands are the image's entrypoint, its workerd config generator and its bundle verifier.
  - `POST /api/admin/sites` accepts an optional `id` from the deploy-token holder. A taken id answers 409. The self-host entrypoint uses it to create the site whose id it wrote into the config.
  - The Node image is replaced, along with its `site-build`, its static site and `CLOUDHAL_SITE_BUILD`. The new image refuses a volume of the Node image and names the way out: `cloudhal export` with the old image, then `cloudhal import` into the new one.

### Patch Changes

- 1693507: Better Auth 1.7.18 → 1.7.27 across the family (`better-auth`, `@better-auth/core`, `api-key`, `oauth-provider`, `mcp`, `cimd`), with `better-call` 1.4.6 and `jose` 6.2.17, the versions better-auth 1.7.27 resolves. The unused `@better-auth/kysely-adapter` catalog entry is gone: better-auth depends on its own exact version.
- 28b1d82: Better Auth 1.7.27 → 1.7.28 across the family (better-call 1.4.6, `@better-auth/utils` 0.5.1 and jose 6.2.18 unchanged), and `@modelcontextprotocol/server` 2.3.1 → 2.4.0.
- ae480b8: jose 6.2.17 → 6.2.18, the version better-auth now resolves, so the tree keeps one jose. Dependabot's `better-auth` group now includes jose, so the two move together.
- Updated dependencies [f4eee27]
- Updated dependencies [28b1d82]
- Updated dependencies [74ba722]
- Updated dependencies [5f4ce1b]
- Updated dependencies [7b70d96]
- Updated dependencies [107365c]
- Updated dependencies [e4485d0]
  - @cloudhal/astro-renderer@0.11.0
  - @cloudhal/mcp-server@0.11.0
  - @cloudhal/core-ts@0.11.0
  - @cloudhal/storage@0.11.0
  - @cloudhal/comments@0.11.0
  - @cloudhal/agent-runtime@0.11.0
  - @cloudhal/analytics@0.11.0
  - @cloudhal/schedules@0.11.0
  - @cloudhal/core-contracts@0.11.0

## 0.10.1

### Patch Changes

- @cloudhal/agent-runtime@0.10.1
  - @cloudhal/analytics@0.10.1
  - @cloudhal/astro-renderer@0.10.1
  - @cloudhal/comments@0.10.1
  - @cloudhal/core-contracts@0.10.1
  - @cloudhal/core-ts@0.10.1
  - @cloudhal/mcp-server@0.10.1
  - @cloudhal/schedules@0.10.1
  - @cloudhal/storage@0.10.1

## 0.10.0

### Patch Changes

- 74d7098: RFC-0045 rollout step 7b: **reference and repeater fields are now enabled.** Sites can define `reference` fields (entries of one to five collections of the same site, one or several, with optional conditions) and `repeater` fields (ordered lists of items with up to ten flat sub-fields) wherever the renderer serving them reads the two types. See [docs/guides/fields.md](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/guides/fields.md).
  
  - **Where.** On Cloudflare, once the site Worker serving the site answers `GET /__cloudhal/features` with `fields: 2` (0.9.0 and later): the admin Worker asks the Worker each site is routed to (`SITE`, or an attached `SITE_n`), as it asks for time gates, and remembers a yes for that Worker only. Time gates are now confirmed per site Worker too, so a site on an older attached Worker no longer inherits the installation Worker's answer. Deploy the site Worker first; until it reports `fields: 2`, the types stay refused with `fields_unsupported` on every path. On Node (`cloudhal dev`, `studio`, self-host, Docker) and in the playground, always, since the renderer runs in the same process (`openLocalStore` passes `FIELDS_SUPPORTED`).
  - **Every write path follows the capability:** Studio, MCP, the API, field operations and their dry runs, and every bundle: `cloudhal push` (the admin route passes the store's capability), `pull`, `cloudhal import` (dry runs included), `--replace` and `--revert`. A bundle that defines either type is still refused whole where the capability does not hold, and a site's new snapshot cannot point at another site's held site body to bring the types in.
  - **MCP and Studio.** `update_collection` and `change_field_type` list both types, and `/api/instance` answers `features.referenceFields: true`, on servers that have the capability. The store still decides per site.
  - **A one-time `entry_refs` check per site** (`rebuildEntryRefs`, new core-ts export): the admin Worker's new `refs.rebuild` system job (every five minutes, offset from `lists.backfill`, until every site is done; then two reads a run), and `openLocalStore` at start-up. Rows are written per entry, anchored on the hash each entry was read with, so a concurrent edit keeps its own rows; each chunk is anchored on the site node's hash, so no statement grows with the site's settings; it leaves a site alone while a text ↔ reference type change runs there; progress is in the new `entry_refs_state` table (storage migration `0034_entry_refs_state`), so a run stopped anywhere resumes. It is a safety net and should find nothing to change.
- Updated dependencies [4cb3ac6]
- Updated dependencies [f41802b]
- Updated dependencies [61825b8]
- Updated dependencies [74d7098]
  - @cloudhal/astro-renderer@0.10.0
  - @cloudhal/core-contracts@0.10.0
  - @cloudhal/core-ts@0.10.0
  - @cloudhal/storage@0.10.0
  - @cloudhal/mcp-server@0.10.0
  - @cloudhal/agent-runtime@0.10.0
  - @cloudhal/analytics@0.10.0
  - @cloudhal/comments@0.10.0
  - @cloudhal/schedules@0.10.0

## 0.9.0

### Patch Changes

- bb43a16: RFC-0045 rollout step 4: the four field operations work on reference and repeater fields. The types themselves stay refused on every production write path until step 7 (`fields_unsupported`, now from the dry run's check of the definitions the operation ends with); the shared suites enable them with `SiteGraphStoreOptions.fieldTypes`. Nothing changes for operations on the nine existing types.
  
  - **`sub`** on all four operations (`FieldOperation.sub`, `FieldMigration.sub`): with it, `rename_field`, `change_field_type` and `remove_field` rename, convert or remove one sub-field of a repeater in every item. An item left empty is dropped, and a list left empty is no value. `set_field_localized` refuses `sub` (sub-fields share their repeater's `localized`). Readers, writers and the rows read items through the marker; a top-level reader ignores a sub-field rename's `fromKey` (`renamedFrom`).
  - **New `change_field_type` inputs:** `collections`, `maxItems`, `subFields` and `itemLabel`, each refused where the target type does not take it. A reference changes to a reference only to switch `multiple`. A conversion that carries ids over may only widen the target collections. A repeater converts to text or to a reference only with exactly one matching sub-field.
  - **New conversion rows** (`fields/conversions-references.ts`): reference single ↔ multiple, text ↔ reference (through the prefetched `ConvertContext.entries` maps, never the entry's own group), multiline text → repeater, repeater → text, and multiple reference ↔ repeater. The maps are read once per operation pass, and by `EntryEngine.write` while such a conversion runs.
  - **Text ↔ reference values** are decided by one rule (`fields/text-reference.ts`), per value, from the `entry_refs` rows that phase C's pending check reads too: each operation pass loads the path's rows once, and a person's write reads its node's. A value with its row is kept; a legacy id-shaped text is written as a reference when its group is usable, else reported; a value that does not convert keeps its rows as they are. Readers use a display rule. Rebuilds (pull, push, import, restore) read a converting path through its earlier type. The renderer's conversion maps read archived entries too, so an archived target lends its title.
  - **Phase B's target guard** covers only the ids a rewrite newly names; ids a reshape or a rename carries over stay as stored, rows kept. **`set_field_localized`** updates the rows' `shared` in the batch of its site write (phase A, and the revert's).
  - **Revert** drops restored references whose group has no member left in the site, and reports them in `FieldRevertResult.dropped`.
  - **Values that stop converting while an operation runs** (a target archived or deleted, a second entry with the same title) are reported in `unconvertible` and keep the operation running. `continueFieldOperation` and `revertFieldOperation` take `onInvalid: "clear"` to drop them, as do the admin API's continue and revert routes (in the body) and `cloudhal fields continue|revert --clear`.
  - **Releases (#213):** when the read of the published site node fails, the run retries it once, then purges everything; it no longer falls back to the working site row.
  - **`multiple`** on a type change to a type that has none is ignored, as before.
  - **CLI:** `cloudhal fields retype` takes `--collections a,b`, `--max-items n` and `--sub-fields <file.json>`, and every action takes `--sub <sub-field>`. The admin API's operation route parses the same inputs. MCP's operation tools take them with rollout step 5.
- dda55ee: RFC-0045 rollout step 5: reference and repeater fields over MCP. The two types stay refused on every production write path until step 7 (`fields_unsupported`), and the field inputs do not list them there; a store with `SiteGraphStoreOptions.fieldTypes` gets tools that do. Nothing changes for the nine existing types, except as listed.
  
  - **`list_collections`** returns, beside `fieldsSchema`, its strict profile `fieldsSchemaStrict` (every key required, `null` for "leave as it is") and `strictCost` (`properties`, `depth`, `enumValues`, `unions`). Reference targets are named by their collections' labels.
  - **`create_entry` / `update_entry`** take `fieldsStrict`, for strict structured output, instead of `fields` (`invalid` when both are given): `null` or a missing key leaves a value as it is (on create, no value); `null` sub-values in repeater items are stripped, and items left empty are dropped and reported in `droppedItems`. `update_entry` also takes `clearFields` (set and clear of one key is `invalid`, an unknown key `unknown_field`); on create it is `invalid`. A given reference or repeater value replaces the whole value.
  - **Prechecks are the store's own write plan**, run as a dry run: the new `NodeWriteOptions.dryRun` on `createContentEntry`/`updateContentEntry`, and `deleteContentEntry(entry, { dryRun })`, throw the plan-time refusals (values, links, references, a release hold, gates, assets, terms) and write nothing. So `create_entry` and `update_entry` refuse reference targets (`unknown_entry`), repeater items and the references cap before anyone is asked, and `delete_entry` refuses `entry_referenced` with the published referrers. Behaviour change: those prechecks now also run the store's translation-link and canonical-id checks, which the handler ran anyway.
  - **Approval prompts** name targets readably, from the dry run's planned entry (canonical ids): `venue → "Main hall" (entry_…, Places)`, `speakers: 2 items → 3 items (added "Ada Lovelace", Speaker; changed item 1: person → "Grace Hopper" (entry_…, People))`, quoted and truncated.
  - **New read-only tool `list_references`** (`content:read`) with `direction: "to"` (referrers, published first, with the members that show them) or `"from"` (the groups an entry names, its original's inherited ones included). 110 → 111 tools. The API's `GET …/entries/:entryId/references` and the tool share core-ts's new `listReferrers` (and `listReferenceTargets`, `referenceCard`).
  - **`list_entries`** returns each entry's `groupId`, the value a reference stores.
  - **Translation tools**: `get_translation_source` lists a localized repeater's text and rich-text sub-values by item path (`speakers/0/talk`) with the source's `sourceRev`; `save_translation` takes them back with that `sourceRev` (`conflict` when the source changed) and folds them into a copy of the source's list, keeping each item's other sub-values (core-ts `translatedItemValues`). Once the translation holds its own list for that repeater, item paths are refused and the list is sent whole; a whole list given together with item paths must have the source's length (`translation_shape_mismatch`, new code, 409 in the API). A path naming no such value is refused. Keys whose first part is not a repeater (`og/image`) stay plain keys.
  - **`normalizeEntryFields`** is exported from `@cloudhal/core-ts`: MCP's approval prompts read stored values through the markers exactly as the store does.
  - **`continueFieldOperation`** with `onInvalid: "clear"` reports the values it drops as cleared, without the stored request's `field_values_unconvertible` refusal.
  - **Removals during `rename_field`** over MCP: the old and the new key are one field; removing either removes both, so the writer's move cannot bring the value back, and setting one while removing the other is `invalid`.
  - **Operation tools** take step 4's inputs: `sub` (`rename_field`, `change_field_type`, `remove_field`), `collections`, `maxItems`, `subFields` and `itemLabel` on `change_field_type`, and `onInvalid: "clear"` on a continuation; results carry `unconvertible`.
  - **`defineTools({ referenceTypes })`** and `defaultToolList(referenceTypes)`: `createCloudhalMcpServer` passes whether its store has `fieldTypes`.
- 3678855: RFC-0045 rollout step 6a: reference and repeater fields in Studio's entry editor. The two types stay refused on every production write path until step 7 (`fields_unsupported`), so no production collection can define them yet and Studio looks unchanged there.
  
  - **New read-only route `GET /api/sites/:siteId/entries/groups?ids=a,b`** (`content:read`, in the playground's allow-list): each translation group's members in the site, any status, as `{groupId, id, title, collection, status, locale}` cards (core-ts `getGroupMembers` and `referenceCard`); a group with no member left answers `[]`. One to 100 well-formed group ids (the per-entry reference cap), 400 otherwise, 404 for an unknown site. Studio reads the chosen targets' titles and states through it.
  - **`fieldLabel`, `fieldHelp` and `optionLabel`** (`@cloudhal/core-ts/fields`) also take a repeater's sub-field definitions.
  - **Studio** (not published): the entry editor's reference fields (`ReferenceList` and `EntryPicker` over `GET …/entries/pick`), repeaters (`RepeaterField`, focus after add and remove, an undo toast, item errors by path), and a "Used by" card from `GET …/entries/:id/references`, with the new `@cloudhal/ui` blocks `FieldControl`, `RepeaterField`, `ReferenceList`, `EntryPicker` and `UsedByList`. They load with the lazy fields chunk; the initial bundle is unchanged.
- b7ac2e9: RFC-0045 rollout step 6b: Studio's fields builder, delete dialog and publish warnings for reference and repeater fields. Both types stay refused on every production write path until step 7, and the builder offers them only where the server takes them, so production Studio is unchanged.
  
  - **`/api/instance`** reports `features.referenceFields`: true when the store accepts reference and repeater fields (`SiteGraphStoreOptions.fieldTypes`, MCP's rule).
  - **`DELETE /api/sites/:siteId/entries/:entryId?rev=&dryRun=1`** runs the store's delete plan and writes nothing: `{ dryRun: true }`, or the plan's refusal (`entry_referenced` with its referrers, `field_operation_running`, …).
  - **New read-only route `GET /api/sites/:siteId/entries/reference-issues`** (`content:read`, in the playground's allow-list): `referenceIssues` over the working copy, the first 50 with each holder's title, and the total.
  - **Studio** (not published): reference and list fields in the builder (target collections, "Several", the maximum and conditions; item fields with up/down and ⋯, the maximum and the item name), sub-field operations and reference/list targets in "Change type…", a cleared finish for a run stuck on values that stopped converting, the delete dialog's reference rules (off while published entries show the last entry, drafts that will show nothing, the language that loses the card), publish warnings, and worded API errors for the RFC-0045 refusals.
- Updated dependencies [3b8e846]
- Updated dependencies [41d783a]
- Updated dependencies [9aa67d3]
- Updated dependencies [bb43a16]
- Updated dependencies [dda55ee]
- Updated dependencies [3678855]
- Updated dependencies [4a5633d]
  - @cloudhal/core-contracts@0.9.0
  - @cloudhal/astro-renderer@0.9.0
  - @cloudhal/core-ts@0.9.0
  - @cloudhal/mcp-server@0.9.0
  - @cloudhal/agent-runtime@0.9.0
  - @cloudhal/analytics@0.9.0
  - @cloudhal/comments@0.9.0
  - @cloudhal/schedules@0.9.0
  - @cloudhal/storage@0.9.0

## 0.8.0

### Minor Changes

- dc519c0: The consumers of reference fields (RFC-0045 §2, rollout step 2b, #114). Both new field types stay refused on every write path in production, so none of this is reachable before rollout step 7. The shared suites run it through `SiteGraphStoreOptions.fieldTypes`.
  
  - **Assets inside repeater items.** `fieldAssetRefs` walks items and records `fields.<key>.<sub>` with each use's item path. `fieldAssetIssues` checks sub-field types (a PDF in an image sub-field is refused) and reports at every item that uses the file. Skips match issue paths by prefix, in the store and in the MCP precheck alike, so top-level behaviour is unchanged.
  - **Field-operation rewrites** write their entries' `entry_refs` rows. A rewrite that changes a reference value is guarded on its target, and every rewrite in a site with reference fields is guarded on the collection's definitions.
  - **Releases** no longer treat reference values as dependencies, so a referenced entry is neither locked nor required live.
  - **Language editions** (`forEdition`) keep only what the edition's own write accepts. A reference needs a member of its group in an allowed collection that meets the field's `where`. A single-target field keeps one id, and a multiple field keeps at most `maxItems`. An entry holds at most 100 references, and a repeater at most `maxItems` items. Values are read through a running rename's old key. Everything not carried, including repeater items left empty, is reported with its reason through `onDropped`. A re-save keeps the values the edition entry already holds, as its own write would.
  - **CLI.** `cloudhal import --dry-run` warns about references that will show nothing, and about originals relinked into another group.
  - **Cloudflare.** `siteFieldTypeSupport` reads the site Worker's `fields` feature. `FIELDS_FEATURE_VERSION` and `FIELDS_SUPPORTED` are exported from `@cloudhal/core-ts/fields`. Nothing passes them to a store before step 7.
  - **API.** `GET /sites/:siteId/entries/pick` is the entry picker. Its search folds case and diacritics on both sides with `foldName`, Turkish İ and ı included, and reads at most 1,000 entries per request. When that runs out before 20 matches, it answers `truncated: true` with a `cursor` to continue from. `GET /sites/:siteId/entries/:entryId/references` lists an entry's referrers, each with the language versions that show it. Both need `content:read`.

### Patch Changes

- b6cf70f: The contract gains two field types for collections, `reference` and `repeater` (RFC-0045 §1, rollout step 1, #114). Every write path still refuses them, so existing sites behave exactly as before.
  
  - **Contract.** `FieldDefinition` gains `ReferenceField` and `RepeaterField`. A new `SubFieldDefinition` union holds a repeater's sub-fields: scalar values only, so a repeater cannot contain a repeater. `FieldMigration.fromType` gains both types, and `FieldMigration` gains an optional `sub`. There is no `schemaVersion` bump, and existing documents stay valid.
  - **The gate.** Until rollout step 7 enables them, a reference or repeater definition, or a migration marker that names one, is refused with `fields_unsupported`: API status 409, with an MCP hint. The refusal covers:
    - site creates and updates, so Studio, MCP and the API;
    - field operations;
    - every bundle `importSite` takes: import, pull, push, `cloudhal import --replace` and `--revert`, snapshot restores and edition copies.
  
    `checkBundle` gained `assertFieldTypes`. It checks the working site row, and `prepareImport` checks every snapshot site body the import writes once it has been verified (bodies the target already holds are its own), and refuses the types when no capability is given. A push answers `409 fields_unsupported` with its issues, not `400 bad_request`.
  - **Pure core** (`@cloudhal/core-ts/fields`), with no effect on stored data yet:
    - the definition rules: `reference_target_unknown`, `where`, `itemLabel`, and caps on sub-fields and leaves;
    - value checks for both types, the per-item `requiredToPublish`, and `too_many_references`;
    - `resolveFields` skips types it does not know;
    - `fieldsJsonSchema(…, { strict: true })` and `strictSchemaCost`;
    - `pickMember`, `referenceIssues`, and `FIELD_QUERY_OPS` and structured-data entries that make neither type listable or mappable.
  
    `FIELD_TYPES` keeps the nine enabled types (`EnabledFieldType`). `ALL_FIELD_TYPES` lists all eleven.
  - **MCP.** `update_collection`'s input now builds its `$defs` with `defsClosure` and offers only the enabled types. A test checks that every `$ref` in every tool's input and output schema resolves. Before this change, `pnpm gen` alone would have left the input pointing at `$defs` it did not carry.
  - **Fix, existing sites:** block props and typed-field objects no longer accept keys named after `Object.prototype` members (`constructor`, `toString`, `__proto__`, …) as known props. The props interpreter (`validateProps`) now checks and reads own keys only. Such keys are refused as unknown, and a prop the value leaves out is absent, not the prototype's function. `toLocaleString`, `isPrototypeOf` and `propertyIsEnumerable` join the reserved field keys, beside `toString`, `valueOf` and `hasOwnProperty`.
- d107895: Reference fields get their index and integrity rules (RFC-0045 §2, rollout step 2a, #114). Both new field types stay refused on every write path in production, so no reference value can exist yet; the store and the shared suites run them through `SiteGraphStoreOptions.fieldTypes` and `CopySiteOptions.fieldTypes`.
  
  - **Storage.** Migration `0033_entry_refs` adds `entry_refs`, one row per stored reference value, removed with its site.
  - **Store.** Entry writes keep the rows in their own batch and check their targets at batch time (`unknown_entry`, `reference_target_moved`). Deletes, moves and group changes are refused while a published entry shows a reference to the group's last usable member (`entry_referenced`, `reference_target_moved`, `field_operation_running`). Imports rebuild the rows beside a written node set. Field operations naming a reference or repeater field answer `field_operation_unsupported`. Definition changes that would strand values are refused (`field_key_in_use`, removed target collections or sub-fields, `multiple`).
  - **API and MCP.** The new refusals answer 409 or 422, with MCP hints.
  
  **Behaviour changes on existing sites** (RFC-0045 decision 3):
  
  - relinking a node that other nodes use as their translation group is refused (`translation_group_in_use`, 409);
  - `resolveFields` and the store read an original's non-localized values only when the original's own group is its id: a node relinked into another group lends them to nobody (OQ 14). The list-values fingerprint format moves to 2, so every listed collection's `entry_list_values` rebuild once (`lists.backfill`); listings scan until they are ready;
  - a change of `translation.group` alone gets the same source-group check as a source change, and a write joining a group checks that its node is still that group's original;
  - imports store node bodies in canonical form (the hash is unchanged);
  - deletes, moves and group changes of entries carry the collections anchor, and entry writes that change `fields` or `collection` carry the definitions anchor: a concurrent change of the collections' settings makes them answer 409, and a retry succeeds. The anchors compare the stored text read when the write is planned, so site rows stored with any key order work;
  - field operations that would turn a field into a reference or repeater answer `field_operation_unsupported` (409) instead of `fields_unsupported`.
- Updated dependencies [dc519c0]
- Updated dependencies [b6cf70f]
- Updated dependencies [d107895]
  - @cloudhal/core-ts@0.8.0
  - @cloudhal/mcp-server@0.8.0
  - @cloudhal/core-contracts@0.8.0
  - @cloudhal/storage@0.8.0
  - @cloudhal/astro-renderer@0.8.0
  - @cloudhal/comments@0.8.0
  - @cloudhal/agent-runtime@0.8.0
  - @cloudhal/analytics@0.8.0
  - @cloudhal/schedules@0.8.0

## 0.7.3

### Patch Changes

- Updated dependencies [5cb0a5d]
- Updated dependencies [403043b]
  - @cloudhal/core-ts@0.7.3
  - @cloudhal/astro-renderer@0.7.3
  - @cloudhal/comments@0.7.3
  - @cloudhal/mcp-server@0.7.3
  - @cloudhal/agent-runtime@0.7.3
  - @cloudhal/analytics@0.7.3
  - @cloudhal/core-contracts@0.7.3
  - @cloudhal/schedules@0.7.3
  - @cloudhal/storage@0.7.3

## 0.7.2

### Patch Changes

- 060a9c8: A self-hosted site rebuilds itself on publish (#150). With `CLOUDHAL_SITE_BUILD=on`, which is the Docker image's default, `cloudhal studio` runs the image's `site-build` in a child process after every publish: a publish in Studio or through MCP, an approval, a rollback, or a release that goes live (at its time or through "Publish now"). It also runs it once at start.
  
  - **One build per burst.** A burst of publishes builds once (3 seconds after the last one, at most a minute after the first).
  - **One build at a time.** Studio's builds, a cron `site-build` and a hand-started one share one lock.
  - **Failures keep the last good site.** A failed build keeps the previous site and is tried again on the next publish.
  - **Bounded.** A build has a deadline (`CLOUDHAL_SITE_BUILD_TIMEOUT`, 30 minutes by default). Stopping Studio during a build ends it within 5 seconds, with everything it started, and records it as stopped.
  
  Every build is recorded in the site's Activity as "Build public site", with its duration, snapshot and output on failure. The site's overview shows a new "Public site build" card with the same details, and what visitors see now from `/data/site/current.json`, which `site-build` writes after each swap, so builds from cron or by hand show there too. The failure's output is shown only to roles with `audit:read`. `CLOUDHAL_SITE_BUILD=off` turns both off for sites built elsewhere, and a plain `cloudhal studio` keeps it off. For other integrations, `ScheduledTickOptions.onReleasePublished` (core-ts) reports releases that went live, `ReleaseServiceOptions.onReleasePublished` (and the API's `SchedulesDeps.onReleasePublished`) reports a release published now, `openLocalStore` takes `onPublished`, and `GET /api/sites/:id/site-build` reports the queue, the last build and what is served.
- Updated dependencies [6de8d67]
- Updated dependencies [060a9c8]
  - @cloudhal/astro-renderer@0.7.2
  - @cloudhal/core-ts@0.7.2
  - @cloudhal/mcp-server@0.7.2
  - @cloudhal/comments@0.7.2
  - @cloudhal/agent-runtime@0.7.2
  - @cloudhal/analytics@0.7.2
  - @cloudhal/core-contracts@0.7.2
  - @cloudhal/schedules@0.7.2
  - @cloudhal/storage@0.7.2

## 0.7.1

### Patch Changes

- 24fe76b: Security fixes from the CodeQL backlog on `main`.
  
  - **Prototype pollution.** A2UI `updateDataModel` paths (`@cloudhal/core-ts/interop`) that name `__proto__`, `constructor` or `prototype` at any depth are now refused with an `InteropError` instead of being skipped, step into arrays by index only, and write own properties only; an input whose component id is one of those keys gets the data key `<id>-value`. Surface pointers the page writes through (an input's `value`/`checked`, a Scrolly's `step`, a Button action's `path`) may not name those keys (a `checkSurface` issue); read bindings still may. The Build eval's sample inputs never write through them, and `set_chrome` and `update_entry`'s `fields` merge patch refuse them as keys. `RESERVED_KEYS` and `isReservedKey` are new in `@cloudhal/core-ts/names`.
  - **Plain text from HTML.** `htmlText` (meta and feed descriptions, JSON-LD, table-of-contents labels) is plain text: `&lt;script&gt;` in markdown is the text `<script>`, as before, and every place it goes escapes it (now tested sink by sink). Tags are dropped with a linear scan, and entities are decoded once (`&amp;#60;` is the text `&#60;`, no longer `<`).
  - **Linear scans (AGENTS.md rule 13).** The svg sniff of uploads (exponential on `<!--` followed by many `--><!--`), the code-fence opener of surface bodies, the rich-text-to-text and text-to-rich-text field conversions, hostname normalization, the leading-H1 check of articles, the table of contents, the `::embed` check, the sender-address check (`isMailAddress`, new in `@cloudhal/api`; `MAIL_ADDRESS` in `@cloudhal/cloudflare/mail` is deprecated) and Studio's origin trim no longer backtrack. Each gives the old regex's answers; one intended difference: an svg comment ends at its first `-->`.
- Updated dependencies [24fe76b]
  - @cloudhal/core-ts@0.7.1
  - @cloudhal/astro-renderer@0.7.1
  - @cloudhal/mcp-server@0.7.1
  - @cloudhal/comments@0.7.1
  - @cloudhal/agent-runtime@0.7.1
  - @cloudhal/analytics@0.7.1
  - @cloudhal/core-contracts@0.7.1
  - @cloudhal/schedules@0.7.1
  - @cloudhal/storage@0.7.1

## 0.7.0

### Minor Changes

- 6057871: Remote MCP clients can now authorize with OAuth 2.1 against the deployment itself (RFC-0044 Phase 2, ADR-0045). Better Auth's `mcp()` and `jwt()` plugins run in the Studio's auth instance when the runtime has a stable public origin: the admin Worker uses its origin, `cloudhal studio` needs `--base-url` / `CLOUDHAL_BASE_URL` (it logs why OAuth is off otherwise), and `CLOUDHAL_MCP_OAUTH=off` turns it off. Access tokens are Ed25519 JWTs bound to `/mcp` for one hour, refresh tokens rotate with a 30-second reuse window, and each connection is approved on Studio's new consent screen (`/oauth/consent`), which narrows the requested scopes by the member's role and records an `agent_grants` row (migration `0031_oauth`). A token resolves to the same principal an agent key does; revoking a connection (`DELETE /api/agent-grants/:id`) or removing the member refuses it on its next call. The Better Auth family moves to 1.7.18. Client registration (CIMD, DCR) and the "Connected agents" screen follow in Phase 3.

### Patch Changes

- d363160: Remote MCP clients can now register themselves (RFC-0044 Phase 3a, ADR-0045). Clients that name an HTTPS Client ID Metadata Document as their `client_id` (Claude Code, Codex, VS Code) are accepted through `@better-auth/cimd`, fetched with the media import's SSRF-safe transport (pinned on Node, DoH-checked on Workers; https only, public addresses only, no redirects, 5 KB, 5 s). Clients without one (Cursor) use dynamic client registration at `/api/auth/oauth2/register`: public clients only, rate-limited per address and per day, capped at 5,000, and pruned by the scheduler after 30 unused days. Document clients are fetched at most hourly per client, with budgets in Cloudhal's own counters that never lock out stored clients, a cap of 5,000 that evicts unused clients (the well-known clients' hosts are exempt), pruning after three hours unused, and a failed refetch that refuses the client; migration `0032_oauth_client_kind_index` indexes them. Redirect URIs must be https, loopback http (any port) or a native app's private-use scheme (`cursor`, `vscode`, reverse-domain, `CLOUDHAL_MCP_REDIRECT_SCHEMES`), and the client host list applies at every authorization. With DCR off, the clients it registered earlier cannot start new authorizations. The consent screen shows client names plain and short, a document client's host first, and marks self-registered clients as unverified. `CLOUDHAL_MCP_CIMD=off`, `CLOUDHAL_MCP_DCR=off`, `CLOUDHAL_MCP_CLIENT_HOSTS` and `CLOUDHAL_MCP_REDIRECT_SCHEMES` control it on both runtimes, and the Docker compose file passes them through. The Phase 2 server-side test client (`OauthServer.createClient`) is removed. `set_embargo` through an OAuth connection now files the gate for a person's approval instead of leaving it unapplied, and the request is notified while it waits. `safeFetch` results carry the response headers.
- e6fe6eb: Studio shows "Connected agents" and how to connect an MCP client by URL (RFC-0044 Phase 3b). On `/agents`, each member sees the apps they connected through OAuth. A client is named as the consent screen named it: a metadata document's host first, a self-registered client as not verified, a name that looks like a well-known client with a warning. Each row shows what the connection can do in words, its mode and when it was last used, and has Disconnect, which uses the existing revoke. Administrators see every member's connections under **All keys**. "Connect an MCP client" gains a **Connect by URL** tab: the deployment's `/mcp` URL, steps for Claude, Claude Code, ChatGPT and Codex, Cursor, VS Code and the MCP Inspector, and a note where a client needs dynamic client registration that is off.
  
  `GET /api/agent-grants` now returns `client` (`kind`, a document client's `host`, `lookalike`) with the name sanitized, and with `?all=1` each owner's `role`. `/api/instance` reports `features.mcpOauthClients`: the `/mcp` resource, and whether metadata documents and dynamic registration are on. The new guide is `docs/guides/mcp-oauth.md`, and the MCP server README has an Authentication section.
- Updated dependencies [6057871]
- Updated dependencies [d363160]
- Updated dependencies [e6fe6eb]
  - @cloudhal/storage@0.7.0
  - @cloudhal/mcp-server@0.7.0
  - @cloudhal/core-ts@0.7.0
  - @cloudhal/agent-runtime@0.7.0
  - @cloudhal/analytics@0.7.0
  - @cloudhal/astro-renderer@0.7.0
  - @cloudhal/comments@0.7.0
  - @cloudhal/schedules@0.7.0
  - @cloudhal/core-contracts@0.7.0

## 0.6.5

### Patch Changes

- b0ebd95: MCP OAuth step-up follow-ups (RFC-0044 phase 1, #168). These stay latent until phase 2 gives connections a `grantId`. A policy denial for missing scopes now carries `missing`, the required scopes that neither the caller's scopes nor an own variant satisfy. The new `stepUpScopes(policy, principal, tool, args)` turns that into the scopes a token should ask for, using the same rules as the handler: a propose call's `proposeScopes`, the own variant the member's role holds (`content:write:own` for an Author, `content:draft:own` for a Contributor, `site:publish:own` for an Author's publish) and the member's role on the call's site (RFC-0034 A2), capped by their installation role as consent caps a token (an installation Contributor who is an Editor on one site is asked for `content:draft:own` there). A call that would still be denied with those scopes, such as a write in plan mode or a tool outside the declared skill, is not challenged. The `/mcp` step-up 403 asks for exactly that set and now leaves an audit row, like other denials. `createApi` throws when `mcp.oauth.resource` is not the public URL of `/mcp`. A playground refuses both OAuth protected-resource documents (`403 {error: "playground", block: "mcp"}`), as its route table already said.
- b0ebd95: Cloudhal's own rate-limit counters move out of Better Auth's `rateLimit` table into `rate_limits` (migration `0030_rate_limits`, #168). This covers the hourly cap of 3 reset mails per address, the per-minute buckets of the public token endpoints and each agent key's window. Better Auth prunes `rateLimit` by its own 60 s window, so the hourly reset-mail cap used to restart about a minute after any sign-in from the same address. Each hit counts in one statement (an upsert with `RETURNING`). Because the keys come from client addresses and submitted email addresses, about one hit in 32 also deletes up to 500 expired counters through an `expires_at` index. The migration deletes the old `cloudhal:` rows from `rateLimit`, so each counter starts over once at upgrade.
- c15218e: Second ReDoS sweep (#174). Input that made a regex backtrack is now handled in linear time; results are unchanged.
  
  - **Unauthenticated password-reset request.** `POST /api/password-reset/request` (and invite creation) checks the address length before anything else, and the address check no longer backtracks: `a@` followed by many dots used to cost seconds of CPU per request. Public token endpoints (`/api/password-reset/*`, invite acceptance) refuse a JSON body over 64 KiB with `413 payload_too_large`, whether or not it declares a `content-length`.
  - **core-ts.** Redirect path normalising and matching (on every site request): `normalisePath`, `joinTarget`, and `ancestorPaths`, which no longer lists ancestors that no redirect can match: those longer than a `from` may be (1024 code points) or holding `//`. Directive lines in search text keep their braces on one line, so a directive whose `{…}` spans a lone `\r` is no longer read as one. Search text built at publish time: fenced code, links, images and tags. SVG upload checks: CSS comments, `url(…)` references (about cubic on `url(` followed by spaces) and width/height lengths (new `css-scan.ts`).
  - **schedules.** The feed check's CDATA, element and `<enclosure>`/`<media:content>` url scans, and `urlPath`.
  - **agent-runtime.** SKILL.md frontmatter lines (a line of spaces was quadratic).
  - **Studio** (in `@cloudhal/cli`): the markdown body editor's trailing-newline trims.
- Updated dependencies [b0ebd95]
- Updated dependencies [b0ebd95]
- Updated dependencies [b0ebd95]
- Updated dependencies [c15218e]
- Updated dependencies [f4a1ee3]
  - @cloudhal/core-ts@0.6.5
  - @cloudhal/analytics@0.6.5
  - @cloudhal/astro-renderer@0.6.5
  - @cloudhal/comments@0.6.5
  - @cloudhal/agent-runtime@0.6.5
  - @cloudhal/storage@0.6.5
  - @cloudhal/schedules@0.6.5
  - @cloudhal/mcp-server@0.6.5
  - @cloudhal/core-contracts@0.6.5

## 0.6.4

### Patch Changes

- 471087a: **Security (self-hosting, #165).** In 0.6.3 a self-hosted `cloudhal studio` (the Docker image included) exposed to a network before its first sign-up could be claimed by whoever reached it first: the first account to sign up became the Owner, and nothing on the Node path asked for the setup token the Cloudflare deployment already requires. If you run 0.6.3 beyond `localhost`, upgrade and check that the Owner account is yours. In 0.6.4:
  
  - **A setup token for the first account.** While nobody has an account, `cloudhal studio` requires the one-time token from `CLOUDHAL_SETUP_TOKEN` (32 characters or more, letters, digits and `- . _ ~` only, e.g. `openssl rand -hex 32`; a shorter or other value stops the start) or, when that is unset, one it generates at start and prints as a `…/login#setup=<token>` link to its output (read it from the container's logs: `docker compose logs cloudhal`). Sign-up without the token is refused; once the Owner exists the link is no longer printed. An operator's own token is never printed.
  - **Sign-in from the address browsers actually use.** With `--host` beyond loopback and no `--base-url`, Better Auth refused every sign-up, sign-in and sign-out with `403 INVALID_ORIGIN` because only `http://localhost:<port>` was trusted. Without a public origin Studio now also trusts the origin each request was made to, as the API's own CSRF check does (on a loopback `--host` only when that origin is `localhost`, `127.0.0.1` or `[::1]`, so a DNS name rebound to the machine is not trusted); with `--base-url` set, that origin alone (plus `CLOUDHAL_TRUSTED_ORIGINS`) may sign in. `--base-url` is the origin browsers open Studio at: required behind a reverse proxy and recommended whenever `--host` is not loopback; a start without it beyond loopback prints a one-line warning.
  - **`--no-auth` stays on this machine.** It is refused unless `--host` is loopback (`127.0.0.1`, the default, or `::1`) and `--behind-proxy` is off.
  - **Rate limits count the real client.** The public token endpoints (invites, password resets) and Better Auth's own limits keyed on `X-Forwarded-For` / `CF-Connecting-IP` as the client sent them. `serveNode` now derives the client's address itself: the socket's, or with `trustProxy` the last `X-Forwarded-For` hop, which the proxy appended; the API (`ApiDeps.clientAddressHeader`) and Better Auth (`AuthOptions.clientAddressHeader`) read only that value on Node, while Workers keep `CF-Connecting-IP`. Sessions record that address too, and Better Auth's own limits (sign-in and sign-up: 3 per 10 s per address) now apply on Node as on Workers, stored in the project's SQLite; before they were on only under `NODE_ENV=production`.
  - Behind a trusted proxy, `forwardedUrl` takes the last value of `X-Forwarded-Proto` / `X-Forwarded-Host`, the one the proxy added, not the first, which a client can send.
  - `--base-url` is also the origin of invite and password-reset links (`ApiDeps.studioOrigin`).
  - Studio's setup banner no longer names only `cloudhal deploy`: it speaks of the setup link printed when Cloudhal started or was deployed (other languages are AI drafts awaiting review).
  - Studio's login page reads `#setup=<token>` without form decoding, so an operator's own token containing `+` (from `openssl rand -base64`, for a Cloudflare deployment too) is no longer turned into a space and refused.
  - **`--behind-proxy` needs `--base-url`.** `cloudhal studio` refuses to start with `--behind-proxy` / `CLOUDHAL_BEHIND_PROXY=1` and no `--base-url` / `CLOUDHAL_BASE_URL`. Behind a proxy the public origin is known, and as Better Auth's base URL it makes session cookies `Secure` (`__Secure-` prefix) on https and is the one origin sign-in accepts. In 0.6.3 that combination could not sign in at all, so no working setup breaks.
  - `--init-if-empty` stages the scaffold in `.cloudhal-init` inside the folder and moves it into place with `cloudhal.json` last, so a container stopped during its first start no longer crash-loops on "is not empty": the next start redoes the scaffold when the staged `cloudhal.json` is missing, cut off or names no site, and finishes it otherwise. A fresh ext4 volume whose only entry is `lost+found` counts as empty.
  - A bare `--host` means `0.0.0.0`, every IPv4 address; pass `--host ::` for IPv6 as well. The help says so.
  
  New in `@cloudhal/api`: `CLIENT_ADDRESS_HEADER`, `clientAddress` and `inboundRequest` in `@cloudhal/api/node`; `trustedOriginsWithOwn` (with `loopbackOnly`) and `AuthOptions.trustedOrigins` as a function in `@cloudhal/api/auth`; `createAuthFor` takes `setupToken`, `trustRequestOrigin` and `originCheck`. `studio()` returns `setup` (the link, while nobody has an account) and `warnings`.
- Updated dependencies [b073595]
  - @cloudhal/astro-renderer@0.6.4
  - @cloudhal/mcp-server@0.6.4
  - @cloudhal/agent-runtime@0.6.4
  - @cloudhal/analytics@0.6.4
  - @cloudhal/comments@0.6.4
  - @cloudhal/core-contracts@0.6.4
  - @cloudhal/core-ts@0.6.4
  - @cloudhal/schedules@0.6.4
  - @cloudhal/storage@0.6.4

## 0.6.3

### Patch Changes

- bf20e64: MCP OAuth discovery (RFC-0044 §1, phase 1 of #144): with `mcp.oauth` set, the 401 of `/mcp` carries a `WWW-Authenticate` challenge naming the RFC 9728 protected resource metadata and the scopes to request, the metadata is served at both well-known forms, and a token principal calling a tool without a scope its member's role holds gets a `403 insufficient_scope` step-up challenge. Deployments do not set the option yet: the authorization server is phase 2.
- 28e9406: Self-hosting (#143): `cloudhal studio` can be reached from beyond the machine it runs on. `--host <addr>` (or `CLOUDHAL_HOST`) is the address it listens on (default `127.0.0.1`; `0.0.0.0` in a container), `--base-url <url>` (or `CLOUDHAL_BASE_URL`) the public origin behind a reverse proxy — Better Auth's `baseURL` (its session cookies are `Secure` for https), a trusted origin for the API's CSRF check, and the URL the command prints — and `--behind-proxy` (or `CLOUDHAL_BEHIND_PROXY=1`) makes the server take each request's scheme and host from the proxy's `X-Forwarded-Proto` / `X-Forwarded-Host` (`serveNode`'s new `trustProxy`, with `forwardedUrl` / `forwardedRequest` in `@cloudhal/api/node`); without the flag those headers are ignored, as before. `--init-if-empty` (or `CLOUDHAL_INIT=<starter>`, with `--starter`, `--name` / `CLOUDHAL_SITE_NAME`) creates the project the way `cloudhal init` does when the folder has no `cloudhal.json`, so a container starts on an empty volume; a folder with other files is refused, as `init` refuses it. `studio()` returns the bound `port` next to `url`. `cloudhal dev --host` now also takes an address (`--host [<addr>]`; alone it still means every interface).
- Updated dependencies [1dd79c2]
- Updated dependencies [7dddd88]
- Updated dependencies [bf20e64]
  - @cloudhal/astro-renderer@0.6.3
  - @cloudhal/agent-runtime@0.6.3
  - @cloudhal/mcp-server@0.6.3
  - @cloudhal/analytics@0.6.3
  - @cloudhal/comments@0.6.3
  - @cloudhal/core-contracts@0.6.3
  - @cloudhal/core-ts@0.6.3
  - @cloudhal/schedules@0.6.3
  - @cloudhal/storage@0.6.3

## 0.6.2

### Patch Changes

- d91ef8f: Dependency patch updates (#115). `@cloudhal/api` depends on Better Auth 1.7.12 and on exactly the versions it uses itself: `@better-auth/core` and `@better-auth/api-key` 1.7.12, `@better-auth/utils` 0.5.0 and `better-call` 1.4.4. `@cloudhal/cloudflare` asks for zod ^4.6.7 (GHSA-mrhx-c7xc-m3w5 is fixed in 4.6.6). `@cloudhal/core-ts` and `@cloudhal/astro-renderer` use marked ^18.1.1. `@cloudhal/core-ts` and `@cloudhal/schedules` use temporal-polyfill 1.0.6. `@cloudhal/astro-renderer` uses vite ^8.3.5. The Studio shipped in `@cloudhal/cli` is built with React 19.3.1, TanStack Router 1.170.46 and TanStack Query 5.104.5. marked 18.1.1 splits a few unusual markdown inputs differently: a blockquote ends before an unquoted line that follows a heading, rule or HTML block, and indented HTML blocks interrupt a paragraph. A stored body like that keeps rendering and shows virtual block ids until its next write.
- Updated dependencies [7223152]
- Updated dependencies [d91ef8f]
- Updated dependencies [970c8a1]
- Updated dependencies [f73d05a]
- Updated dependencies [f73d05a]
- Updated dependencies [6cb7945]
- Updated dependencies [f669266]
- Updated dependencies [77fa9e5]
- Updated dependencies [786a455]
- Updated dependencies [8a30e30]
  - @cloudhal/core-ts@0.6.2
  - @cloudhal/schedules@0.6.2
  - @cloudhal/astro-renderer@0.6.2
  - @cloudhal/storage@0.6.2
  - @cloudhal/mcp-server@0.6.2
  - @cloudhal/analytics@0.6.2
  - @cloudhal/comments@0.6.2
  - @cloudhal/agent-runtime@0.6.2
  - @cloudhal/core-contracts@0.6.2

## 0.6.1

### Patch Changes

- Updated dependencies [40dbfcb]
- Updated dependencies [028f396]
- Updated dependencies [92c3867]
  - @cloudhal/core-ts@0.6.1
  - @cloudhal/mcp-server@0.6.1
  - @cloudhal/astro-renderer@0.6.1
  - @cloudhal/comments@0.6.1
  - @cloudhal/agent-runtime@0.6.1
  - @cloudhal/analytics@0.6.1
  - @cloudhal/core-contracts@0.6.1
  - @cloudhal/schedules@0.6.1
  - @cloudhal/storage@0.6.1

## 0.6.0

### Minor Changes

- 90d0828: Collections stage 3 in the store and the API (RFC-0042 step 2, ADR-0044). `updateSite` checks the new collection settings when they change: `listFields` and `expiry.field` name fields of the collection (`unknown_field`), the expiry field is a date or datetime field (`invalid_expiry`), and a structured-data preset passes `checkStructuredData` (`structured_data_invalid`; warnings are not refused). Unlisting, dropping or retyping a list field, or dropping a select option, that `contentList` sections still filter or sort by is refused as `list_field_in_use` naming the pages, kept true by a guard on the site CAS. Page writes check changed `contentList` `where`/`orderBy` against the collection's list fields (`invalid_query`, with `sections/<i>/…` paths). Field operations follow: `rename_field` renames the field in `listFields`, `expiry`, structured-data sources and sections' queries in phase A's batch (and back on revert); `remove_field` refuses while any of them names the field; `change_field_type` refuses when the new type would break them. New `queryContentEntries` (and `applyFieldQuery`) filters and orders a collection's entries by list fields with the shared evaluator over resolved values. `GET /api/sites/:id/entries` takes `where` (JSON), `orderBy` (JSON), `limit` (1–100) and `cursor`; with `limit` it answers `{ entries, total, nextCursor? }`, without it the plain array as before. New error codes `invalid_query`, `structured_data_invalid`, `invalid_expiry` (422) and `list_field_in_use` (409). Sites without the new settings behave as before.
- 2e89658: Collections stage 3, step 5 (RFC-0042 §7 / ADR-0044): Studio.
  
  - **Collection settings** get three cards, each saved on its own: **Listing fields** (up to four fields, ordered; a field content lists still use names those pages), **Expiry** (a date or date-and-time field, "Leave lists" or "Hide the page" explained in words, a grace in minutes, and how many published entries are already past it; a site Worker that does not apply expiry yet says to deploy first) and **Structured data** (Event, Job posting, Product or Recipe; every property offers only the sources that fit it, required ones are marked, problems show while editing, and a chosen entry's JSON-LD is previewed with a link to Google's Rich Results Test).
  - **Create listing page** makes a draft page at the collection's address with a content list of it (upcoming first for a collection with a date listing field and an expiry) and opens it; when a page already lives there, the action opens that page.
  - **Collection lists** show listing fields as columns, filter by them and sort by number and date fields. Filters and sort live in the URL and ask the API by field, one page at a time.
  - **Page editor**: content list sections get conditions and an order by the collection's listing fields; refused conditions show on their row.
  - Words for `invalid_query`, `structured_data_invalid`, `invalid_expiry`, `list_field_in_use` and `gates_unsupported`, the `preview_structured_data` tool and the expiry auto-publish check. Translations are AI drafts awaiting review.
  - `@cloudhal/api`: new read-only `GET /api/sites/:siteId/entries/:entryId/structured-data` (`content:read`), the REST twin of MCP's `preview_structured_data`: the preset document an entry's page emits, its issues and the preset's warnings.

### Patch Changes

- Updated dependencies [321e8be]
- Updated dependencies [5aced9a]
- Updated dependencies [4f3f520]
- Updated dependencies [3e93878]
- Updated dependencies [90d0828]
- Updated dependencies [84c6d94]
  - @cloudhal/core-contracts@0.6.0
  - @cloudhal/core-ts@0.6.0
  - @cloudhal/astro-renderer@0.6.0
  - @cloudhal/mcp-server@0.6.0
  - @cloudhal/agent-runtime@0.6.0
  - @cloudhal/analytics@0.6.0
  - @cloudhal/comments@0.6.0
  - @cloudhal/schedules@0.6.0
  - @cloudhal/storage@0.6.0

## 0.5.0

### Minor Changes

- cc263c3: Typed custom fields, step 3 (RFC-0041 §6 / ADR-0043): field operations.
  
  - **`runFieldOperation` / `continueFieldOperation` / `revertFieldOperation` / `fieldOperationStatus`** in `@cloudhal/core-ts` run `rename_field`, `change_field_type`, `set_field_localized` and `remove_field`: a dry run (entries touched, values moved, converted, cleared, removed, unchanged and unconvertible, per locale, with samples), a `before …` snapshot whose id is the operation id, the new definition with its `migration` marker (phase A), entries rewritten in guarded batches of 200 that resume after an interruption (phase B), the marker dropped once nothing is pending (phase C) and an `after` snapshot. Only the draft graph changes. A type change follows a closed conversion table (`convertFieldValue`, exported from `@cloudhal/core-ts/fields`) and refuses values it cannot convert (`field_values_unconvertible`) unless `onInvalid: "clear"`. One operation per collection at a time (`operation_in_progress`). Reverting restores the earlier definition and the entries nobody edited since, and converts edited ones back.
  - **Readers stay consistent mid-run:** `resolveFields` converts values still in the old type, and a field being removed reads as gone; a person's entry write during an operation goes through the marker, so edits and the operation converge.
  - **Translations:** changing only non-localized field values of an original no longer marks its translations stale (their recorded source hash follows, in the same batch); operations keep fresh translations fresh.
  - **API:** `POST /api/sites/:id/collections/:key/fields/operations` (`dryRun`, `?continue=<id>`), `GET …/:operationId`, `POST …/:operationId/revert` (`site:settings` and `content:write`), and the same under `/api/admin` with the deployment token.
  - **CLI:** `cloudhal fields rename|retype|localize|remove|continue|revert [--dry-run] [--remote]`; the dry run also lists theme files that read the field directly.
- bd5af88: Typed custom fields, step 2 (RFC-0041 / ADR-0043): the store and the API enforce field definitions.
  
  - **Site writes** (`updateSite`, `createSite`, `PUT /api/sites/:id/collections/:key`, dry run included) check definitions: reserved (`field_key_reserved`) and duplicate keys or options, `minimum` above `maximum`, 30 fields per collection and 200 per site (`too_many_fields`), 256 KB of collection settings (`too_large`). A plain edit never loses a value: changing a field's `type`, `localized` or `multiple`, or dropping a key or a select option that an entry still holds, is refused with `409 field_change_needs_operation`, naming the field operation to use. Other site writes do not re-run the checks.
  - **Entry writes** check only the field values that changed: `422 invalid_fields`, `unknown_field` (a new key without a definition, once the collection has definitions; stored unknown keys are kept), `field_not_localized` (a translation's own copy of a non-localized value) and `required_field` (review or published without a `requiredToPublish` value; drafts save freely). `fields` is capped at 256 KB per entry in every collection when it changes (`too_large`). Image values must be image assets of the site, and image and rich-text asset references are recorded in `asset_refs` under `fields.<key>`, so a used file cannot be deleted. Every refusal lists its problems with paths in `details.issues` (`fields/startsAt/at`).
  - **API inputs** remove a key with `null` in a collection that has definitions. Collections without definitions keep `fields` as any JSON, exactly as before.
  - **Search**: `text` and `richText` fields marked `searchable` add their words to the entry's search text at the next publish (off by default; sites without searchable fields index byte for byte as before).
  - `refuseFieldIssues` and `fieldRefusalCode` are exported from `@cloudhal/core-ts/fields`.

### Patch Changes

- Updated dependencies [672b993]
- Updated dependencies [9d04a37]
- Updated dependencies [cc263c3]
- Updated dependencies [92d3362]
- Updated dependencies [bd5af88]
  - @cloudhal/core-contracts@0.5.0
  - @cloudhal/core-ts@0.5.0
  - @cloudhal/mcp-server@0.5.0
  - @cloudhal/astro-renderer@0.5.0
  - @cloudhal/agent-runtime@0.5.0
  - @cloudhal/analytics@0.5.0
  - @cloudhal/comments@0.5.0
  - @cloudhal/schedules@0.5.0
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

- Updated dependencies [18a3960]
- Updated dependencies [c287a09]
- Updated dependencies [3c4453e]
  - @cloudhal/mcp-server@0.4.0
  - @cloudhal/core-contracts@0.4.0
  - @cloudhal/core-ts@0.4.0
  - @cloudhal/astro-renderer@0.4.0
  - @cloudhal/agent-runtime@0.4.0
  - @cloudhal/analytics@0.4.0
  - @cloudhal/comments@0.4.0
  - @cloudhal/schedules@0.4.0
  - @cloudhal/storage@0.4.0

## 0.3.13

### Patch Changes

- Updated dependencies [6a39c6d]
  - @cloudhal/core-ts@0.3.13
  - @cloudhal/astro-renderer@0.3.13
  - @cloudhal/comments@0.3.13
  - @cloudhal/mcp-server@0.3.13
  - @cloudhal/agent-runtime@0.3.13
  - @cloudhal/analytics@0.3.13
  - @cloudhal/core-contracts@0.3.13
  - @cloudhal/schedules@0.3.13
  - @cloudhal/storage@0.3.13

## 0.3.12

### Patch Changes

- bc096b2: Studio shows changes that are not live yet: a badge beside Publish with the count ("2 changes", or "Not published" before the first publish) and a tooltip by kind ("3 changes aren't live yet · 2 articles and 1 page"). It comes from the new `GET /api/sites/:siteId/pending` (`site:read`): counts of what a publish would add, change and remove, by kind; adding or removing a page counts once. Studio refreshes it after every write to the site, on window focus and every 30 s.
- Updated dependencies [84d1fc3]
  - @cloudhal/core-ts@0.3.12
  - @cloudhal/astro-renderer@0.3.12
  - @cloudhal/comments@0.3.12
  - @cloudhal/mcp-server@0.3.12
  - @cloudhal/agent-runtime@0.3.12
  - @cloudhal/analytics@0.3.12
  - @cloudhal/core-contracts@0.3.12
  - @cloudhal/schedules@0.3.12
  - @cloudhal/storage@0.3.12

## 0.3.11

### Patch Changes

- 25b002c: Fewer D1 round trips per admin API request. The session is cached in a signed cookie for 60 seconds, so a session revoked elsewhere can stay usable that long (ADR-0010 addendum); membership and roles still apply at once. A member and their site roles load in one query. `get-session` is no longer rate limited, since the limiter's D1 read and write landed on every session check. Due comment purges are swept at most every 10 seconds per isolate instead of on every request.
- 55deb41: RFC-0038 step 1: `Site.collections.<key>.permalink` in the contracts (a template, `/blog/{slug}`; v1 is fixed segments plus `{slug}`), and `entryPath(site, entry)` / `entryAt(site, path)` in `@cloudhal/core-ts` (also `@cloudhal/core-ts/permalinks`). Every entry URL in the renderer, starter, API, MCP server, CLI and Studio now comes from them; with no `collections` set, every URL is the same as before. The renderer's one-argument `entryPath(entry)` is replaced by core's `entryPath(site, entry)` (re-exported from `@cloudhal/astro-renderer/routing`); themes pass the site, or `MediaContext.permalinks`.
- 4cd475d: Collection permalinks, step 3 (RFC-0038 §5): Studio's Site settings has a Collections section, one row per collection with the URL prefix before `/{slug}` and a real entry's address; saving goes through the site update, which writes the permanent redirect, and a path conflict shows on the row. The new MCP tool `set_collection_permalink` (`site:write`) moves a collection's URLs and always waits for a person, in every mode, with a prompt listing the old and new template, example entries' old and new URLs and the redirect; `dryRun: true` returns that plan without changing anything, and overlaps are refused before anyone is asked. `get_site` documents `collections`. `SiteGraphStore.updateSite(site, { dryRun: true })` runs every check without writing. A menu item for a collection links to a published page at the collection's permalink prefix when there is one, before the page that lists the collection. The blog starter's README describes collection permalinks. Only someone who may change site settings (`site:settings`) approves it: tool policies take a new `approverScopes`.
- 1d7998a: Studio's images load faster and stop re-downloading. Preview URLs carry the file's hash (`?v=`), so the browser keeps them for a day; without it the content route answers `private, no-cache` and a 304 through the ETag, instead of `no-store`. While an image loads, its tile shows the image's own colour and small blurred preview (computed at upload) instead of a spinner.
- Updated dependencies [55deb41]
- Updated dependencies [2d0a257]
- Updated dependencies [4cd475d]
  - @cloudhal/core-contracts@0.3.11
  - @cloudhal/core-ts@0.3.11
  - @cloudhal/astro-renderer@0.3.11
  - @cloudhal/mcp-server@0.3.11
  - @cloudhal/agent-runtime@0.3.11
  - @cloudhal/analytics@0.3.11
  - @cloudhal/comments@0.3.11
  - @cloudhal/schedules@0.3.11
  - @cloudhal/storage@0.3.11

## 0.3.10

### Patch Changes

- Updated dependencies [46f59d5]
  - @cloudhal/astro-renderer@0.3.10
  - @cloudhal/mcp-server@0.3.10
  - @cloudhal/agent-runtime@0.3.10
  - @cloudhal/analytics@0.3.10
  - @cloudhal/comments@0.3.10
  - @cloudhal/core-contracts@0.3.10
  - @cloudhal/core-ts@0.3.10
  - @cloudhal/schedules@0.3.10
  - @cloudhal/storage@0.3.10

## 0.3.9

### Patch Changes

- Updated dependencies [348a00a]
  - @cloudhal/astro-renderer@0.3.9
  - @cloudhal/mcp-server@0.3.9
  - @cloudhal/agent-runtime@0.3.9
  - @cloudhal/analytics@0.3.9
  - @cloudhal/comments@0.3.9
  - @cloudhal/core-contracts@0.3.9
  - @cloudhal/core-ts@0.3.9
  - @cloudhal/schedules@0.3.9
  - @cloudhal/storage@0.3.9

## 0.3.8

### Patch Changes

- Updated dependencies [da8fe6f]
  - @cloudhal/mcp-server@0.3.8
  - @cloudhal/agent-runtime@0.3.8
  - @cloudhal/analytics@0.3.8
  - @cloudhal/astro-renderer@0.3.8
  - @cloudhal/comments@0.3.8
  - @cloudhal/core-contracts@0.3.8
  - @cloudhal/core-ts@0.3.8
  - @cloudhal/schedules@0.3.8
  - @cloudhal/storage@0.3.8

## 0.3.7

### Patch Changes

- @cloudhal/agent-runtime@0.3.7
  - @cloudhal/analytics@0.3.7
  - @cloudhal/astro-renderer@0.3.7
  - @cloudhal/comments@0.3.7
  - @cloudhal/core-contracts@0.3.7
  - @cloudhal/core-ts@0.3.7
  - @cloudhal/mcp-server@0.3.7
  - @cloudhal/schedules@0.3.7
  - @cloudhal/storage@0.3.7

## 0.3.6

### Patch Changes

- @cloudhal/agent-runtime@0.3.6
  - @cloudhal/analytics@0.3.6
  - @cloudhal/astro-renderer@0.3.6
  - @cloudhal/comments@0.3.6
  - @cloudhal/core-contracts@0.3.6
  - @cloudhal/core-ts@0.3.6
  - @cloudhal/mcp-server@0.3.6
  - @cloudhal/schedules@0.3.6
  - @cloudhal/storage@0.3.6

## 0.3.5

### Patch Changes

- @cloudhal/agent-runtime@0.3.5
  - @cloudhal/analytics@0.3.5
  - @cloudhal/astro-renderer@0.3.5
  - @cloudhal/comments@0.3.5
  - @cloudhal/core-contracts@0.3.5
  - @cloudhal/core-ts@0.3.5
  - @cloudhal/mcp-server@0.3.5
  - @cloudhal/schedules@0.3.5
  - @cloudhal/storage@0.3.5

## 0.3.4

### Patch Changes

- d6427d5: Agent keys are also accepted as `Authorization: Bearer <key>` (what most MCP clients and Codex's `bearer_token_env_var` send), on `/mcp` and wherever `x-api-key` was. `/api/admin/*` keeps its deployment-token bearer and never reads it as an agent key.
- Updated dependencies [aae143f]
  - @cloudhal/mcp-server@0.3.4
  - @cloudhal/agent-runtime@0.3.4
  - @cloudhal/analytics@0.3.4
  - @cloudhal/astro-renderer@0.3.4
  - @cloudhal/comments@0.3.4
  - @cloudhal/core-contracts@0.3.4
  - @cloudhal/core-ts@0.3.4
  - @cloudhal/schedules@0.3.4
  - @cloudhal/storage@0.3.4

## 0.3.3

### Patch Changes

- 54a524c: A `CLOUDHAL_DEPLOY_TOKEN` shorter than 32 characters no longer makes every `/api` request fail with 500. Only `/api/admin` is disabled (503 `deploy_token_invalid`): the error is logged once, `/api/health` reports `problems: ["deploy_token_invalid"]`, and sign-in and Studio keep working. The Workers Builds setup steps and the Deploy button guide now say not to edit `CLOUDHAL_DEPLOY_TOKEN`, because every build replaces it.
- @cloudhal/agent-runtime@0.3.3
  - @cloudhal/analytics@0.3.3
  - @cloudhal/astro-renderer@0.3.3
  - @cloudhal/comments@0.3.3
  - @cloudhal/core-contracts@0.3.3
  - @cloudhal/core-ts@0.3.3
  - @cloudhal/mcp-server@0.3.3
  - @cloudhal/schedules@0.3.3
  - @cloudhal/storage@0.3.3

## 0.3.2

### Patch Changes

- @cloudhal/agent-runtime@0.3.2
  - @cloudhal/analytics@0.3.2
  - @cloudhal/astro-renderer@0.3.2
  - @cloudhal/comments@0.3.2
  - @cloudhal/core-contracts@0.3.2
  - @cloudhal/core-ts@0.3.2
  - @cloudhal/mcp-server@0.3.2
  - @cloudhal/schedules@0.3.2
  - @cloudhal/storage@0.3.2

## 0.3.1

### Patch Changes

- Updated dependencies [4a46df0]
  - @cloudhal/storage@0.3.1
  - @cloudhal/agent-runtime@0.3.1
  - @cloudhal/analytics@0.3.1
  - @cloudhal/astro-renderer@0.3.1
  - @cloudhal/comments@0.3.1
  - @cloudhal/core-ts@0.3.1
  - @cloudhal/mcp-server@0.3.1
  - @cloudhal/schedules@0.3.1
  - @cloudhal/core-contracts@0.3.1

## 0.3.0

### Minor Changes

- 346781b: Playground mode (RFC-0036): `createApi({ playground: { info } })` answers every request as the fixed `PLAYGROUND_PRINCIPAL` (an Editor with site settings and nothing installation-wide or upload-related), refuses blocked routes with `403 {error: "playground"}` through the pure `isBlockedInPlayground(method, path)` guard (also exported for the playground Worker), limits request bodies, and reports `features.playground` in `/api/instance`. Every declared route is either blocked or allowed, and a route on neither list is refused. Studio shows a session bar (time left, Reset, Deploy to Cloudflare) and leaves out team, agent and account screens on a playground.

### Patch Changes

- Updated dependencies [a28c22e]
- Updated dependencies [c70d3fa]
  - @cloudhal/astro-renderer@0.3.0
  - @cloudhal/storage@0.3.0
  - @cloudhal/mcp-server@0.3.0
  - @cloudhal/agent-runtime@0.3.0
  - @cloudhal/analytics@0.3.0
  - @cloudhal/comments@0.3.0
  - @cloudhal/core-ts@0.3.0
  - @cloudhal/schedules@0.3.0
  - @cloudhal/core-contracts@0.3.0

## 0.2.0

### Patch Changes

- Updated dependencies [6612f2c]
- Updated dependencies [82fa917]
- Updated dependencies [e4b1c83]
  - @cloudhal/core-ts@0.2.0
  - @cloudhal/astro-renderer@0.2.0
  - @cloudhal/mcp-server@0.2.0
  - @cloudhal/comments@0.2.0
  - @cloudhal/agent-runtime@0.2.0
  - @cloudhal/analytics@0.2.0
  - @cloudhal/core-contracts@0.2.0
  - @cloudhal/schedules@0.2.0
  - @cloudhal/storage@0.2.0

## 0.1.1

### Patch Changes

- `npm create cloudhal` and `npm install @cloudhal/cli` no longer hang. `@better-auth/api-key` names `@better-auth/core`, `@better-auth/utils` and `better-call` as open peers; npm picked newer releases whose peers conflict with better-auth 1.7.7's and backtracked forever (0.1.0). `@cloudhal/api` now depends on exactly the versions better-auth itself uses, so npm resolves the tree in seconds.
- @cloudhal/agent-runtime@0.1.1
  - @cloudhal/analytics@0.1.1
  - @cloudhal/astro-renderer@0.1.1
  - @cloudhal/comments@0.1.1
  - @cloudhal/core-contracts@0.1.1
  - @cloudhal/core-ts@0.1.1
  - @cloudhal/mcp-server@0.1.1
  - @cloudhal/schedules@0.1.1
  - @cloudhal/storage@0.1.1

## 0.1.0

Initial public release. See the [README](https://github.com/cloudhal-dev/cloudhal#readme) and the [docs](https://github.com/cloudhal-dev/cloudhal/tree/main/docs).
