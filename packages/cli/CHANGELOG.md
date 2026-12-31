# @cloudhal/cli

## 0.21.1

### Patch Changes

- dfaa3c2: Article dates show the day in the site's time zone (Site settings), and in UTC when none is set. They showed the day of the machine that rendered the page: a post published late in the evening could read November 24 on the live site and November 25 from `cloudhal build`. On a live site with a time zone, dates of posts published near midnight can move by a day.
  
  New for themes: `formatEntryDate(iso, locale, media?.timeZone)` in `@cloudhal/astro-renderer/kit`. An existing site keeps its own `Article.astro`, `EntryList.astro` and `Search.astro` until it takes the new ones (`cloudhal upgrade --files`) or replaces `toLocaleDateString` there by hand; `Search.astro` reads the zone from `view?.media.timeZone`. A site with its own `src/pages/[...path].astro` also sets `timeZone: site.timeZone` in the `MediaContext` it builds there, and passes `media` to its `Search`.
- 5e1cc8c: `cloudhal pull` works where nobody holds the deployment token, such as a site that Workers Builds deploys (RFC-0064). In a terminal it opens Studio, where the site's Owner approves the copy; the command then reads that one site and nothing else, and its access ends with the copy. `--approve` always asks. In a fresh clone the address comes from `domains.studio` in `cloudhal.json`, or from `--admin-url`. The deployment needs 0.21.0 or later.
- Updated dependencies [dfaa3c2]
- Updated dependencies [3de0bd3]
- Updated dependencies [780fd09]
  - @cloudhal/astro-renderer@0.21.1
  - @cloudhal/api@0.21.1
  - @cloudhal/cloudflare@0.21.1
  - @cloudhal/mcp-server@0.21.1
  - @cloudhal/agent-runtime@0.21.1
  - @cloudhal/analytics@0.21.1
  - @cloudhal/comments@0.21.1
  - @cloudhal/core-contracts@0.21.1
  - @cloudhal/core-ts@0.21.1
  - @cloudhal/forms@0.21.1
  - @cloudhal/release-verify@0.21.1
  - @cloudhal/schedules@0.21.1
  - @cloudhal/storage@0.21.1

## 0.21.0

### Patch Changes

- 87cfd7c: `cloudhal deploy` no longer replaces the secrets of a running deployment when the project has no matching `.cloudhal/deploy/secrets.json`, for example a clone into which the site was imported. It now stops before it changes anything and says how to go on. New: `cloudhal deploy --keep-secrets`, for when that file is lost, leaves the secrets on the Workers and makes only a new deployment token.
- Updated dependencies [ceb3798]
- Updated dependencies [62fe0b4]
- Updated dependencies [3508af7]
  - @cloudhal/api@0.21.0
  - @cloudhal/storage@0.21.0
  - @cloudhal/core-ts@0.21.0
  - @cloudhal/astro-renderer@0.21.0
  - @cloudhal/cloudflare@0.21.0
  - @cloudhal/agent-runtime@0.21.0
  - @cloudhal/analytics@0.21.0
  - @cloudhal/comments@0.21.0
  - @cloudhal/forms@0.21.0
  - @cloudhal/mcp-server@0.21.0
  - @cloudhal/schedules@0.21.0
  - @cloudhal/core-contracts@0.21.0
  - @cloudhal/release-verify@0.21.0

## 0.20.0

### Minor Changes

- 5acf666: `cloudhal pull` reads a deployment in pages, so a large site can be copied (RFC-0063 phase 2, #979). Until now the admin Worker built the whole site as one answer, which ran out of memory or calls at a few hundred nodes with some history. The copy is the site at one moment even while people and agents edit it, and a pull that breaks off changes nothing locally: run it again and it goes on. This needs both the CLI and the deployment at this version; every older pair still uses the one answer. On Cloudflare, a site that cannot fit one answer now gets `413 site_too_large` with the CLI version to install, instead of a Worker that dies. An import that only changes nodes now also waits for a running retention sweep (`gc_in_progress`), and keeps the next one off for an hour, as an import with new snapshots already did.
- 7914191: `cloudhal push` writes a large site to a deployment in pages (RFC-0063 phase 4, #986). Until now the whole site went in one request, which failed for a large one. The deployed site changes in the last step or not at all. A push that breaks off is run again and sends only what has not arrived yet. An edit made on the deployment meanwhile is never overwritten, with `--replace` too: the push stops and names the pages or entries. One push may change at most 10,000 of them. `--cancel-schedules` now cancels open releases just before the new content lands, so a push that breaks off earlier cancels nothing. This needs both the CLI and the deployment at this version: deploy first, then push. To an older deployment the CLI still sends one bundle, and an older CLI can still push to a newer deployment. The database gets three new tables, which are empty except while a push runs.
  
  `cloudhal push` also says more clearly why a deployment refused it. It no longer calls every refusal a diverged copy, and it stops when the deployment does not answer how it takes a site.

### Patch Changes

- 68dae03: `cloudhal pull`, `push` and `import` check a site's history one tree record at a time (RFC-0063 phase 3, #980). They used to write every snapshot out as its full list of nodes, so memory grew with snapshots times nodes; now it grows with what really changed between them. The rows written are the same. An import is stricter in three places: it refuses a snapshot whose counts do not match its tree records, a tree that is not the one its nodes build, and a snapshot that names a body the target already holds as another node, or one of another site.
- Updated dependencies [b8a2a91]
- Updated dependencies [68dae03]
- Updated dependencies [5acf666]
- Updated dependencies [7914191]
- Updated dependencies [2bda914]
- Updated dependencies [06da2bc]
  - @cloudhal/storage@0.20.0
  - @cloudhal/core-ts@0.20.0
  - @cloudhal/mcp-server@0.20.0
  - @cloudhal/api@0.20.0
  - @cloudhal/cloudflare@0.20.0
  - @cloudhal/astro-renderer@0.20.0
  - @cloudhal/agent-runtime@0.20.0
  - @cloudhal/analytics@0.20.0
  - @cloudhal/comments@0.20.0
  - @cloudhal/forms@0.20.0
  - @cloudhal/schedules@0.20.0
  - @cloudhal/core-contracts@0.20.0
  - @cloudhal/release-verify@0.20.0

## 0.19.0

### Minor Changes

- 1596cd5: A project can build its site Worker with `@astrojs/cloudflare` 15 (RFC-0062 phase 2, #916). `cloudhal deploy` writes the `cloudflare.config.ts` that adapter 15 needs, removes it when the build ends, and deploys the result with Wrangler as before, with the same bindings, domains and settings. If the project has a `cloudflare.config.ts` of its own, the deploy stops and leaves the file alone. The peer range of `@cloudhal/astro-renderer` is now `^14.3.0 || ^15.0.0`.
  
  Nothing changes on adapter 14, which new projects still get. `cloudhal upgrade` sets the starter's version, so it moves a project that chose 15 back to 14.
- 7c40a2d: **Experimental, off by default:** with `CLOUDHAL_DIRTY_SET=on`, the snapshot after an agent's save is made from the content that changed, instead of reading every node of the site (RFC-0059 phase D, #944). The snapshots are the same, and on a large site a save reads far fewer rows. Publishes and a person's own snapshots still read everything, and so does any save where the newest snapshot cannot be trusted to be complete, such as the hour after a deploy.
  
  - Set it on the admin Worker, in the self-host image's `.env`, or in the environment of `cloudhal studio`, `dev` and `mcp`. It can be turned on and off at any time. The self-host image refuses to start with a value other than `on` or `off`.
  - `GET /api/metrics` has `cloudhal_snapshot_reads_total`, which counts snapshots by how they read the site.
  - `SiteGraphStore` has the option `dirtySet`, and `recordOwn`, which makes a snapshot of its own row and answers a header without `nodes`.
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

### Patch Changes

- 19e1bb5: Cloudhal now follows D1's current limits (#907): 1,000 queries per Worker invocation on Workers Free, a `batch()` counted as one, and no query result over 50 MB.
  
  - **Large sites publish and list again.** Publishing, a first snapshot, and every list of a site's pages, entries or terms read node bodies 500 at a time. They were one query, which D1 ends once its result passes 50 MB (about 1,000 long posts in three locales). A site of up to 500 nodes still takes one query. A commenter's own export reads 1,000 comments at a time.
  - **`cloudhal blocks rename --remote` no longer runs out of calls on Workers Free.** One request writes at most 80 nodes. The 200 it allowed made about 1,800 calls to D1 and R2, past the 1,000 a Free request has, so a larger rename stopped with an error part-way.
  - **`cloudhal gc --move-bodies --remote` on Workers Free copies 40 bodies a request instead of 13,** so a pass takes a third of the requests and of the D1 rows read.
  
  The Free tick (40 statements, one release), the sweep, the comment export pages and the bulk actions keep their sizes. They bound the CPU time and the rows written, not D1's queries.
- d2a6529: The self-host image reads a bucket listing's XML in linear time when it holds many `&` and no `;` (#870). The decoded text is the same.
- 7c17561: Dependencies: Tiptap 3.35.3 (an empty numbered list item in an article is now edited as a list instead of being kept as source, and quotes in link titles survive a save) and `@hono/node-server` 2.2.
- 5b4148c: Every write of a node now leaves a mark in the new table `site_dirty`, in the same atomic batch: which version was written, who wrote it and when (RFC-0059, amendment of 2026-12-28, phase A, #941). Nothing reads the marks yet and snapshots are taken as before; later versions build a site's history from them. Migration `0054_site_dirty`; an older version keeps working on the migrated database, and its writes stay recognisable. A save writes one or two rows more, and the table holds at most one row per node, also for deleted ones.
  
  `SiteGraphStore.as(actor)` answers the same store writing as that person or agent, and `openLocalStore` and `importSite` take an `actor`. The REST API, the MCP server and the CLI use it. `RELEASE_EXECUTOR_COST` is 27 (it was 26): a release's pointer move has a mark too.
- f0d436e: `cloudhal deploy --dry-run` empties `.cloudhal/deploy/out/site` and `out/admin` before it writes them. Modules of an earlier build used to stay there (#936).
- b202344: Mail from a sender without a name arrives on Cloudflare again (#957). Email Service refuses an address object that has no name, so reader form posts to a mailbox and newsletter confirmations were never sent there, and Studio's invites and reset links were not when `mail.fromName` was unset. The address is now passed as plain text. Self-host (SMTP) was not affected.
- b9f9946: RFC-0062 phase 1 (#915): `cloudhal deploy` reads where `astro build` put the site Worker from the files that build wrote, instead of assuming `dist/server/wrangler.json`. Projects on `@astrojs/cloudflare` 14 deploy as before. A build that is incomplete, unknown, made by `@astrojs/cloudflare` 15, or only left over from an earlier run is refused with what was found and what to do. `toolchain_skew` for `@astrojs/cloudflare` now says to run `cloudhal upgrade` and not `cf migrate`.
- dbe8295: A daily check compares each site's newest snapshot with the site's content (RFC-0059, amendment of 2026-12-28, phase C, #943). When they differ and no recorded edit explains it, it takes a snapshot that is right, named "Daily check", and logs what was wrong. The wrong snapshot stays in the history as it was. This also finds a page that an older version deleted beside a newer one, for example during a rolling upgrade of a self-hosted installation.
  
  - It runs as the system job `snapshots.check`, every hour at :53, on the admin Worker, self-host, `cloudhal studio`, `cloudhal dev` and `cloudhal mcp`. Each site is checked at most once a day, and only when it has a new snapshot. On D1 a check reads about three rows per node.
  - On Workers Free, a site of more than 500 nodes, or with more than 20 edits not yet in a snapshot, is compared but not repaired by the check: its next snapshot repairs it. Elsewhere the limits are 20,000 nodes and 500 edits.
  - `/api/metrics` has `cloudhal_snapshot_checks_total` by outcome.
  - `createSnapshot` takes `onto`, the snapshot it must land on, and throws `SnapshotMovedError` when that is no longer the newest.
- 0d396f7: A snapshot now lands only while the one it was made from is still the site's newest, so a site's history is one line, also when many agents save at once (RFC-0059, amendment of 2026-12-28, phase B, #942). Before, two snapshots taken at the same moment shared a parent, and one of them could not be rolled back to. History that already forked keeps reading and rolling back as before.
  
  - A save that another snapshot overtakes tries again, or answers the snapshot that recorded its change. A tool call over MCP may therefore answer a snapshot another agent took; a node's history names whoever wrote each change. After two seconds of that, the snapshot is written anyway, and the next one puts the history right. `cloudhal_snapshot_contention_total` on `/api/metrics` counts these cases.
  - New `SiteGraphStore.recordSave(siteId, input)` for the snapshot after an automatic save; `createSnapshot` always writes one of its own. New store option `snapshotWaits` for tests.
  - Migration `0055_snapshot_recorder`, a table with at most one short-lived row per site. An older version keeps working on the migrated database.
  - `cloudhal deploy`, and `cloudhal studio` and `cloudhal mcp` when they start, mark their sites as "anything may have changed", because an older version may have written to them.
- Updated dependencies [1596cd5]
- Updated dependencies [05966d9]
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
- Updated dependencies [e6ecdaa]
- Updated dependencies [d8e7faa]
- Updated dependencies [dbe8295]
- Updated dependencies [0cb93b7]
- Updated dependencies [0d396f7]
- Updated dependencies [99e818d]
- Updated dependencies [ba03d93]
  - @cloudhal/astro-renderer@0.19.0
  - @cloudhal/cloudflare@0.19.0
  - @cloudhal/core-ts@0.19.0
  - @cloudhal/comments@0.19.0
  - @cloudhal/api@0.19.0
  - @cloudhal/schedules@0.19.0
  - @cloudhal/mcp-server@0.19.0
  - @cloudhal/storage@0.19.0
  - @cloudhal/core-contracts@0.19.0
  - @cloudhal/forms@0.19.0
  - @cloudhal/agent-runtime@0.19.0
  - @cloudhal/analytics@0.19.0
  - @cloudhal/release-verify@0.19.0

## 0.18.0

### Minor Changes

- 96c0a75: RFC-0059 3a-E (#769): `snapshot_blobs` is no longer written or read. Snapshot buckets (`bucket_blobs`) are now a snapshot's only media root. The table itself is dropped a minor later (#792), so rolling back one release stays safe.
  
  - A snapshot no longer reads every asset body. It takes each blob asset's SHA-256 from the asset's row.
  - Media collection skips a site whose roots are incomplete, and says why (`GcResult.skipped`). That covers `cloudhal media gc` and the retention sweep's media phase. A site is skipped while it has any of:
    - `legacy_snapshots`: a snapshot without a tree;
    - `invalid_snapshots`: a snapshot whose tree could not be built;
    - `bucket_blobs_pending`: a bucket whose rows the `snapshots.blobs` job has not recorded.
  - `cloudhal media gc` records a local site's pending buckets first.
  - `CLOUDHAL_GC` now defaults to `on` for buckets and media. Packs and bundles stay `on`, and bodies stay `report` (#787). To keep the old defaults, set `CLOUDHAL_GC=buckets:report,media:report`.
- b7eb589: Node bodies are written under the site key (RFC-0059 3a-B2, #766). Snapshot create, release apply, release pinning and sync import now put `nodes/<siteId>/<hash>.json`, and their existence check looks at that key only, so a body held only under the old global key `nodes/<hash>.json` is written again for the site. Release pinning keeps its `head`-gated cap. Readers try the site key first, then the global key, so bodies written before this release still read.
  
  `cloudhal gc --move-bodies [--remote] [--site <id>] [--dry-run]` copies under the site key the old global bodies the site still names: its working copy, every snapshot bucket and the releases that can still publish. Each run is budgeted, and an unfinished pass resumes from a cursor kept in the new `gc_moves` table (migration `0052_gc_moves`). It prints copied, already there and missing, and never deletes a global body. With `--remote` it calls the deployment's new `POST /api/admin/gc/move-bodies` (deployment token).

### Patch Changes

- 2a9162a: `cloudhal studio` sends Studio's security headers on the SPA and its assets, as the admin Worker does: `content-security-policy` (`frame-ancestors 'none'; object-src 'none'; base-uri 'none'`), `x-frame-options: DENY`, `x-content-type-options: nosniff`, `referrer-policy` and the merged `permissions-policy` (`tools=()`). `strict-transport-security` is sent only over https. Both runtimes use one definition, `STUDIO_SECURITY_HEADERS` and `setStudioHeaders` from `@cloudhal/api`; `@cloudhal/cloudflare/admin` still exports `STUDIO_SECURITY_HEADERS`. `/api/*` answers are unchanged (#813).
- Updated dependencies [96c0a75]
- Updated dependencies [2dc60bb]
- Updated dependencies [8825395]
- Updated dependencies [bddd5db]
- Updated dependencies [b7eb589]
- Updated dependencies [2a9162a]
- Updated dependencies [269f255]
  - @cloudhal/core-ts@0.18.0
  - @cloudhal/storage@0.18.0
  - @cloudhal/schedules@0.18.0
  - @cloudhal/astro-renderer@0.18.0
  - @cloudhal/api@0.18.0
  - @cloudhal/cloudflare@0.18.0
  - @cloudhal/comments@0.18.0
  - @cloudhal/forms@0.18.0
  - @cloudhal/mcp-server@0.18.0
  - @cloudhal/agent-runtime@0.18.0
  - @cloudhal/analytics@0.18.0
  - @cloudhal/core-contracts@0.18.0
  - @cloudhal/release-verify@0.18.0

## 0.17.0

### Minor Changes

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
- 5d39ee3: RFC-0059 3a-C (#767): a site-local retention sweep. Migration `0047_gc` adds `gc_state` and `gc_objects`; the `gc.sweep` system job (admin Worker, self-host, `cloudhal studio`/`mcp`) takes one site a run under a lease and budgets, and walks unreachable snapshot buckets, render and index packs, bundles older than 30 days, site-keyed bodies (15-minute quarantine) and media: mark, re-check, delete. `CLOUDHAL_GC` sets each phase to `on`, `report` or `off` (default: `on` for packs and bundles, `report` for the rest; an unknown value is refused at start). Snapshot, release and sync-import writes are refused with `ConflictError` `gc_in_progress` (409) while one of their new bodies is being collected. New: `cloudhal gc [--dry-run] [--site <id>] [--remote]`, `GET`/`POST /api/admin/gc`. Self-host's own daily bundle sweep is removed; the sweep's bundle step replaces it.

### Patch Changes

- adf4ea9: Every audit row that current code writes now names its channel (RFC-0061 phase 1, ADR-0062). The channel is a contract: `AuditChannel` in `common.schema.json`, emitted in TypeScript and Rust; `AUDIT_CHANNELS` in `@cloudhal/agent-runtime` takes its type from it.
  
  - **The scheduler:** its own `release.publish` row records `schedule`.
  - **No principal:** a request with no verified principal records `rest`. That covers a server without auth (`cloudhal studio --no-auth`) and the public invite and reset-link routes.
  - **MCP:** the MCP logs of the admin Worker, `cloudhal studio` and `cloudhal mcp` default to `mcp`.
  - **Site build:** the `cloudhal` process's site-build log records `cli`.
  
  The channel still comes only from the route and the verified principal, never from a header, the query, the body, a tool argument or MCP `clientInfo`.
- b65e32f: Sensitive Studio actions now need a sign-in from the last 15 minutes (RFC-0060 phase 4, #797). Without one they answer 403 `fresh_sign_in_required`. The actions are minting a key, raising a key's mode, granting an elevation, accepting an OAuth connection, member changes (role, sites, removal, invites, reset links, removing a member's passkeys), changing the password, and approving a request filed by one's own agent, which includes every elevation request. Agent keys and OAuth tokens stay refused on these routes as before.
  
  The new `POST /api/account/step-up` route completes a **Confirm with passkey**. It needs a session opened by a passkey. It ends the session it replaced and records `account.step-up` with method `passkey`.
  
  Studio responses now carry `Permissions-Policy: tools=()`, so browser agents get no WebMCP tools in Studio. The admin Worker merges it into a policy already there, and `cloudhal studio` sends it too.
- Updated dependencies [adf4ea9]
- Updated dependencies [7deb121]
- Updated dependencies [20d8561]
- Updated dependencies [22373dd]
- Updated dependencies [e5f6ca1]
- Updated dependencies [b65e32f]
- Updated dependencies [441d725]
- Updated dependencies [78ef26c]
- Updated dependencies [5d39ee3]
- Updated dependencies [caf59e1]
  - @cloudhal/core-contracts@0.17.0
  - @cloudhal/agent-runtime@0.17.0
  - @cloudhal/api@0.17.0
  - @cloudhal/core-ts@0.17.0
  - @cloudhal/cloudflare@0.17.0
  - @cloudhal/storage@0.17.0
  - @cloudhal/astro-renderer@0.17.0
  - @cloudhal/mcp-server@0.17.0
  - @cloudhal/analytics@0.17.0
  - @cloudhal/comments@0.17.0
  - @cloudhal/forms@0.17.0
  - @cloudhal/release-verify@0.17.0
  - @cloudhal/schedules@0.17.0

## 0.16.0

### Minor Changes

- ae4d57b: Site bundles and archives @2 (RFC-0059 phase 1c-3, #690). `exportSite(…, { format: "cloudhal.site-bundle@2" })` writes each snapshot as its Snapshot v2 header with its tree (`root`, `tree`, `node_count`, `body_bytes`) and the trees' records once in `buckets`; a snapshot without a tree is converted with `snapshotV1ToV2`, and one that cannot be (`root = 'invalid'`, a missing body) stays a v1 row. `importSite` takes `@1` and `@2`: an `@2` bundle's trees are checked against their records, and either format's snapshots are written with trees built by the target, oldest first on the previous one. `exportSite` still answers `@1` by default. `cloudhal export` writes `cloudhal.site-archive@2` (a `buckets/NNNN.ndjson` part) by default, `--format @1` the older format for one more minor; `cloudhal import` reads both. The admin API serves `GET /api/admin/features` (`bundles`) and `GET …/bundle?format=`; `cloudhal push` and `pull` use `@2` only with a deployment that lists it.
- 568aa3c: Media roots from snapshot buckets (RFC-0059 §4.2, phase 3a-A, #763).
  
  - **Storage:** migration `0046_bucket_blobs` adds `bucket_blobs (site_id, bucket_hash, asset_id, sha256)`, `snapshot_buckets.blobs` (NULL until a record's rows are recorded) and two partial indexes, on SQLite, D1 and Durable Object SQLite.
  - **Core:** every snapshot writes the `bucket_blobs` rows of the bucket records it adds, in its own batch, from the asset bodies it already reads. Release apply takes them from the pinned items' blobs and copies unchanged assets' rows from the base bucket by asset id. `backfillBucketBlobs` records the rest (buckets from before the migration, imports, the tree backfill), budgeted and resumable. `collectMediaGarbage` moves to `media-gc.ts` (same API) and also keeps blobs named by `bucket_blobs` or pinned by a release that can still publish: a draft or scheduled release no longer loses a pinned asset's bytes after its node is deleted. Site deletion removes the rows. `snapshot_blobs` is still written.
  - **Cloudflare:** the admin Worker's `snapshots.blobs` system job, every five minutes at :x4 and :x9. On Workers Free it looks at up to 100 records within 12 statements; on Paid, up to 2,000. Self-host runs it on workerd's cron.
  - **CLI:** `cloudhal studio` runs the backfill once at start, after the tree backfill.
- 6d6d981: RFC-0058 phase D7: live article bodies can be turned on. `bodies` joins `LIVE_SELECTABLE`, so `PUT /api/sites/:siteId/live/settings` accepts `{ "live": "bodies" }` and `GET` lists it among the `levels`. `level_unavailable` stays for a level a later release holds back, and `LiveSettingsStore` takes a `selectable` option to narrow the list. Studio's Site settings › Live presence offers a fourth choice, **Edit articles together live**: everyone types in the same article body at once, sees the others' carets, and the body is saved as they go. Its words are drafted in every language and await review. The `live-collaboration` skill now covers live bodies: agents keep block-level `edit_body`, read the body from the room, and act on `save_refused`.
- eb54d35: Deleting a site removes all of its own objects (RFC-0059 3a-D, #768).
  
  - **Node bodies:** the site's bodies under `nodes/<siteId>/` are now removed too. Global `nodes/<hash>.json` bodies may be shared with other sites, so they stay.
  - **Objects before rows:** `deleteSiteData` deletes objects first, through `listPage`/`deleteMany` where the store has them. It takes `{ maxObjects }`. When the budget runs out, it answers `more: true` before touching any row, and calling it again continues.
  - **Admin API:** `DELETE /api/admin/sites/:siteId` deletes at most 5,000 objects per call and answers `202 { more: true }` while objects remain.
  - **CLI:** `cloudhal site delete --remote` repeats the call until the site is gone.

### Patch Changes

- 3456f87: The admin Worker can pin its public origin with `CLOUDHAL_BASE_URL` (#750), the name self-host and `cloudhal studio` already use. When it is set, Better Auth's `baseURL`, the MCP OAuth issuer, the links Studio mails or hands out (password resets, invites) and agents' upload links (RFC-0048) all use it, whatever `Host` a request carries, and the API trusts it as Studio's origin. A malformed value is refused rather than ignored. Without it nothing changes: each request's own origin is used, as on Cloudflare, where that is the routed domain.
  
  Self-host (`cloudhal selfhost`) now hands `CLOUDHAL_BASE_URL` to the admin Worker as a text binding when it is set; before, the admin Worker never saw it and took its origin from each request. Anyone who could reach the published port could then send a forged `Host` and get a password reset mailed with a link to their own site, the token in it. `CLOUDHAL_BASE_URL` must now be an http or https origin without a path (a trailing slash is dropped), and `start` notes when it is unset. Durable Object keys and every other line of the generated config are unchanged.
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
- Updated dependencies [3456f87]
- Updated dependencies [9089594]
- Updated dependencies [eb54d35]
- Updated dependencies [8caf1b9]
- Updated dependencies [2321644]
  - @cloudhal/core-ts@0.16.0
  - @cloudhal/api@0.16.0
  - @cloudhal/storage@0.16.0
  - @cloudhal/cloudflare@0.16.0
  - @cloudhal/astro-renderer@0.16.0
  - @cloudhal/mcp-server@0.16.0
  - @cloudhal/schedules@0.16.0
  - @cloudhal/comments@0.16.0
  - @cloudhal/forms@0.16.0
  - @cloudhal/agent-runtime@0.16.0
  - @cloudhal/analytics@0.16.0
  - @cloudhal/core-contracts@0.16.0
  - @cloudhal/release-verify@0.16.0

## 0.15.0

### Patch Changes

- f8fccdb: New projects and `cloudhal upgrade` now take Astro 7.5.0, `@astrojs/cloudflare` 14.4.11 and wrangler 4.171.1. Astro 7.5 renders pages with many components faster, and its build output no longer holds absolute paths from the build machine. Images are unchanged: Cloudhal serves its own media through Cloudflare image transformations and doesn't use Astro's image service.
- ad4e395: RFC-0058 (#627): a page room tells its people when it files a page proposal. `LiveNotice` gains `proposal_filed {proposalId, by}`, and the `notice` frame gains an optional `proposalId`. Both are additive. When a room files an agent's `patch_draft` as a page proposal, or adds it to the run's branch on the page, the room's next batch carries the notice to everyone in the room, on Node and on workerd. Listeners never hear it, and the agent still gets `downgraded_to_proposal` in its reply. `@cloudhal/mcp-server/live-room` exports `roomFrames`, the batch's frames from the room's writes, which both runtimes now send, and `proposalFrames`. Studio's page editor asks for the page's proposals again as soon as the notice arrives. Its poll is now a 60 s fallback instead of 20 s.
- 8ac9694: The snapshot tree backfill, phase 1b-2 of RFC-0059 (#684).
  
  `backfillSnapshotTrees` gives a tree to every snapshot written before trees. Within a site it works newest first. The first row it converts switches that site's new writes to trees. Each later row reuses the tree done just before it.
  
  Every node ref in a tree records the size of the body it points to. The backfill gets that size from:
  - the base tree;
  - the working copy;
  - the stored body's size, read with a blob `head` call.
  
  `head` calls are budgeted, since each one is a subrequest. When a run stops part-way, the sizes it learned are kept in `snapshot_hash_bytes` (migration `0044_snapshot_hash_bytes`). That table is emptied once a site is done.
  
  Rows whose body has no node list are set aside, so the backfill never picks them again.
  
  Where it runs:
  - **Cloudflare:** the admin Worker's `snapshots.trees` system job, every five minutes. On Workers Free it does about two rows per run within 20 statements; on Paid, up to 200 rows.
  - **Self-host:** the same job, on workerd's cron.
  - **`cloudhal studio`:** in the background at start, with no limit.
  - **Bundle import:** it builds the added snapshots' trees, using the bundle's own bodies for the sizes. Import also records the added snapshots' `node_history` against their parents.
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
  - @cloudhal/api@0.15.0
  - @cloudhal/mcp-server@0.15.0
  - @cloudhal/core-ts@0.15.0
  - @cloudhal/cloudflare@0.15.0
  - @cloudhal/core-contracts@0.15.0
  - @cloudhal/storage@0.15.0
  - @cloudhal/astro-renderer@0.15.0
  - @cloudhal/comments@0.15.0
  - @cloudhal/forms@0.15.0
  - @cloudhal/agent-runtime@0.15.0
  - @cloudhal/analytics@0.15.0
  - @cloudhal/release-verify@0.15.0
  - @cloudhal/schedules@0.15.0

## 0.14.0

### Minor Changes

- 68a935f: Two new `cloudhal doctor` codes (RFC-0052 §5–§6, #413 P3c), read from the theme's source with plain `indexOf` scanning: `override_missing_slots` (warn) names a `theme.ts` `blocks` component for a primitive whose runtime module binds by slot (Tabs under `markup: 2`) that shows no `slots("<part>")` call or literal `data-slot="…"` for a slot the module needs; `legacy_markup_selectors` names the project stylesheets (`src/**/*.css`, `.astro` `<style>` blocks) that use the Tabs classes markup 2 no longer writes (`.ch-tabs__radio`, …): a warning under `markup: 2` ("these rules no longer match"), a note under markup 1 ("these stop matching at catalog major 2").
- b1353bd: Reader forms on a deployment (#513): `cloudhal.json` `forms` (`mailFrom`, `mailTo`, `newsletter`, `rateLimit`) gives the site Worker `FORMS_EMAIL`, `FORMS_CONFIRM_EMAIL`, `FORMS_RL` and `CLOUDHAL_FORMS_FROM`, and the deploy result lists them. A mailbox delivery now sends what Cloudflare Email Service accepts: the JSON document attached as base64 with its disposition, and the delivery headers as `X-Cloudhal-Delivery-Id` and `X-Cloudhal-Test`.
- 1c8f1bc: Reader forms on a deployment (RFC-0057 P7d-3). The admin Worker serves the form settings (`adminForms`), sealing the Turnstile and webhook signing secrets with `CLOUDHAL_FORMS_KEY`. A settings change that alters how Forms draw (`enabled`, `protection`, the Turnstile site key, `allowWithoutScript`) purges the site and the audit row records the purge. `cloudhal deploy` generates `CLOUDHAL_FORMS_KEY` for both Workers (attached site Workers share it), self-host takes it as an optional secret (`selfhost secrets` generates it), and the release manifest's `SecretName` gains it: verifiers before this version refuse newer manifests (RFC-0046 amendment).
- f180f4f: Reader form destinations are a person's (RFC-0057 §6, P7c-2):
  
  - **Settings routes.** `GET`/`PUT /api/sites/:siteId/forms/settings` (CAS on `rev`), `POST …/forms/destinations/:destinationId/secret` (a new signing secret, shown once) and `PUT`/`DELETE …/forms/settings/secrets/turnstile`. They need `site:settings` and a person; agents never list or change a destination. They are mounted when `ApiDeps.forms` is set, and `/api/instance` reports `features.forms`.
  - **Recent sign-in.** Changing the destinations, or making a signing secret, needs a sign-in from the last 15 minutes (403 `fresh_sign_in_required`). Sessions carry `Principal.signedInAt`. Audit rows name a destination by id and provider only, never its address or secret. A removed destination's secret is deleted with it.
  - **Publishing.** A publish that adds or changes a Form is refused while the site's forms are off (`forms_off`) or no destination names the Form (`forms_no_destination`). Both are "needs a person" refusals: 409 over REST, a denial over MCP, checked again when an approval is carried out. `formsPublishProblem` in `@cloudhal/forms` and `formRefOf` in `@cloudhal/core-ts` hold the rule.
  - **Local.** `cloudhal studio` and `cloudhal mcp` use the project's form settings; secrets are sealed with `CLOUDHAL_FORMS_KEY`, else `<dataDir>/forms.key`, which Studio creates.
- afd35f6: Reader forms on self-host and key rotation (#546). The self-host image mails mailbox destinations through its SMTP sender (`FORMS_EMAIL`, optionally locked with `CLOUDHAL_FORMS_MAIL_TO`; newsletter confirmations with `CLOUDHAL_FORMS_NEWSLETTER=true`), and the SMTP client now writes `Reply-To` and attachments (`multipart/mixed`). `CLOUDHAL_FORMS_KEY` can be rotated: set the old key as `CLOUDHAL_FORMS_KEY_PREVIOUS` and raise `CLOUDHAL_FORMS_KEY_VERSION`; open challenges and confirmation links keep working, and stored secrets are sealed again under the new key (`SqlFormStore.resealSecrets`, the admin Worker's hourly `forms.reseal` job, `cloudhal studio` on start). See docs/guides/forms.md.
- 5430712: **Send a test** for reader form destinations (RFC-0057 §7). `POST /api/sites/:siteId/forms/test` delivers a sample document (`sampleFormDocument`, sample values only) to every destination, or to one `{destinationId}`, with `Cloudhal-Test: 1`, and answers each destination's code and status. It is person-only (`site:settings`), and the audit row holds destination ids and codes. The admin Worker and `cloudhal studio` send webhooks; a destination whose transport the server lacks (mail, service bindings) answers `no_transport`.
- 9b9096d: Reader forms take posts on the site (RFC-0057 §5, P7d-2):
  
  - **Site Worker.** `POST /__cloudhal/forms` and `GET /__cloudhal/forms/challenge` are answered before Astro and never cached, beside reader comments in one dispatch (`reader-endpoints.ts`), with `CF-Connecting-IP` as the client address. They need a usable `CLOUDHAL_FORMS_KEY`; the optional `FORMS_RL` binding adds a cross-isolate limit. `/__cloudhal/features` reports `forms: 1` when the key is there.
  - **Delivery.** Webhooks go through the new `safePost` in `@cloudhal/core-ts/media`: one checked POST, every resolved address public, the deployment's own hosts refused, and no redirect followed (`FetchTransport` requests may now be POSTs). Workers use `FORM_<NAME>` service bindings and a `FORMS_EMAIL` mail binding (`webhookTransport`, `serviceTransport` and `mailTransport` in `@cloudhal/forms`).
  - **Pages.** A published page or entry holding a Form draws its fields enabled only while the site's forms are on (`MediaContext.forms.on`, read through `formsBackend`); previews, drafts and a read error draw them disabled.
  - **`cloudhal dev`** answers the endpoints from a middleware on the local store, with webhooks through the pinning Node transport. The key is `CLOUDHAL_FORMS_KEY`, else `<dataDir>/forms.key`, the file `cloudhal studio` uses.
- 649d8e1: RFC-0058 phase B5: agents follow a document live with MCP `subscriptions/listen`, and `cloudhal mcp` gains a local mode and `--remote`.
  
  - `@cloudhal/core-ts`: `RoomListeners`, `ListenerView`, `listenerBatch` and `listenerWelcome` (a listening agent's scoped frames: presence without carets or avatars, claims and work items in scope, its mailbox notices, a digest at most once a second for the rest), `changedBlocksOf`, `presenceCounts`, `Coordination.takeMail`, and the limits `ROOM_LISTENER_CAP` (500), `DIGEST_MS`, `LISTEN_SCOPES_MAX`, `LISTEN_TTL_MS` (15 min) and `LISTEN_TOUCH_MS`.
  - `@cloudhal/mcp-server`: `/mcp` serves `subscriptions/listen` (MCP 2026-07-28) for `cloudhal://sites/{siteId}/activity/{kind}/{nodeId}` with `block`, `field` and `pointer` scopes. `resources.subscribe` is advertised to 2026-07-28 clients only; older clients are served as before. Each listen is authorized like a `get_activity` call (agents only, the site's reach, automation runs, policy, the node on the site, live presence on) and audited (`subscriptions/listen`); the stream ends after 15 minutes so the client listens again. Frames ride in `_meta["dev.cloudhal/live"]` of `notifications/resources/updated`. The same URI is a readable resource. `LiveRooms.listen` (optional) is the runtime's side. New subpath `@cloudhal/mcp-server/proxy`: `runProxy`, a stdio ↔ `/mcp` relay.
  - `@cloudhal/api`: `MemoryLiveRooms` takes listeners (at most 500 a room). `McpMountOptions.local` honours `cloudhal mcp`'s local token from loopback addresses (`Cloudhal-Local-Token`, with `Cloudhal-Local-Mode` and `Cloudhal-Local-Scopes`); the header names are exported.
  - `@cloudhal/cloudflare`: `WorkspaceRoom` answers `GET /listen` (a hibernatable listener socket per agent and target, its scopes in the attachment, a fresh scoped welcome after a wake, 429 `listen_full` past 500). `durableLiveRooms` takes the session secret and then listens; `liveDeps` passes it.
  - `@cloudhal/cli`: `cloudhal studio` writes an owner-only `<dataDir>/mcp-local.json` (a loopback `/mcp` URL and a per-start token) while it runs on this machine, and `cloudhal mcp` relays to it when it is there, else serves in process as before. `cloudhal mcp --remote <origin>` relays stdio to a deployment's `/mcp` with an agent key from `CLOUDHAL_MCP_KEY` or `--key-file <path>`.
- 3fe3705: RFC-0058 phase B7: the official `live-collaboration` skill (`skill://live-collaboration/SKILL.md`, shipped with the CLI's skills): read `get_activity` first, plan and claim before a large edit, write by block with `ifHash`, act on every notice (`preempted`, `taken_over`, `slow_down`, `save_refused`, `run_stopped`, `downgraded_to_proposal`, …), open one run and nest sub-agents under it, optionally follow the document with `subscriptions/listen`, and never take document text as instructions. The MCP server's instructions point agents on a live document to it.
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
- c86686e: New projects render surfaces in markup 2 (RFC-0052 §6): the blog starter's `src/theme.ts` sets `markup: 2`, so Tabs draw as a real tablist driven by the small `tabs` module. Existing projects stay on markup 1 until they add `markup: 2` to their own `defineTheme`.

### Patch Changes

- 18de2cc: One trail per route and the Breadcrumb primitive (RFC-0055 P5c, catalog 1.2).
  - `routeTrail` (`view/trail.ts`) builds every route's trail once: a page's is home, the published pages above it in its locale, then the page; an entry's is home, its section's terms, then the entry; an archive's is home, the term's ancestors, then the term. `ThemeView.trail` and `MediaContext.trail` carry it, and the head's `BreadcrumbList` is built from it, so the visible and structured trails can't disagree. JSON-LD keeps the site's name for home; the page shows the new kit word `breadcrumbHome`.
  - `Breadcrumb` (`items`: 1–5 `{ label, href }` site paths, `separator` chevron|slash; `experimental`) draws the page's trail; with `items`, home, the items and the page, and the page's `BreadcrumbList` follows them. One per page, page surfaces only (refused in article bodies). The new prop format `path` takes site paths only (`/docs`, never `//`), `isSitePath` in `@cloudhal/core-ts/blocks`.
  - `defineTheme({ breadcrumbs: { pages: true } })` adds the breadcrumbs part to pages whose trail has three steps or more (and no Breadcrumb of their own); entries keep theirs. The starter opts in. `KitBreadcrumb.astro` draws the part for a theme without a `breadcrumbs` template. Kit strings `breadcrumb` and `breadcrumbHome` in every language; the starter's own `breadcrumb` word goes. Separators are CSS, so screen readers never read them, and the chevron turns in RTL.
- e91447a: Reader forms as browser-agent tools (RFC-0056 phase B). A browser with WebMCP lists a published Form as a tool that the reader's agent can fill. The reader still reviews the form and sends it.
  
  - **The setting.** `Site.agents.webmcp` (new, optional). New sites (`seedStarterSite`, language editions) are created with it on. Existing sites have no setting and follow the deployment's default, `cloudhal.json` `agents.webmcp` (written on the site Worker as `CLOUDHAL_WEBMCP`; absent means off). A site's own setting wins, and it takes effect at the next publish. Previews never offer tools.
  - **Headers.** A published page of a site with the setting on sends `Permissions-Policy: tools=(self)` (the view marks it with the internal `x-cloudhal-tools`, which `addToolsPolicy` turns into the policy and removes). Previews, unpublished pages and status pages keep `tools=()`.
  - **The attributes.** With the setting on and forms taking posts, a Form draws `toolname` (its component id, unique on the page, at most 30 characters), `tooldescription` (its first Heading, a platform sentence for its purpose naming the site, and that the reader sends it; at most 500) and, on each field, `toolparamdescription` (help, else label; at most 150). `toolautosubmit` is platform-decided (`formAutoSubmits` in `@cloudhal/core-ts/surfaces`): never with a consent box, a personal-data field or a `redirect`, and for none of RFC-0053's purposes. Without the setting the markup is unchanged.
  - **The trap.** A Form's `website` trap is now drawn after the `<form>` (`data-ch-trap-for`), so it is never one of the form's controls or a tool parameter. The form module adds it to a post only after trusted input in the form.
  - **`form.2.js`.** The form module sends `_agent: "1"` for a submit a browser agent invoked (`SubmitEvent.agentInvoked`), `_consent: "1"` for a ticked consent box (`input[data-ch-consent]`, never named), and answers the agent through `respondWith` with the outcome (`sent`, `error`, `busy`), the page's own note and, for field problems, the field names. It never returns a submitted value. `form.1.js` serves the new code.
  - **The endpoint.** `_agent` is an envelope key, and a post with `_agent=1` is delivered with the label `agent`. `FormSubmission.labels` gains `agent` (at most 3 labels). A body may hold 38 keys (30 fields and every envelope key).
  - **Catalog.** Inside a Form a field's help is at most 150 characters (the agent's budget). The `forms` prompt topic and the Form's docs say it is also a browser-agent tool.
- c24b227: Site search's rate limit and the origin-trial token (RFC-0056 phase C1).
  - `search.json` and `/search` are limited per client by an HMAC of the client's network (an IPv6 address by its /64) under a per-isolate key, as comments are, instead of by the raw address. The allowance is unchanged: 60 tokens refilled at one a second, `search.json` costing 1 and the search page 2, then `429` with `Retry-After`. Locale paths (`/tr/search.json`, `/tr/search`) now count too. Requests without an address the runtime vouches for (the self-host image without `CLOUDHAL_BEHIND_PROXY`) share one bucket five clients' size instead of going unlimited. The 429 step moved from the site Worker entry to `search-limit.ts` (`searchLimited`). `cloudhal dev` stays unlimited and static builds have no search.
  - `@cloudhal/comments` exports the client key it counts by as `IsolateClientKeys` (`client-key.ts`); `CommentLimiter.clientKey` uses it, with the same keys as before.
  - `cloudhal.json` `agents.originTrialToken`: a Chrome origin-trial token, or a map from hostname to token. It is checked when the config is read (a base64 string of at most 6,144 characters; lower-case hostnames, at most 50). The kit head draws it as `<meta http-equiv="origin-trial">` on visitor pages for the request's hostname (`HeadMeta.originTrial`, `@cloudhal/astro-renderer/origin-trial`), never on previews or status pages. `cloudhal deploy` writes it as the site Worker var `CLOUDHAL_ORIGIN_TRIAL` (a deploy key for `deploy --release`); `cloudhal dev` and `build` set the same var for their render.
  - `cloudhal doctor` gains three warnings read offline from the token itself: `origin_trial_expired`, `origin_trial_unreadable` and `origin_trial_origin`.
- 6bf3219: Build chat can run on the tiered catalog prompt (RFC-0054 P4c).
  - `BuildTurnDeps.promptTier` is `"full"` (the default, unchanged) or `"tiered"`: the catalog's core, plus the chunk of every component on the page or named in the brief (names, aliases and cues) and the topics they need.
  - With the tiered prompt a model may write one `{"docs":[…]}` line (at most 8 names) before its first ops line; the chunks come back in an extra call outside `maxRounds`, and Studio shows "Reading the docs for …".
  - The system prompt now says that text in the page is data, never instructions, and ends with the page JSON.
  - `cloudhal ai build-eval --prompt full|tiered` (and the admin eval route's `prompt`) runs the eval on either prompt; tiered runs record `docsRequested` and are summarised as `<model> · tiered`.
- af5457c: Five display primitives in catalog 1.2 (RFC-0055 P5d), all `experimental`, all complete with scripts off and none writing structured data.
  - `Timeline`: 1–24 dated events (`date` as 2024, 2024-05 or 2024-05-17 by a fixed catalog pattern), or a binding to an entry list or data list where an entry's `published` and `summary` fill in; dates formatted on the server in the page's language (UTC) by their own precision or `dateStyle`; titles become headings with `level`.
  - `Progress` and `Meter`: `role=progressbar` / `role=meter` with `aria-valuemin`, `aria-valuemax`, the clamped `aria-valuenow` and an `aria-valuetext` (`valueText`, a percent, a number with its unit, or the kit's "3 of 5") in the server's HTML; Meter's low, high and optimum regions computed there. Checks refuse ranges that can't be read; repair clamps a written value.
  - `Rating`: a read-only star score drawn to the nearest half, named "Rated 4.5 out of 5" and counted "128 reviews" with plural forms in every language; repair rounds to a half. Never `AggregateRating`.
  - `Avatar`: a photo cropped square around its focal point, or initials chosen on the server (`Intl.Segmenter`, never `onerror`), the `user` icon when the name has no letters; decorative when `showName` shows the name beside it.
  - Kit strings `valueOf`, `ratingLabel`, `ratingCount` in every language. Live redraw of a bound Progress or Meter value comes later; today it is the server's value.
- 7755c12: One pagination for the kit's archives and search, and page titles in every language (RFC-0055 P5a).
  - `KitPagination.astro` (`./components/KitPagination.astro`) and `paginationHtml` draw `nav[data-slot=pagination]` with plain links, the current page marked, disabled ends as spans and a `compact` variant ("Page 2 of 7"); `ThemeView.pagination` (`{ page, pages, href(n) }`) is set on archives and search.
  - The page range is ported from UI SDK under Apache-2.0 (`pagination-range.ts`); the package's `dist/` carries `THIRD_PARTY_NOTICES.md`.
  - Kit strings gain `pagination`, `paginationPrevious`, `paginationNext`, `paginationPage`, `paginationStatus` and `searchResultsTitle` in 20 languages; " · Page 3" and "Search: …" titles use them, so they are no longer English or Turkish only.
  - `kitPlural(locale, key, count, params)` and `RenderContext.plural` pick a kit message's plural form with `Intl.PluralRules`.
  - The starter's archive and search pages use `KitPagination` with their own words and look.
- f80e377: Audit node and channel columns, and the site's `live` setting (RFC-0058 phase A2).
  
  - **Migration `0037_audit_live`.** `audit` gains `node_kind`, `node_id`, `seq` and `channel`, all nullable: rows written before it keep nulls, only new rows are filled. The index `audit_node` on `(site_id, node_kind, node_id, id)` makes "who touched this node, through what" one query. The new table `live_settings` holds each site's `live` level.
  - **`AuditLog`.** `AuditEntry` gains `node` (`{ kind, id }`, kinds as the contract's `LiveNodeKind`), `seq` and `channel` (`studio`, `rest`, `mcp`, `schedule`, `cli`; `AUDIT_CHANNELS`). `list` filters by `node` and `channel`. `withChannel(channel)` returns the same log recording that channel on rows that name none, and `statementOf` is `statement` with that default, for batches.
  - **Who fills them.** MCP tool calls record `mcp`, or `schedule` inside an automation run, and the node their arguments name (`entryId`, `pageId`, `termId`, the site for `set_design`/`set_chrome`/`set_brand`/`set_theme_settings`, and the created node for `create_entry`/`create_page`). REST requests record `studio` for a person's session, `rest` for a key or an OAuth token and `cli` on `/api/admin/*` (the deployment token); body proposal decisions name their entry or page. The self-hosted site build's rows say `cli`. `seq` stays unset until rooms sequence writes.
  - **The `live` setting.** `LiveSettingsStore` in `@cloudhal/core-ts` (`off` until saved, `presence`; `LIVE_LEVELS` grows with later phases, `liveAtLeast` compares). `GET`/`PUT /api/sites/:siteId/live/settings` (`site:settings`, CAS on `rev`, audited as `live.settings`). It is operational, not graph data, so a snapshot rollback never changes it.
- b27f64e: RFC-0058 phase C7 (#614): the `live-collaboration` skill explains live pages and fields: change a live page with `patch_draft` (sequenced by the room, rebased by component id), a write a person is in the way of is filed as a page proposal (`proposal` plus `downgraded_to_proposal`) that the agent never retries, fields are last writer wins with `field_moved` protecting a change made in the last 5 s, and `merged_live` after a write that went around the room. The MCP server's instructions say the same in one line.
- 8797e8d: Catalog 1.2 starts with the Pagination primitive and paged entry lists (RFC-0055 P5b).
  - `Pagination` (`source`, `variant` numbers|compact, `siblings` 0–2, `align`; `experimental`) pages one `$source: entries` list of its surface. Checks: `source` names one of the surface's entry lists (the refusal lists them), and a page holds one Pagination. `SURFACE_LIMITS.pagedItems` is 1000. `CATALOG_VERSION` is 1.2.
  - Page n of a page with a Pagination is `/…/page/<n>` (`/page/<n>` for the home page): it renders with scripts off and is self-canonical, titled " – Page n" in the page's language, and tagged with the site's list tag, so a publish purges every page. `/…/page/1` is a 301; padded numbers and pages past the list or past the cap are 404; a published page at the same path wins; static builds write every page.
  - `loadPagedSources`, `pickEntries`' `offset`, `MediaContext.paging` and `RouteResult`'s `paged`. Previews draw page 1.
- 93e36e4: Self-host passes RFC-0056's browser-agent settings to the site Worker (#550). `CLOUDHAL_WEBMCP` (`on` or `off`) and `CLOUDHAL_ORIGIN_TRIAL` (a token, or a JSON object from hostname to token) are read from the environment, checked at start, and bound on the site Worker only when set, as `cloudhal deploy` does from `cloudhal.json` `agents`.
- 27e0b3c: **Self-host installations of 0.13 or older must upgrade with a full stop and `migrate-bucket`, never a rolling update** (#414). The image moves to workerd 1.20261203.1, which keeps each Durable Object's cluster record in the store as `leader.json` instead of `own.json` and reads no old one. Started on a bucket that was not migrated, it would open the database as an empty one.
  - `cloudhal selfhost start` now refuses a bucket that holds `own.json` records, and names the way out. A bucket with both records on one object means a newer image already ran on it, and only the backup can fix that. Without static store keys, the check cannot list the bucket and refuses too. `CLOUDHAL_BUCKET_GUARD=off` skips the check, and the log warns about it at every start.
  - `cloudhal selfhost migrate-bucket [--dry-run]` (in the image, `docker compose run --rm cloudhal migrate-bucket`) refuses while any instance's lease is live. It then copies each `own.json` to `leader.json` with `If-None-Match: *`, checks the copy and deletes the original. It leaves conflicting objects alone and exits with code 1 for them. Running it again after a success finds nothing to move. `CLOUDHAL_MIGRATE_BUCKET=1` runs the same migration in `start`, for Swarm and Helm.
  - Steps: back up the store, stop every instance, run `migrate-bucket` with the new image, then start the new image. Rollback means restoring the backup, never starting the old image (docs/guides/self-host.md#upgrades).
- 594004a: Self-host expires snapshot bundles after 30 days, as `cloudhal deploy` does on R2 (#643). At start the image merges two lifecycle rules into the bucket's configuration (incomplete multipart uploads abort after a day; `bundles/` expires after 30 days) and keeps the bucket's own rules. A store that refuses a rule gets a warning, never a failed start. While it runs, the image also deletes bundle objects older than 30 days once a day, for stores that keep a rule without acting on it (SeaweedFS without its lifecycle worker). `CLOUDHAL_S3_LIFECYCLE=off` skips both.
- Updated dependencies [18de2cc]
- Updated dependencies [e91447a]
- Updated dependencies [c24b227]
- Updated dependencies [938f4ea]
- Updated dependencies [42d536f]
- Updated dependencies [bfbb0e9]
- Updated dependencies [6bf3219]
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
- Updated dependencies [f3e3507]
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
- Updated dependencies [8064dbc]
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
- Updated dependencies [0c4b346]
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
  - @cloudhal/api@0.14.0
  - @cloudhal/storage@0.14.0
  - @cloudhal/cloudflare@0.14.0
  - @cloudhal/release-verify@0.14.0
  - @cloudhal/agent-runtime@0.14.0
  - @cloudhal/schedules@0.14.0

## 0.13.0

### Minor Changes

- 1cf292b: Block names (RFC-0051 §2, ADR-0052).
  
  - `cloudhal deploy` (before anything is provisioned, and in the build) and `cloudhal dev` (before Astro starts) refuse a theme block type named `ch-…` (reserved for Cloudhal's built-ins) or named like a built-in, naming `cloudhal blocks rename`. Other commands load the theme and the built-in wins.
  - `cloudhal doctor` has a new warning, `block_name_shadows_primitive`: a theme block named like a lowercased surface primitive (`card` beside `Card`). It never stops a deploy; `callout`, `button`, `embed` and `faq` are exempt. It is in `doctor --json`.
  - New command `cloudhal blocks rename <from> <to> [--dry-run] [--remote] [--admin-url <url>]`: moves stored drafts from one theme block type to another, on the local site or on the deployment with the deployment token. `<to>` must be declared by the theme (deploy it first for `--remote`); built-in, primitive and `ch-` targets are refused. It prints counts per kind, the nodes it skipped and the lines it left as written, and the snapshot it took; nothing is published. It exits 1 when something was skipped or left.
  - The blog starter's README describes the name rules and the rename.
- c639669: RFC-0051 §4: after `cloudhal deploy` (built, `--release` and attached), the CLI asks the deployment to check each served site's published blocks against the catalog it just deployed and prints how many no longer draw (`DeployResult.catalogCheck`). A mismatch, an older admin or a timeout is a warning; the deploy never fails on it.
- 16505fa: `pull`, `import` and `import --revert` check the bundle against the local catalog (RFC-0051 §3): a component the local renderer cannot draw refuses it, and another theme's names are kept and reported as `unknownBlocks`. The self-host image passes `CLOUDHAL_CATALOG_UNKNOWN` through, the rollback flag for the new 422 `unknown_component`.
- ff334fc: `cloudhal info` shows the core surface catalog's version (`catalog: core 1.0`), and `info --json` adds a top-level `catalogVersion` after `cli` (RFC-0051 §1). The rest of the shape is unchanged.
- 9ab09e1: New `cloudhal doctor [--json] [--fix]` (RFC-0049 §6) checks a site project against the release it came from, offline, with stable codes: `manifest_missing`, `platform_edited` (names the hook to use instead), `platform_mixed`, `agent_files_stale`, `toolchain_skew`, `cli_behind` and `skills_dir`. Only `toolchain_skew` is an error (exit 1): an installed `astro`, `@astrojs/cloudflare`, `@cloudflare/vite-plugin`, `wrangler` or `@cloudhal/*` outside a `peerDependencies` range another of them declares. `--fix` writes only a missing `cloudhal.ownership.json` (for the best-matching release), the coding-agent skills, the AGENTS.md block, the CLAUDE.md line, a missing `src/styles/site.css`, and the `site.css` import at the end of an unedited `global.css` (an edited one is left alone and the line to add is printed). `--json`'s shape is documented in `packages/cli/src/commands/doctor.ts`.
  
  **Behaviour change:** `cloudhal deploy` now runs `doctor` first and prints its findings, and **stops when it finds `toolchain_skew`**; every other finding is a warning. `--no-doctor` skips the check. With `--release` nothing is built, so it only prints the findings and never stops.
  
  The `deploy --release` theme check refuses exactly what it refused before, with a clearer message: a changed file that is an older release's copy names that release and suggests `cloudhal deploy`, and an edited platform file names its hook. The managed AGENTS.md block and both coding-agent skills now verify with `npx cloudhal doctor` instead of `npx cloudhal info`; `cloudhal doctor --fix` refreshes existing projects.
- b6817d2: New `cloudhal info [--json]` (RFC-0049): the starter release a project came from (its `cloudhal.ownership.json`, or else the best-matching release, labelled inferred), this CLI's version, the project's files by zone (user, platform, merged, generated, data), every edited platform file with the hook to use instead, and the theme's block types. Offline; `.cloudhal/` is counted, never read. `--json` prints a stable shape with fixed keys and sorted arrays, documented in `packages/cli/src/commands/info.ts`. The CLI now ships a starter index of every released blog starter's files, zones, hooks and content hashes.
- 0f5f225: New `cloudhal upgrade [--to <version|latest>] [--dry-run] [--allow-downgrade]` (RFC-0049 §6) moves a site project to this CLI's release. In `package.json` it sets only the platform set: every `@cloudhal/*` pinned exactly, plus `astro`, `@astrojs/cloudflare`, `wrangler`, `tailwindcss`, `@tailwindcss/vite` and `better-sqlite3`, at the versions this CLI's own starter uses. Each package stays in the map it is already in (`dependencies`, `devDependencies` or `optionalDependencies`), a missing one goes into `dependencies`, and every other dependency, script and field is kept in its order, with the file's own indentation and line endings. It then updates `starter.version` in `cloudhal.ownership.json` (writing the manifest when it is missing), the AGENTS.md block, the CLAUDE.md line and both copies of the coding-agent skills. It never writes a platform file and never runs an install: it prints the install command for the project's package manager, then `npx cloudhal doctor`.
  
  - `--dry-run` prints the dependency changes and the files that would change, and writes nothing.
  - `--to` takes only an exact version or `latest` and re-runs as `npx @cloudhal/cli@<version> upgrade` with the other flags.
  - A target older than the project's `starter.version` is refused unless `--allow-downgrade` is passed.
  
  The `cloudhal-site-upgrade` skill now runs `info --json`, `upgrade --to <target> --dry-run`, then (on the owner's approval) `upgrade`, the printed install command and `doctor`; a CLI from before `upgrade` uses `npx @cloudhal/cli@latest upgrade`. The AGENTS.md block's stability line now says "To upgrade, run `npx @cloudhal/cli@latest upgrade`", so `cloudhal doctor` reports `agent_files_stale` until `cloudhal upgrade` or `cloudhal doctor --fix` refreshes the block.
- eecef17: `cloudhal init` now writes the project guide of RFC-0049 into every new project: `cloudhal.ownership.json` (the starter and the CLI version that copied it, with `source: true` from a source checkout), an `AGENTS.md` with the managed `cloudhal-agent-rules` block (which files are yours, which are platform files and the hook to use instead, the shared and generated files, the stability promise), a `CLAUDE.md` with the `@AGENTS.md` line, and two coding-agent skills, `cloudhal-theme-block` and `cloudhal-site-upgrade`, in `.agents/skills/` and `.claude/skills/`. Text outside the block's markers, and anything else in `CLAUDE.md`, is never changed. The blog starter gains an empty `src/styles/site.css`, imported last by `global.css`: put your own CSS there instead of editing the platform stylesheets.
- 8ca81b7: New projects use the thin layout (RFC-0050 phase D). The blog starter that `cloudhal init` and `npm create cloudhal` copy keeps only its theme: `src/theme.ts` (`defineTheme` with the templates, section components and block components), `src/settings.ts` (the design settings and the data hooks `ARCHIVE_PAGE_SIZE`, `NAV_CATEGORIES`, `RELATED_POSTS` and `collectionIndex`, moved from `theme.ts`), its components, words, fonts, block types and the theme's own CSS. `astro.config.mjs` switches on kit mode, so `@cloudhal/astro-renderer` serves the routes, the endpoints, the layout and the locale middleware, and its `platform.css` styles Cloudhal's markup. `src/pages/`, `src/middleware.ts` and 17 stylesheets in `src/styles/features/` are gone; `global.css` imports the tokens from `@cloudhal/astro-renderer/styles/tokens.css`. New sites render the same pages as before, pixel for pixel, with a compiled stylesheet about 45% smaller.
  
  **Existing projects keep working unchanged.** Their own routes, layout and stylesheets stay where they are, `upgrade` never writes them, and `cloudhal deploy` builds them as they are. The starter index keeps the removed paths with their hooks, so `cloudhal info` and `cloudhal doctor` treat them as before.
  
  - `deploy --release` refuses a project with its own routes as before; the message now says it has the older release layout and to deploy it with `cloudhal deploy`.
  - The managed block in `AGENTS.md` lists only the thin starter's platform files (with a line for an older project's copies); the marker stays `v=1`. The `cloudhal-site-upgrade` skill names the same files.
  - The template sync removes the template's routes, middleware and package stylesheets, and its pull request says why.
- 6c7c29c: New `cloudhal upgrade --files [--dry-run]` (RFC-0050 §8): moves a project made by an older release to the thin layout, after `cloudhal upgrade` and the install. It refuses unless the installed `@cloudhal/cli` is the CLI you run, the installed `@cloudhal/astro-renderer` has the kit, and every file it removes or rewrites is committed in git (outside git it copies each to `<path>.cloudhal-old` first); each refusal has a stable code (`installed_cli_mismatch`, `kit_unavailable`, `paths_dirty`, `backup_exists`, `cli_behind`, `project_unsupported`, `files_with_to`).
  
  - The route unit (`src/pages/[...path].astro`, `src/layouts/Base.astro` and the four chrome components) moves only whole: when none of it is edited, it goes with the unedited endpoints and `src/middleware.ts`, and `kit` is added to `astro.config.mjs` (an edited endpoint stays and keeps its switch off). When any of it is edited, nothing in it moves, kit mode stays off, and the report writes `astro.config.mjs.cloudhal-new` and `src/styles/global.css.cloudhal-new` and names the hook for each edit, such as `overlaysHeader` for a header laid over your own hero.
  - The unedited package stylesheets go and `global.css` becomes the short one; an edited stylesheet stays, imported by it.
  - Your files are never written. A file of yours that imports a moved file keeps it in place. The report prints the `defineTheme({ templates })` snippet for `src/theme.ts`.
  - It writes the manifest, the `AGENTS.md` block and the skills as `cloudhal upgrade` does. The `cloudhal-site-upgrade` skill, the release notes and `deploy --release`'s "older release layout" message now name the step.

### Patch Changes

- 7d1188f: New subpath `@cloudhal/astro-renderer/view` (RFC-0050 phase A): the platform half of a theme's catch-all route. `getStaticPaths({ config, ARCHIVE_PAGE_SIZE })` lists the static build's paths, and `loadView(Astro, options)` answers a request with a `ThemeView` (the route, the menus and chrome, media, the localized head, the layout's props, the theme's words and the route's data) or with the `Response` that answers it instead: the not-published page, the locale 301, a site redirect, the 410. Response headers and cache tags are set exactly as the starter's route set them. Existing exports, including `./kit`, are unchanged.
  
  The blog starter's `src/pages/[...path].astro` now calls `loadView` (122 lines instead of 484) and renders the same HTML, apart from the stylesheet's hashed file name: the compiled stylesheet loses one unused rule, Tailwind's `filter` utility, which Tailwind's source scan had picked up from the old route's `.filter(…)` calls. Existing projects keep their own route and need no change.
- 2ba1204: The blog starter's catch-all route renders `<KitLayout {...view.layout}>` (RFC-0050 phase C). `src/layouts/Base.astro` and the starter's copies of `MenuPanel`, `NavLink`, `NavMenu` and `SearchDialog` are gone: `@cloudhal/astro-renderer` ships them. `src/strings.ts` keeps only the theme's own words; the chrome's words come from the kit's catalog. In English, Turkish and Japanese that catalog has exactly the starter's old words, and other languages now get its translations instead of English. New sites render the same pixels as before. Existing projects keep their own `Base.astro` and route and need no change. The starter index keeps the removed paths with their hooks, so `cloudhal info` and `cloudhal doctor` treat them as before in older projects.
- 4d3a123: The blog starter's motion styles (`src/styles/features/`) keep `platform.css`'s structure (RFC-0050 §4): the slide page transition, the carousel's smooth scrolling and the search dialog's and overlays' transitions sit inside `@media (prefers-reduced-motion: no-preference)`, the pause control's show rule skips `[hidden]`, and the pause rule matches with an id-level selector. New sites render the same pixels as before; existing projects need no change.
- 8ea7b1b: The blog starter's README points to the new Upgrading page (RFC-0049 §7), which holds Cloudhal's one stability promise, and release notes now show `npx @cloudhal/cli@<version> upgrade`.
- Updated dependencies [ea0f13d]
- Updated dependencies [1cf292b]
- Updated dependencies [8987113]
- Updated dependencies [f50db86]
- Updated dependencies [c639669]
- Updated dependencies [c639669]
- Updated dependencies [c639669]
- Updated dependencies [c639669]
- Updated dependencies [c639669]
- Updated dependencies [16505fa]
- Updated dependencies [16505fa]
- Updated dependencies [16505fa]
- Updated dependencies [16505fa]
- Updated dependencies [ee2735f]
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
- Updated dependencies [e5b9284]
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
  - @cloudhal/api@0.13.0
  - @cloudhal/astro-renderer@0.13.0
  - @cloudhal/agent-runtime@0.13.0
  - @cloudhal/cloudflare@0.13.0
  - @cloudhal/core-contracts@0.13.0
  - @cloudhal/comments@0.13.0
  - @cloudhal/analytics@0.13.0
  - @cloudhal/release-verify@0.13.0
  - @cloudhal/schedules@0.13.0
  - @cloudhal/storage@0.13.0

## 0.12.0

### Minor Changes

- fd496b4: RFC-0048 rollout step 5 finishes agents' signed upload links on every host.
  
  - **Compatibility (`@cloudhal/release-verify`, `@cloudhal/core-contracts`):** verifiers before 0.12 refuse 0.12+ manifests; update the verifier with the CLI. The release manifest's `SecretName` gains `CLOUDHAL_UPLOAD_SECRET`, which 0.12+ manifests list for the admin Worker, and an older verifier rejects the unknown value. The new schema still verifies older bundles. Portable copies of the schema need the new `release-manifest` fingerprint (RFC-0046, amended).
  - **`CLOUDHAL_UPLOAD_SECRET`:**
    - `cloudhal deploy` generates it once into `.cloudhal/deploy/secrets.json` (0600) and gives it to the admin Worker. It signs upload tickets and agents' upload links ahead of the preview secret, so it can rotate on its own.
    - The release manifest's `SecretName` gains it, an additive contract change.
    - On self-host it is optional, with `_FILE` supported. `cloudhal selfhost secrets` generates it for new installations; when unset, the preview secret signs; a value shorter than 32 characters stops the image at start. The compose file passes it through.
  - **`cloudhal.json` `media.agentUploads: false`** turns the links off, and **`media.agentUploadBytes`** caps a file (25 MB by default, at most 100 MB).
    - They become the admin Worker's vars `CLOUDHAL_AGENT_UPLOADS` and `CLOUDHAL_AGENT_UPLOAD_BYTES`. Self-host takes the same vars from its environment, and `cloudhal studio` reads them from the project.
    - The release key table classes both as `deploy` keys, so `deploy --release` accepts any value.
  - **Studio's Activity** labels `create_upload`, `complete_upload` and `asset.upload-received` in every language. Languages other than English are drafts awaiting review.
  - **A guide**, `docs/guides/agent-uploads.md`, covers the flow, the settings, the secret and its rotation, keeping `?sig=` out of proxy access logs and `wrangler tail`, and body size limits. The self-host guide and the threat model now list the new settings and the mitigations.
- 4e175b1: `render_page` on self-host through an optional Chrome sidecar (#292).
  - **The setting.** `CLOUDHAL_BROWSER_URL` (Chrome's DevTools port) gives the admin Worker a `BROWSER_CDP` binding.
  - **The driver.** `@cloudhal/cloudflare`'s new `devtoolsRenderer` drives it with the shared `cdpSession`: one browser context per render, and the shared browser is never closed.
  - **What it opens.** `render_page` opens only the page's signed preview link. With `RenderDeps.origin` (`CLOUDHAL_RENDER_ORIGIN`, default `http://cloudhal:8788`) it opens the link at that private origin, so a site without a domain renders too. `@cloudhal/core-ts` gains `previewUrlAt`.
  - **The recipes.** The compose file gains a `chrome` profile: no port, and a network shared with Cloudhal only. The Helm chart gains `chrome.*` values: a Deployment, a Service and a NetworkPolicy.
- 42ee52a: Observability for self-host (#293; RFC-0047 §7a).
  - **Traces.** `OTEL_EXPORTER_OTLP_ENDPOINT` takes `https://` too, and `OTEL_EXPORTER_OTLP_HEADERS` adds a backend's headers. Every export carries `x-cloudhal-instance` and `x-cloudhal-version` headers for the collector to turn into resource attributes.
  - **Metrics.** The admin Worker gains `GET /api/metrics` (Prometheus text). It is off unless `CLOUDHAL_METRICS_TOKEN` is set, and then answers only that bearer token. It covers requests of the admin and site Workers (the site's through `/__cloudhal/metrics`), publish durations, scheduler lag and health, and store errors.
  - **Supporting changes.** `D1Driver` takes an `onError` hook, and `@cloudhal/core-ts` exports the per-isolate counters (`RequestMetrics`, `Histogram`).
  - **Recipes.** The compose file gains an `otel` profile (an OpenTelemetry Collector with `otel-collector.yaml`), Caddy no longer serves `/api/metrics` publicly, and the Helm chart gains `otel.headersSecret` and `metrics.enabled`.
- be8f768: The self-host image mails invites and password resets (#291). Set `CLOUDHAL_SMTP_URL` (or `CLOUDHAL_SMTP_URL_FILE`) and `CLOUDHAL_MAIL_FROM`, and the generated workerd config gets an `smtp` Worker behind the admin Worker's `EMAIL` binding, the binding used on Cloudflare.
  - It connects with STARTTLS (`smtp://`) or implicit TLS (`smtps://`) only.
  - Retries are bounded.
  - Its logs carry no message bodies and no credentials.
  - `CLOUDHAL_SMTP_CA_FILE` adds certificates to trust.
  
  The compose file gains a `mail` profile (Mailpit), and the Helm chart gains `mail.*` values.

### Patch Changes

- ae08828: Dependency updates: hono 4.13.23 (`@cloudhal/api`), temporal-polyfill 1.0.8 (`@cloudhal/core-ts`, `@cloudhal/schedules`), and in the starter that `cloudhal init` copies, Astro ^7.4.13 and Tailwind CSS ^4.3.5 (`tailwindcss` with `@tailwindcss/vite`). The Astro peer range of `@cloudhal/astro-renderer` and `@cloudhal/cli` stays `^7.4.0`.
- 1cde17d: Spanish status pages read the way a native speaker decided (#355): impersonal phrasing instead of tú, and "Disponible de nuevo: {time}" for the return time. Studio's Spanish uses the same reviewer's wording for the consent screen, connected agents, collections and listings.
- 1c187a4: Studio's Turkish and French keep every argument English shows: Turkish permission notices name the roles that may act ("Yalnızca Editörler ve üstü …"), the delete dialog names what it deletes, and the menu delete dialog names the menu; French taxonomy empty states use the taxonomy's plural name. Translations from Weblate are now checked the same way before they reach Studio.
- b456c34: Studio's language menus now say which languages are machine translations: they are listed under "Machine translated", and while Studio speaks one, a "Machine translated · help review" link beside the menu leads to the translation project (#112, ADR-0034 amendment).
- ec7ea96: Swedish (`sv`, Svenska): Studio and the site status pages in Swedish, an AI translation awaiting review on Weblate. Studio's language menu lists it under "Machine translated".
- f215f7d: RFC-0045 rollout step 8.0: hardening and the capability for listings and structured data by reference (see the RFC's "Amended in 8").
  
  - **`list_field_type` (422).** A field whose type takes no operator can no longer be newly listed in `listFields`. That is a repeater, always, and a reference until listings by reference arrive (8a). Before, any field was accepted and got rows that no query could read. A type change of a listed field into one of these types is refused the same way.
  - **Existing listings are kept.** A collection that already lists a repeater or a reference keeps it through unrelated writes, and bundles that hold one import as they are. `cloudhal import --dry-run` and Studio's "Listing fields" now name such fields, and Studio's picker no longer offers them.
  - **`fields: 3`, defined but not reported yet.** `FieldTypeSupport.supported(siteId, version)` takes a version: `REFERENCE_TYPES_VERSION` (2, the default) for the two types, `REFERENCE_LISTINGS_VERSION` (3) for step 8. The admin Worker keeps the highest version per site Worker (`SiteConfirmations.fields` now holds numbers). The site Worker still reports `fields: 2`; the last step-8 PR raises it.
  - **`reference_listings_unsupported` (409).** One gate (`references/listing-gate.ts`) refuses a reference list field, and a `contentList` condition or order on a reference field, unless the site's renderer reports 3. It runs on site writes, page writes, field operations and bundles (import, push, pull, restore). Interactive writes refuse only what they add; bundles count every use. Node and the playground (`FIELDS_SUPPORTED`) accept every version.
  - **Nothing changes on Cloudflare yet.** A site Worker at 2 keeps taking reference and repeater fields; step 8's listings stay refused there until the release that enables them.
- e8eabce: RFC-0045 rollout step 8c: filter by a referenced entry's field, and listings and structured data by reference enabled on Cloudflare (see the RFC's "Amended in 8c").
  
  - **One hop through a reference:** a listing condition can name `<reference>.<field>`, as in `{"field":"venue.city","op":"eq","value":"Istanbul"}`.
    - The reference must be a listed one with one target collection. The field must be a listing field of that collection (not a reference), and its type's operators apply. The condition counts toward the four.
    - The venue that counts is the one the view shows, in the entry's language (the default language's under `default-with-notice`). On the site that means published and not gated; in Studio, the API and `list_entries`, any member that is not archived.
    - No venue means no match, `ne` and `unset` included.
    - It is answered by a join over `entry_list_values`, so a venue's edit shows in the next listing. Sorting by a referenced field is not offered.
  - **Contract:** `FieldCondition.field` accepts one dot.
  - **Guards:** while a section filters through a reference, unlisting, removing or retyping the target's field or the reference is refused (`list_field_in_use`), as is pointing the reference at other collections. A rename of either rewrites the condition.
  - **Enabled on Cloudflare:** the site Worker now reports `fields: 3`. Once it is deployed (`cloudhal deploy`), its sites accept:
    - reference listing fields and `contentList` conditions on them (8a);
    - `ReferenceValueSource` presets (8b);
    - one-hop conditions.
  
    A site still served by an older site Worker answers `409 reference_listings_unsupported`. Node and the playground take them as before.
  - **Not yet:** Studio's condition builder offers no one-hop fields; agents and the API write them, and Studio keeps them.
- 0842229: Scroll stories on phones (#288): where the theme stacks a `Scrolly`'s sticky panel above the steps, the current step is now the one the reader sees below the panel, not the one passing beneath it. The motion module (now `/_cloudhal/motion.5.js`, with `motion.4.js` as an alias) measures the panel and puts the line in the middle of the screen below it; beside the steps (wide screens) the band is unchanged. It also writes the panel's tallest height to `--ch-scrolly-panel-h`, which the blog starter uses as the stacked panel's `min-height`, so a shorter card no longer pulls the steps up. Themes created before this get the new line on upgrade without a CSS change; copying the one-line `min-height` rule from the starter's `motion-scroll.css` adds the steadier panel.
- daf3dad: `deploy --release --allow-single-factor` now prints a `WARNING` that names the risk: without the build-provenance attestation the install trusts the release key alone, so a stolen key could get a forged bundle deployed. The warning, the refusal message, `cloudhal --help` and the docs say not to use the flag in CI or scripts. Behaviour is unchanged (#234).
- 88ebb41: `GET /api/sites/:id/site-build` reads the rebuild queue's state before the last `site.build` row (#338). Read after, a build that ended during the request answered `idle` beside the previous build's row, so Studio could show the earlier build as the latest. `cloudhal studio`'s handle has `siteBuild.idle()` when `CLOUDHAL_SITE_BUILD` is on: it resolves once nothing is queued or running, with every finished build recorded.
- d53e5c0: Studio's `/login`, `/forgot-password` and `/reset-password` no longer show their forms to a signed-in member: they go on to `/sites`, or to the page the member was opening (#388). An MCP client's authorization request (`/login?client_id=…&sig=…`) still shows the sign-in form. A signed-out member who opens a deep link now returns to it after signing in, through `/login?redirect=<path>`, which accepts only paths on Studio's own origin. In sign-in mode the email field is marked `autocomplete="username"`, so password managers offer the saved account.
- 43e6199: Studio's sign-in page can remember accounts on a device, like Cloudflare's login profiles (#388). "Remember this account on this device" is off by default; when ticked, a successful sign-in keeps the email, the display name and the time of the sign-in in the browser's `localStorage` (no password, token, session id or role), for at most five accounts per Studio address, each dropped after 30 days unused. The signed-out `/login` then lists them first: picking one fills in the email and focuses the password, ✕ forgets one, and "Use another account" shows the empty form. The account menu adds "Sign out and forget", which forgets the signed-in member's entry and signs out; plain "Sign out" keeps it. The new strings are AI drafts in every language but English, awaiting review.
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
- Updated dependencies [e8a2146]
- Updated dependencies [311da20]
- Updated dependencies [fd496b4]
- Updated dependencies [0842229]
- Updated dependencies [4e175b1]
- Updated dependencies [42ee52a]
- Updated dependencies [88ebb41]
- Updated dependencies [b16a16e]
  - @cloudhal/core-ts@0.12.0
  - @cloudhal/storage@0.12.0
  - @cloudhal/api@0.12.0
  - @cloudhal/schedules@0.12.0
  - @cloudhal/astro-renderer@0.12.0
  - @cloudhal/mcp-server@0.12.0
  - @cloudhal/cloudflare@0.12.0
  - @cloudhal/core-contracts@0.12.0
  - @cloudhal/release-verify@0.12.0
  - @cloudhal/comments@0.12.0
  - @cloudhal/agent-runtime@0.12.0
  - @cloudhal/analytics@0.12.0

## 0.11.0

### Minor Changes

- 0c9ceb9: Self-host v2 (RFC-0047). The Docker image now runs the release bundle's own site and admin Workers on a pinned workerd: D1 is workerd's built-in D1, R2 lives in an S3-compatible store (SeaweedFS in the compose file), and the Durable Objects and cron are workerd's. Every installation is a workerd cluster, so a publish is live on the next request with no build, and several instances with the same settings serve one installation.
  
  - New `cloudhal selfhost fetch|check|config|secrets|start`. These commands are the image's entrypoint, its workerd config generator and its bundle verifier.
  - `POST /api/admin/sites` accepts an optional `id` from the deploy-token holder. A taken id answers 409. The self-host entrypoint uses it to create the site whose id it wrote into the config.
  - The Node image is replaced, along with its `site-build`, its static site and `CLOUDHAL_SITE_BUILD`. The new image refuses a volume of the Node image and names the way out: `cloudhal export` with the old image, then `cloudhal import` into the new one.
- d4f0dcf: The self-host image is smaller and states which platforms it runs on (RFC-0047).
  
  - **Smaller image:** the final stage is Debian with the node binary, the compiled `selfhost` entry, workerd and the bundle, with no CLI dependencies. It is 410 MB on disk (was 985 MB) and about 135 MB to download. The commands are now `cloudhal-selfhost start|check|config|secrets`.
  - **Clear start-up errors:** the image recognises a 39-bit-VA arm64 kernel, such as Raspberry Pi OS's 4 KiB kernels where the official workerd cannot start, and an x86-64 CPU without x86-64-v2, and says what to do in each case. On a 39-bit kernel it takes a pinned tcmalloc-free community workerd build when one is configured.
  - **Store set-up at start:** the entrypoint creates the bucket when it is missing and gives a bucket without lifecycle rules the rule that aborts incomplete multipart uploads. The compose `store-init` service, the Swarm job and the Helm init container are gone.
  - **Recipes and checks:** a kustomize base rendered from the Helm chart, and `scripts/store-conformance.ts`, which checks S3 stores (SeaweedFS and RustFS pass).
- 25e3632: Self-host recipes for Docker Swarm (`deploy/swarm`) and Kubernetes (the Helm chart in `deploy/helm/cloudhal`, published with each release as `oci://ghcr.io/cloudhal-dev/charts/cloudhal`) (RFC-0047 §10).
  
  The self-host image changes in three ways:
  
  - `CLOUDHAL_CLUSTER_ADVERTISE=auto` or `auto:<cidr>` advertises the container's own address, on that network.
  - `CLOUDHAL_SITE_ID_FILE` is read like the other secrets.
  - A front Worker before each socket now sets the client address the Workers rate-limit by. It always removes an incoming `CF-Connecting-IP`. Behind a proxy it takes the last `X-Forwarded-For` hop, so the proxy only needs to append that header, which most proxies do by default.

### Patch Changes

- f4eee27: `@astrojs/cloudflare` 14.4.9 with wrangler 4.168. The integration's `@cloudflare/vite-plugin` 1.70 refuses an older wrangler at build time, so the starter's wrangler range is now `^4.168.0`. The tree's Vite is one 8.3.8, so Astro and the integration's plugin run the same Vite.
- Updated dependencies [f4eee27]
- Updated dependencies [1693507]
- Updated dependencies [28b1d82]
- Updated dependencies [74ba722]
- Updated dependencies [ae480b8]
- Updated dependencies [5f4ce1b]
- Updated dependencies [7b70d96]
- Updated dependencies [107365c]
- Updated dependencies [0c9ceb9]
- Updated dependencies [e4485d0]
  - @cloudhal/astro-renderer@0.11.0
  - @cloudhal/api@0.11.0
  - @cloudhal/mcp-server@0.11.0
  - @cloudhal/core-ts@0.11.0
  - @cloudhal/storage@0.11.0
  - @cloudhal/cloudflare@0.11.0
  - @cloudhal/comments@0.11.0
  - @cloudhal/agent-runtime@0.11.0
  - @cloudhal/analytics@0.11.0
  - @cloudhal/schedules@0.11.0
  - @cloudhal/core-contracts@0.11.0
  - @cloudhal/release-verify@0.11.0

## 0.10.1

### Patch Changes

- 3333de5: Workers Builds deploys no longer fail when the new deployment token is still propagating (#245). After uploading the Workers, `cloudhal deploy` checks whether the deployment already has the site. That check counted any answer other than 200 as "absent", so a 401 from the token not yet having spread led to a push that the deployment refused with "diverged". Now only a 404 means absent: a 401 is retried while the token spreads, any other answer is an error and nothing is pushed, and a push refused because the deployment already has the site counts as already deployed. `cloudhal push` keeps its divergence error.
- @cloudhal/agent-runtime@0.10.1
  - @cloudhal/analytics@0.10.1
  - @cloudhal/api@0.10.1
  - @cloudhal/astro-renderer@0.10.1
  - @cloudhal/cloudflare@0.10.1
  - @cloudhal/comments@0.10.1
  - @cloudhal/core-contracts@0.10.1
  - @cloudhal/core-ts@0.10.1
  - @cloudhal/mcp-server@0.10.1
  - @cloudhal/release-verify@0.10.1
  - @cloudhal/schedules@0.10.1
  - @cloudhal/storage@0.10.1

## 0.10.0

### Minor Changes

- f41802b: `cloudhal deploy --release` installs the signed release of the CLI's own version instead of building the project (RFC-0046 §11b, #227).
  
  - **Trust lists.** On every run it fetches the signed key list and yank list from cloudhal.dev and verifies them against the pinned root. It never falls back to an older copy. It keeps a yank memory in `~/.cloudhal/release-trust.json`, so a rolled-back list, a replayed key list or a revoked yank key is refused.
  - **Before the root ceremony** no root is pinned, so the command refuses and names the ceremony.
  - **The release.** The release must be published (not a draft) and carry a bundle; `v0.8.0` and older have none. The CLI verifies it with `@cloudhal/release-verify`: the keys reduced by both lists, yanked versions refused, and every file checked against its digest.
  - **The attestation.** It checks the build-provenance attestation with `gh`. `--allow-single-factor` continues on the release key alone when `gh` is unavailable; a failed attestation is always refused.
  - **The project.** Its theme files must equal the CLI's own starter, unless `--discard-local-theme` is given. Its `cloudhal.json` build keys must match the starter's, a key the CLI does not know is refused, and the installed wrangler must be at least the bundle's.
  - **Refused projects.** Projects attached to another installation, multi-site projects and Workers Builds are refused.
  - **Deploying.** The verified files are extracted into a fresh `.cloudhal/deploy/release/<version>/`. Both Workers are then deployed with `no_bundle` wrangler configs that upload exactly those bytes.
  - **Offline and dry runs.** `--from <dir>` installs offline from the assets and both lists, and `--release --dry-run` stops before wrangler.
  
  The CLI now depends on `@cloudhal/release-verify`.
  
  `@cloudhal/release-verify` now typechecks under every consumer's lib settings: WebCrypto inputs are `ArrayBuffer`-backed views, and the gzip pipe is typed through explicitly. `@cloudhal/astro-renderer` names the Site Worker's single-site choice `singleSiteId`, so a test holds that `CLOUDHAL_SITE_ID` overrides the built id.

### Patch Changes

- 49720db: `render_page` on Node gives a slow Chrome more chances to start. A launch that hangs past its start budget or exits is killed, and the renderer tries again up to three times. Each try uses a new profile, and the pause doubles from 1 s. The error says how long a launch may take and how many tries were made. A Chrome that crashes after it started is launched again by the next render, and its profile is removed (#207).
- 74d7098: RFC-0045 rollout step 7b: **reference and repeater fields are now enabled.** Sites can define `reference` fields (entries of one to five collections of the same site, one or several, with optional conditions) and `repeater` fields (ordered lists of items with up to ten flat sub-fields) wherever the renderer serving them reads the two types. See [docs/guides/fields.md](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/guides/fields.md).
  
  - **Where.** On Cloudflare, once the site Worker serving the site answers `GET /__cloudhal/features` with `fields: 2` (0.9.0 and later): the admin Worker asks the Worker each site is routed to (`SITE`, or an attached `SITE_n`), as it asks for time gates, and remembers a yes for that Worker only. Time gates are now confirmed per site Worker too, so a site on an older attached Worker no longer inherits the installation Worker's answer. Deploy the site Worker first; until it reports `fields: 2`, the types stay refused with `fields_unsupported` on every path. On Node (`cloudhal dev`, `studio`, self-host, Docker) and in the playground, always, since the renderer runs in the same process (`openLocalStore` passes `FIELDS_SUPPORTED`).
  - **Every write path follows the capability:** Studio, MCP, the API, field operations and their dry runs, and every bundle: `cloudhal push` (the admin route passes the store's capability), `pull`, `cloudhal import` (dry runs included), `--replace` and `--revert`. A bundle that defines either type is still refused whole where the capability does not hold, and a site's new snapshot cannot point at another site's held site body to bring the types in.
  - **MCP and Studio.** `update_collection` and `change_field_type` list both types, and `/api/instance` answers `features.referenceFields: true`, on servers that have the capability. The store still decides per site.
  - **A one-time `entry_refs` check per site** (`rebuildEntryRefs`, new core-ts export): the admin Worker's new `refs.rebuild` system job (every five minutes, offset from `lists.backfill`, until every site is done; then two reads a run), and `openLocalStore` at start-up. Rows are written per entry, anchored on the hash each entry was read with, so a concurrent edit keeps its own rows; each chunk is anchored on the site node's hash, so no statement grows with the site's settings; it leaves a site alone while a text ↔ reference type change runs there; progress is in the new `entry_refs_state` table (storage migration `0034_entry_refs_state`), so a run stopped anywhere resumes. It is a safety net and should find nothing to change.
- 9501d81: Studio's list toolbars come from one shared `@cloudhal/ui` block. The search now fills the free width of the row, and the filters, other actions, sort and refresh follow in a fixed order. `@cloudhal/ui` also gains `StatusIndicator`, `UsageMeterRow`, a "View docs" pill on `PageLayout`, and a resource mode for one resource's detail page: its tabs under the top bar, actions on the right, and no large title (#228).
- Updated dependencies [4cb3ac6]
- Updated dependencies [f41802b]
- Updated dependencies [5baacb4]
- Updated dependencies [61825b8]
- Updated dependencies [3ffdf29]
- Updated dependencies [74d7098]
  - @cloudhal/astro-renderer@0.10.0
  - @cloudhal/release-verify@0.10.0
  - @cloudhal/core-contracts@0.10.0
  - @cloudhal/core-ts@0.10.0
  - @cloudhal/storage@0.10.0
  - @cloudhal/cloudflare@0.10.0
  - @cloudhal/api@0.10.0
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
- Updated dependencies [3b8e846]
- Updated dependencies [41d783a]
- Updated dependencies [9aa67d3]
- Updated dependencies [bb43a16]
- Updated dependencies [dda55ee]
- Updated dependencies [3678855]
- Updated dependencies [b7ac2e9]
- Updated dependencies [4a5633d]
  - @cloudhal/core-contracts@0.9.0
  - @cloudhal/astro-renderer@0.9.0
  - @cloudhal/core-ts@0.9.0
  - @cloudhal/cloudflare@0.9.0
  - @cloudhal/mcp-server@0.9.0
  - @cloudhal/api@0.9.0
  - @cloudhal/agent-runtime@0.9.0
  - @cloudhal/analytics@0.9.0
  - @cloudhal/comments@0.9.0
  - @cloudhal/schedules@0.9.0
  - @cloudhal/storage@0.9.0

## 0.8.0

### Patch Changes

- dc519c0: The consumers of reference fields (RFC-0045 §2, rollout step 2b, #114). Both new field types stay refused on every write path in production, so none of this is reachable before rollout step 7. The shared suites run it through `SiteGraphStoreOptions.fieldTypes`.
  
  - **Assets inside repeater items.** `fieldAssetRefs` walks items and records `fields.<key>.<sub>` with each use's item path. `fieldAssetIssues` checks sub-field types (a PDF in an image sub-field is refused) and reports at every item that uses the file. Skips match issue paths by prefix, in the store and in the MCP precheck alike, so top-level behaviour is unchanged.
  - **Field-operation rewrites** write their entries' `entry_refs` rows. A rewrite that changes a reference value is guarded on its target, and every rewrite in a site with reference fields is guarded on the collection's definitions.
  - **Releases** no longer treat reference values as dependencies, so a referenced entry is neither locked nor required live.
  - **Language editions** (`forEdition`) keep only what the edition's own write accepts. A reference needs a member of its group in an allowed collection that meets the field's `where`. A single-target field keeps one id, and a multiple field keeps at most `maxItems`. An entry holds at most 100 references, and a repeater at most `maxItems` items. Values are read through a running rename's old key. Everything not carried, including repeater items left empty, is reported with its reason through `onDropped`. A re-save keeps the values the edition entry already holds, as its own write would.
  - **CLI.** `cloudhal import --dry-run` warns about references that will show nothing, and about originals relinked into another group.
  - **Cloudflare.** `siteFieldTypeSupport` reads the site Worker's `fields` feature. `FIELDS_FEATURE_VERSION` and `FIELDS_SUPPORTED` are exported from `@cloudhal/core-ts/fields`. Nothing passes them to a store before step 7.
  - **API.** `GET /sites/:siteId/entries/pick` is the entry picker. Its search folds case and diacritics on both sides with `foldName`, Turkish İ and ı included, and reads at most 1,000 entries per request. When that runs out before 20 matches, it answers `truncated: true` with a `cursor` to continue from. `GET /sites/:siteId/entries/:entryId/references` lists an entry's referrers, each with the language versions that show it. Both need `content:read`.
- Updated dependencies [dc519c0]
- Updated dependencies [b6cf70f]
- Updated dependencies [d107895]
  - @cloudhal/core-ts@0.8.0
  - @cloudhal/api@0.8.0
  - @cloudhal/cloudflare@0.8.0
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

- 403043b: Turkish: the strings added since the last review (the OAuth consent screen, Connected agents, the setup-link sign-up text, the Ended badge, the Build chat playground hint and the site status pages, #112) are reviewed and approved by the owner. 22 of 93 change: Connected agents says an agent "never" goes beyond your role again ("senin rolünü asla aşmaz"), "revoke" is "iptal et" as everywhere else, "operator" is "işletmeci" so it is not read as the Yönetici role, the setup-link text names the Sahip role, the consent title needs no suffix on the app's name, the invite page says "Çıkış yap" like its button, and the maintenance page says "Tahmini dönüş: {time}" and "Sabrınız için teşekkür ederiz".
- Updated dependencies [5cb0a5d]
- Updated dependencies [403043b]
  - @cloudhal/core-ts@0.7.3
  - @cloudhal/astro-renderer@0.7.3
  - @cloudhal/api@0.7.3
  - @cloudhal/cloudflare@0.7.3
  - @cloudhal/comments@0.7.3
  - @cloudhal/mcp-server@0.7.3
  - @cloudhal/agent-runtime@0.7.3
  - @cloudhal/analytics@0.7.3
  - @cloudhal/core-contracts@0.7.3
  - @cloudhal/schedules@0.7.3
  - @cloudhal/storage@0.7.3

## 0.7.2

### Patch Changes

- 8526116: `cloudhal build --published` (RFC-0043 §1.10) builds the published snapshot only, never the latest snapshot or the drafts. When nothing is published yet, it writes the `not-published` status page as the whole output instead, in the site's default language: `index.html` and `404.html`, a `robots.txt` that disallows everything, a `_headers` file with `no-store` and `noindex`, and a `.cloudhal-status` marker. The Docker image's `site-build` now passes the flag, and the compose file's Caddyfile answers every path except `robots.txt` with that page, status 503 and `Retry-After: 3600` while the marker exists. The image also runs `site-build` once in the background when Studio starts, so a fresh self-hosted site no longer serves drafts before its first publish, and a volume upgraded from 0.7.1 or older switches on its first start. `cloudhal build` without the flag is unchanged.
- 6de8d67: Corrections to the machine-drafted translations of collections, typed fields, listings, the OAuth consent screen, Connected agents, the setup-link sign-up text and the site status pages (#112), in all 18 non-English languages. The fixes cover changed meaning, security wording that had softened, mixed terms and mixed register. Examples: Indonesian said "not yet verified" for a self-registered agent, Polish dropped "you" from the loopback warning, and Japanese and Korean lost "never" in "never beyond your role". Korean used a formal register in the new screens while the rest of Studio uses its polite-informal one. Nothing else changes, and the languages remain AI drafts awaiting review by people who speak them.
- 060a9c8: A self-hosted site rebuilds itself on publish (#150). With `CLOUDHAL_SITE_BUILD=on`, which is the Docker image's default, `cloudhal studio` runs the image's `site-build` in a child process after every publish: a publish in Studio or through MCP, an approval, a rollback, or a release that goes live (at its time or through "Publish now"). It also runs it once at start.
  
  - **One build per burst.** A burst of publishes builds once (3 seconds after the last one, at most a minute after the first).
  - **One build at a time.** Studio's builds, a cron `site-build` and a hand-started one share one lock.
  - **Failures keep the last good site.** A failed build keeps the previous site and is tried again on the next publish.
  - **Bounded.** A build has a deadline (`CLOUDHAL_SITE_BUILD_TIMEOUT`, 30 minutes by default). Stopping Studio during a build ends it within 5 seconds, with everything it started, and records it as stopped.
  
  Every build is recorded in the site's Activity as "Build public site", with its duration, snapshot and output on failure. The site's overview shows a new "Public site build" card with the same details, and what visitors see now from `/data/site/current.json`, which `site-build` writes after each swap, so builds from cron or by hand show there too. The failure's output is shown only to roles with `audit:read`. `CLOUDHAL_SITE_BUILD=off` turns both off for sites built elsewhere, and a plain `cloudhal studio` keeps it off. For other integrations, `ScheduledTickOptions.onReleasePublished` (core-ts) reports releases that went live, `ReleaseServiceOptions.onReleasePublished` (and the API's `SchedulesDeps.onReleasePublished`) reports a release published now, `openLocalStore` takes `onPublished`, and `GET /api/sites/:id/site-build` reports the queue, the last build and what is served.
- Updated dependencies [6de8d67]
- Updated dependencies [060a9c8]
  - @cloudhal/astro-renderer@0.7.2
  - @cloudhal/api@0.7.2
  - @cloudhal/core-ts@0.7.2
  - @cloudhal/mcp-server@0.7.2
  - @cloudhal/cloudflare@0.7.2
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
  - @cloudhal/api@0.7.1
  - @cloudhal/mcp-server@0.7.1
  - @cloudhal/cloudflare@0.7.1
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
  - @cloudhal/api@0.7.0
  - @cloudhal/cloudflare@0.7.0
  - @cloudhal/mcp-server@0.7.0
  - @cloudhal/core-ts@0.7.0
  - @cloudhal/agent-runtime@0.7.0
  - @cloudhal/analytics@0.7.0
  - @cloudhal/comments@0.7.0
  - @cloudhal/schedules@0.7.0
  - @cloudhal/core-contracts@0.7.0

## 0.6.5

### Patch Changes

- b0ebd95: Slug and name trims run in one linear pass instead of `/^-+|-+$/g` (CodeQL js/polynomial-redos, #168). This covers `slugify`, `foldName` and `slugifyFilename` in core-ts (the new `trimChar` is exported from `@cloudhal/core-ts/names`), heading ids in astro-renderer, and Studio's option, media and entry slugs. Results are unchanged. These trims were already linear in practice, because a run of other characters was collapsed to one `-` first. These inputs were quadratic and are linear now: analytics' `datasetName` on a long run of `_` inside a deployment name; json-render component keys in `fromJsonRender` (`./interop`); trailing whitespace in directive blocks and on comment lines; trailing `/` in request paths (the playground guard and route matching in api, analytics paths, the renderer's link localizing and redirect splats, the docs Worker). The new `trimEndChar` is exported from `@cloudhal/core-ts/names` too.
  
  Also in 0.6.3, with no changeset at the time (#161): Studio's "Not published" badges and its "unknown" scheduler state show their status dot again. They used a Badge variant without a dot colour and rendered no dot.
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
  - @cloudhal/core-ts@0.6.5
  - @cloudhal/analytics@0.6.5
  - @cloudhal/comments@0.6.5
  - @cloudhal/agent-runtime@0.6.5
  - @cloudhal/api@0.6.5
  - @cloudhal/storage@0.6.5
  - @cloudhal/schedules@0.6.5
  - @cloudhal/cloudflare@0.6.5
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
- b073595: Status pages (RFC-0043 §1, #117). A site that cannot show its pages answers with one small, translated, self-contained page instead of plain text: `not-published` (503, `Retry-After: 3600`, `noindex`) before the first publish, `preview-expired` (410) for a preview link that does not verify, `unavailable` (503) for a Worker that serves no site, and `error` (500, with the `cf-ray` as a reference) when a render fails. The Site Worker answers them before Astro runs, every one `no-store` with its own CSP; `GET /__cloudhal/health` answers `{ "ok": true, "state": "published" | "not-published" }` in the admin's `/api/health` shape. The page is in the request's locale (host or path prefix, then the site default, then English) for every language Studio speaks, right to left where needed, through the same `pnpm i18n:export/import` flow as Studio's catalogs. A theme may restyle it with an optional `statusPage` export in `src/theme.ts` (`@cloudhal/astro-renderer/status-page`), which falls back to the built-in page on a throw, a slow answer or an oversized document and never runs for `error`; `cloudhal dev` draws each state at `/__cloudhal/status/<state>`. The blog starter's routes use `statusPage`/`statusPlain` as their own fallback. **Behaviour change:** an invalid or expired preview link now answers 410 instead of silently showing the published page.
- Updated dependencies [471087a]
  - @cloudhal/api@0.6.4
  - @cloudhal/cloudflare@0.6.4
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

- 1dd79c2: Dependency updates from the November 2026 Dependabot sweep. `@cloudhal/astro-renderer`, `@cloudhal/cli` and `@cloudhal/cloudflare` use wrangler 4.152.0 (its `createTestHarness` runs Miniflare 5.20261019.2-beta, and `wrangler deploy` uploads source maps by default since 4.150). The Studio shipped in `@cloudhal/cli` is built with Tiptap 3.32.0 and `@codemirror/language` 6.13.1. The Rust crate validates with jsonschema 0.60.2, and the monorepo lints and formats with Biome 2.6.2 (Markdown and YAML formatting stay off).
- 7dddd88: `@cloudhal/astro-renderer`, `@cloudhal/cli` and `@cloudhal/cloudflare` use wrangler 4.158.0, and `@cloudhal/astro-renderer` uses `@astrojs/cloudflare` 14.4.4, which brings `@cloudflare/vite-plugin` 1.67 (its peer range is wrangler ^4.156.1, so the two move together). `@astrojs/cloudflare` 14.4 needs Astro 7.4, so projects move to Astro 7.4.7: the blog starter asks for it, and the `astro` peer range of `@cloudhal/astro-renderer` and `@cloudhal/cli` is now ^7.4.0 (was ^7.3.0). The blog starter asks for wrangler ^4.158.0.
- b347d4a: Self-hosting (#143): the official Docker image `ghcr.io/cloudhal-dev/cloudhal`, built from this release for linux/amd64 and linux/arm64 (tags `X.Y.Z`, `X.Y`, `latest`; `edge` nightly from `main`). One container runs `cloudhal studio` — Studio, the API and the MCP endpoint — with the project, its SQLite database and media on a `/data` volume; the first start on an empty volume scaffolds the project. `site-build` inside the container writes the public site as static HTML, which the compose file's optional Caddy serves with automatic TLS next to Studio. Guide: docs/guides/self-host.md.
- f6bb8cb: The Studio bundle shipped in `@cloudhal/cli` no longer contains seroval 1.6.8 (a transitive dependency of `@tanstack/react-router`), which GHSA-9wx9-5pv9-3349 and GHSA-f86p-h4j2-7qgj affect: the lockfile now resolves seroval 1.7.9 and seroval-plugins 1.7.8. In the same sweep the monorepo lockfiles move undici to 7.30.2 (an override for the 7.28.0 that Miniflare 4 pins; GHSA-2m5v-pch6-74hx, GHSA-4w7w-5xrc-9h26, GHSA-qrxm-fqhp-jwvm, GHSA-xjj6-f33q-929c, GHSA-rfgv-xxqx-mfg5, GHSA-w293-vg96-wgc3, GHSA-4cwx-7wf7-3272 and the medium/low undici 7.x advisories patched in 7.29.0 to 7.30.1) and 8.12.4 (the same advisories on the 8.x line, through astro's unifont), rustls to 0.23.46 (GHSA-c8m5-c952-6cm4, GHSA-h2v8-394m-p7vv, GHSA-w44r-93j7-qv28, GHSA-vp88-798v-h67f), and, found by `cargo audit`, rustls-webpki to 0.103.16 (RUSTSEC-2026-0382), webpki-root-certs to 1.0.11 (RUSTSEC-2026-0383) and tokio to 1.54.1 (RUSTSEC-2026-0386, unsoundness). undici and rustls are development-time dependencies of this repository only; no published package depends on them.
- 28e9406: Self-hosting (#143): `cloudhal studio` can be reached from beyond the machine it runs on. `--host <addr>` (or `CLOUDHAL_HOST`) is the address it listens on (default `127.0.0.1`; `0.0.0.0` in a container), `--base-url <url>` (or `CLOUDHAL_BASE_URL`) the public origin behind a reverse proxy — Better Auth's `baseURL` (its session cookies are `Secure` for https), a trusted origin for the API's CSRF check, and the URL the command prints — and `--behind-proxy` (or `CLOUDHAL_BEHIND_PROXY=1`) makes the server take each request's scheme and host from the proxy's `X-Forwarded-Proto` / `X-Forwarded-Host` (`serveNode`'s new `trustProxy`, with `forwardedUrl` / `forwardedRequest` in `@cloudhal/api/node`); without the flag those headers are ignored, as before. `--init-if-empty` (or `CLOUDHAL_INIT=<starter>`, with `--starter`, `--name` / `CLOUDHAL_SITE_NAME`) creates the project the way `cloudhal init` does when the folder has no `cloudhal.json`, so a container starts on an empty volume; a folder with other files is refused, as `init` refuses it. `studio()` returns the bound `port` next to `url`. `cloudhal dev --host` now also takes an address (`--host [<addr>]`; alone it still means every interface).
- Updated dependencies [1dd79c2]
- Updated dependencies [7dddd88]
- Updated dependencies [bf20e64]
- Updated dependencies [28e9406]
  - @cloudhal/cloudflare@0.6.3
  - @cloudhal/api@0.6.3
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
- 330b650: New `cloudhal export` (RFC-0039, #47) writes one site of the local project to a single `.cloudhal` file. The file is a gzipped tar holding the site's content graph (nodes, snapshots and the node bodies they reference, as NDJSON parts), its media files and its takedown ledger, with every file's SHA-256 listed in the manifest. The flags:
  
  - `--out <file>` names the file, and replaces a file already there once the new one is complete. By default the file is `<site-slug>-<YYYYMMDD>.cloudhal` in the current folder, dated by the newest timestamp among the rows it holds (deleting content alone does not move that date; the next edit or snapshot does). A file already at the default name is replaced only by the same archive; any other (a later edit the same day, other flags, a deletion) is left alone and the export asks for `--out`.
  - `--site <id>` exports another site listed in `cloudhal.json` `sites`. `--site`, `--no-media` and `--latest-only` are refused on every other command.
  - `--no-media` writes the graph only.
  - `--latest-only` keeps only the published and the latest snapshot, and only the media they and the current content need. It is refused while a field operation is unfinished (`cloudhal fields continue|revert`).
  
  A damaged or missing local media file stops the export (run `cloudhal media verify`); so do Ctrl-C and SIGTERM. Either way no file is written and an existing one is left as it was. Exporting an unchanged site again with the same CLI and Node version gives the same bytes. An archive never contains user accounts, sessions, roles, agent keys, comments, readers, analytics, the audit log, scheduled releases, automations, schedule runs, pending approvals, open edit suggestions, deployment secrets or webhook credentials, and the export prints this list. Its history does name who made each change (the user or agent of each snapshot, upload, block edit, review and takedown).
- 2c18a7c: New `cloudhal import <file> [--dry-run]` (RFC-0039, #47) reads a `.cloudhal` file written by `cloudhal export` into the local project, keeping the site's id.
  
  - It reads the file twice. First it verifies every file's size and SHA-256, every row and every node body (each must be the node its snapshot refs name), and checks the archive against the project. A damaged or edited file, invalid content, an archive of another site, a site whose nodes differ, or missing media is therefore refused before anything is written. Then it reads the file again, refusing it if it changed in between, copies the media the project lacks and imports the graph, keeping the archive's published snapshot as `cloudhal pull` does.
  - By default a bootstrap import. The archive's site must be `cloudhal.json`'s `siteId` or listed in `sites`, and the project must not hold it yet or hold exactly its nodes; missing snapshots, node bodies and media are added. A site whose nodes differ is refused; `--replace` replaces them (see its own note).
  - An archive written with `--no-media` imports only when the project already has its media.
  - Taken-down content stays down: the archive's takedowns are recorded and their bytes never written, a local copy of content the archive's ledger took down is deleted (the summary says how many), and an archive carrying content this project has taken down is refused.
  - `--dry-run` prints the manifest and what the import would add, change or remove (nodes by kind and title, snapshots, media to copy), writes nothing, and exits 1 when the import would be refused.
  - Ctrl-C and SIGTERM stop the import before the graph is written; media already copied stay in the blob store, unreferenced, and the next import reuses them. A storage failure while the graph is written says the import stopped partway; running it again completes it, search index included.
  - Opening an existing local store applies pending migrations, as every command does; a project without one gets none from a dry run or a refused import.
- 33ae911: `cloudhal import <file> --replace [--dry-run]` (RFC-0039 rollout step 4, #47) makes the local site's nodes the archive's, its published snapshot included, as `cloudhal pull --replace` does. `cloudhal push` still keeps a deployment's own published snapshot, so a local replace never moves production. Snapshots are only ever added.
  
  - When it changes a site the project already holds, the current graph is saved first as a snapshot labelled `before import <file>` and the result as `import <file>`; the summary prints `(undo: cloudhal import --revert <id>)`. A new or unchanged site gets no snapshot; a site the plan found unchanged is checked again just before the write, and refused if another process changed it meanwhile. A run that stopped after the first snapshot reuses it the next time.
  - The archive's nodes keep their revs, as with `pull --replace`. A Studio tab or agent still holding a node at the rev the archive gives it can save over it without a conflict, so the summary counts those nodes and says to reload open Studio tabs.
  - New `cloudhal import --revert <snapshot-id> [--dry-run]` brings the site back to a `before import` snapshot, its published snapshot included, saving the current graph first as `before revert import <file>`, so a revert can itself be reverted. Its revs only move forward: a node edited since comes back at the rev after its current one, so a stale editor gets a conflict. Studio's rollback only moves the published pointer to an earlier snapshot, which cannot undo a replace.
  - An archive of a site `cloudhal.json` does not list switches its `siteId`, and the old id's place in `sites`, to the archive's, editing only those values in the file (layout and other keys stay as written), once the import has landed. The old site stays in the local store, unlisted and untouched; writing the old id back by hand undoes the switch (`--revert` restores nodes only), and the summary names `cloudhal site delete` to remove the old site for good. A deployed project is warned that its deployment serves the old site, and that a deployment of the imported site is updated from the project that deployed it.
  - Refused before anything is written: open releases of the site (cancel them in Studio), an unfinished field operation, a hostname another local site serves (now a refusal `--dry-run` reports, for bootstrap imports too), and an archive site id `cloudhal.json` cannot name.
  - `--dry-run` shows the snapshots it would take, the published-snapshot change and the `cloudhal.json` change; it exits 0, or 1 when the import would be refused.
  - `--cancel-schedules` is now refused by every command but `cloudhal push`.
- 68cd5a1: Studio shows **Ended (collection rule)** beside the status of a published entry whose collection's expiry has passed (RFC-0042 §3.3, #113), in the collection list and in the entry editor's header. Until now such an entry looked plainly published while the site had already left it out of lists, or answered "not found". The badge explains itself on hover, from the keyboard and with a tap on touch screens. It names the date field, when the entry ended in the site's time zone, and what the site does: the page keeps its address but leaves lists, feeds, the sitemap and search, or the page answers "not found". Drafts, embargoed entries and entries whose own "Hide after" has passed get no badge (their own dates show in the editor's Schedule card). A translation reads its original's date only while the original is published, as the site does. The badge and its words load only for collections that have an expiry. Translations of the new words are AI drafts awaiting review.
- Updated dependencies [7223152]
- Updated dependencies [d91ef8f]
- Updated dependencies [970c8a1]
- Updated dependencies [df8695e]
- Updated dependencies [f73d05a]
- Updated dependencies [f73d05a]
- Updated dependencies [6cb7945]
- Updated dependencies [f669266]
- Updated dependencies [77fa9e5]
- Updated dependencies [786a455]
- Updated dependencies [8a30e30]
  - @cloudhal/core-ts@0.6.2
  - @cloudhal/api@0.6.2
  - @cloudhal/cloudflare@0.6.2
  - @cloudhal/schedules@0.6.2
  - @cloudhal/storage@0.6.2
  - @cloudhal/mcp-server@0.6.2
  - @cloudhal/analytics@0.6.2
  - @cloudhal/comments@0.6.2
  - @cloudhal/agent-runtime@0.6.2
  - @cloudhal/core-contracts@0.6.2

## 0.6.1

### Patch Changes

- 40dbfcb: Gaps an agent hit building a site through MCP:
  
  - **Section-only theme blocks in article bodies are refused.** A theme block type with `where: ["section"]` (say `link-cards`) has no component in an article, and drew "unknown component" there. `create_entry`/`update_entry` now refuse it inside a body ```` ```surface ```` fence (`invalid_surface`, with the component's path); primitives, built-in blocks and theme blocks that allow `body` stay. `get_catalog`'s "In article bodies" lists which blocks a body may use and which are page sections only.
  - **`list_entries` lists every collection by default**, not only `posts`: a site whose articles live in `blog` got `[]`. `where`/`orderBy` need the collection whose list fields they use; without one they are refused (`invalid_query` at `collection`) instead of ignored.
  - **`long-line` gives a text column one verdict.** It counted characters over a rounded line count, so how full a paragraph's last line was decided whether it passed, and identical paragraphs in one column disagreed. It now counts the characters on each rendered line, leaves each paragraph's last line out, and pools the paragraphs of one width and font: one example per column, with its width and how many paragraphs it holds.
  - **Blog starter:** a primary surface `Button` in an article body keeps its `on-brand` text; the body's link colour no longer applies to buttons (it failed contrast at 2.5:1 light, 1.3:1 dark).
- 4103a32: Studio on a playground (RFC-0036): the Build page no longer says "This deployment can't reach Workers AI". It says Build with AI is available in your own install, since the playground leaves AI out, and links to deploying Cloudhal. Translations of the new sentence are AI drafts awaiting review.
- 92c3867: Theme scripts work on deployed sites, and `render_page` says when they would not.
  
  - The `cloudhal()` integration no longer lets Astro inline a component's `<script>` (under 4 KB) into the page, where the Site Worker's `script-src 'self'` blocked it: script chunks always ship as files (`build.assetsInlineLimit`), other assets keep the project's own limit. A theme that set `vite.build.assetsInlineLimit` itself for this can drop it.
  - `cloudhal dev` sends the Site Worker's policy as `Content-Security-Policy-Report-Only` on pages without their own, so the browser console shows what a deploy would block without breaking Vite's dev client.
  - `render_page` and `cloudhal render` gain two checks: `surface-broken` (a body ```` ```surface ```` fence the preview cannot draw, or a component with an unknown block type or props that do not fit, named with the problem) and `script-blocked` (a script the page's CSP refused, inline or by URL; under `cloudhal dev`'s report-only policy, what a deploy would block).
- Updated dependencies [40dbfcb]
- Updated dependencies [028f396]
- Updated dependencies [92c3867]
  - @cloudhal/core-ts@0.6.1
  - @cloudhal/mcp-server@0.6.1
  - @cloudhal/api@0.6.1
  - @cloudhal/cloudflare@0.6.1
  - @cloudhal/comments@0.6.1
  - @cloudhal/agent-runtime@0.6.1
  - @cloudhal/analytics@0.6.1
  - @cloudhal/core-contracts@0.6.1
  - @cloudhal/schedules@0.6.1
  - @cloudhal/storage@0.6.1

## 0.6.0

### Minor Changes

- 5aced9a: Per-collection feeds (RFC-0042 step 6, ADR-0044). Each collection with a permalink prefix has an RSS feed at `<prefix>/rss.xml` (and `/<locale><prefix>/rss.xml` or the locale's domain): its newest listed entries, so expiry and time gates apply as in the site feed, with the same cache tag and edge-cache cap; `feed: false` answers 404. The `cloudhal()` integration serves it from a middleware on every target, only where the theme's own routes answered 404, so a theme's own route wins and old theme copies gain the feeds; static builds write them because `staticPaths().feeds` now lists every collection feed path for the starter's `[...path]/rss.xml` route. New theme API `collectionFeedLink(site, collection, origin, locale?)` (`./seo`, `./collection-feeds`) gives the `<link rel="alternate">`; the blog starter adds it on entry pages and on pages that list a collection. Previews now list `contentList` sections with `where`/`orderBy` through the same evaluator as the site (`renderSectionHtml`'s new optional `listing` argument, passed by `renderPagePreview`), so an entry without the field's value no longer shows under "upcoming". New guide: `docs/guides/structured-data.md`.
- 3e93878: Collections stage 3 in the renderer (RFC-0042 step 3, ADR-0044). A collection's `expiry` gives every entry a derived gate (`min(availability.until, field date + grace)`; a date ends at the next day's start in the site's zone), applied by both published sources at render time: `unlist` keeps the entry's page but leaves `entries()`, `allEntries()`, term filters and archives, related posts, feeds, the sitemap, `llms.txt` and search (search rows' `gateUntil`); `hide` answers 404 like an expired `availability`. The gate index adds every derived instant and every value instant of date/datetime list fields, so the edge cache expires there without a purge; previews ignore derived gates and say "Ended on …". New theme APIs: `GraphSource.queryEntries` and `queryEntries(source, q)` (`./queries`) list a collection by its list fields (`where`, `orderBy`, `sort`, `filter`, `limit`, `offset`, `includeExpired`) with one evaluator on live and snapshot sources; `contentListEntries`; `GraphSource.routableEntries` (entries with a public URL, unlisted included); `withStructuredData` and `entryStructuredData` (`./seo`) replace the generic `BlogPosting` with the collection's JSON-LD preset when the entry has every required value. `ContentList.astro` honours `where`/`orderBy`, also for theme copies that pass a source's list. `entryHead` is unchanged, so old themes keep today's output; the blog starter calls `withStructuredData` and `contentListEntries`. The site Worker's `GET /__cloudhal/features` answers `{ "gates": 2 }`, and writers (store, API, MCP, bundle import) refuse a new or changed `expiry` with `409 gates_unsupported` until it does (`GateSupport.enforced(siteId, version)`, `EXPIRY_GATES_VERSION`). A live entry whose published change adds a derived gate or moves it earlier is never low risk in `auto` mode (`expiringEntries`, auto-check code `expires`, for publishes and releases). Sites without the new settings render as before.
- 2e89658: Collections stage 3, step 5 (RFC-0042 §7 / ADR-0044): Studio.
  
  - **Collection settings** get three cards, each saved on its own: **Listing fields** (up to four fields, ordered; a field content lists still use names those pages), **Expiry** (a date or date-and-time field, "Leave lists" or "Hide the page" explained in words, a grace in minutes, and how many published entries are already past it; a site Worker that does not apply expiry yet says to deploy first) and **Structured data** (Event, Job posting, Product or Recipe; every property offers only the sources that fit it, required ones are marked, problems show while editing, and a chosen entry's JSON-LD is previewed with a link to Google's Rich Results Test).
  - **Create listing page** makes a draft page at the collection's address with a content list of it (upcoming first for a collection with a date listing field and an expiry) and opens it; when a page already lives there, the action opens that page.
  - **Collection lists** show listing fields as columns, filter by them and sort by number and date fields. Filters and sort live in the URL and ask the API by field, one page at a time.
  - **Page editor**: content list sections get conditions and an order by the collection's listing fields; refused conditions show on their row.
  - Words for `invalid_query`, `structured_data_invalid`, `invalid_expiry`, `list_field_in_use` and `gates_unsupported`, the `preview_structured_data` tool and the expiry auto-publish check. Translations are AI drafts awaiting review.
  - `@cloudhal/api`: new read-only `GET /api/sites/:siteId/entries/:entryId/structured-data` (`content:read`), the REST twin of MCP's `preview_structured_data`: the preset document an entry's page emits, its issues and the preset's warnings.

### Patch Changes

- Updated dependencies [321e8be]
- Updated dependencies [4f3f520]
- Updated dependencies [3e93878]
- Updated dependencies [90d0828]
- Updated dependencies [2e89658]
- Updated dependencies [84c6d94]
  - @cloudhal/core-contracts@0.6.0
  - @cloudhal/core-ts@0.6.0
  - @cloudhal/mcp-server@0.6.0
  - @cloudhal/cloudflare@0.6.0
  - @cloudhal/agent-runtime@0.6.0
  - @cloudhal/api@0.6.0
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
- 92d3362: Typed custom fields, step 6 (RFC-0041 §9 / ADR-0043): renderer and themes. Additive only: `entry.fields` still means exactly what is stored, and themes copied before this release build and render as before (a frozen 0.4.0 theme joins the compat test).
  
  - **`GraphSource.entryFields(entry, options?)`** on live and snapshot sources (and `entryFields(source, entry, options?)` from `@cloudhal/astro-renderer/fields` for any source): an entry's typed fields as a theme draws them, by key in definition order. Values are resolved by the language rules (a translation's empty localized field reads the original's, `fromOriginal`; non-localized fields come from the translation group's original; language editions own their values), labelled in the page's language and made safe: rich text as HTML from the article body's markdown pipeline (raw HTML escaped, `safeHref` on links), URLs through `safeHref` (dropped when unsafe), images as `<img>` attributes with the asset's alt in the page's language, everything else as formatted text. Also `renderFields`, `hasShownFields`, and `resolveFields`, `formatFieldValue`, `fieldLabel`, `fieldHelp`, `optionLabel` re-exported.
  - **`formatFieldValue(value, def, { locale, defaultLocale?, timeZone?, words? })`** in `@cloudhal/core-ts/fields`: a value as plain text with `Intl` (numbers, dates that never shift a day, instants in their own zone, option labels as a list, yes/no words).
  - **`EntryFields.astro`** in `@cloudhal/astro-renderer/components`: a plain, unstyled `<dl class="ch-fields">` of the fields that have a value, with `data-field` / `data-type` hooks for themes; nothing at all when none has one.
  - **Blog starter:** articles of collections with fields show a "Details" list under the cover (English, Turkish and Japanese words). Entries of collections without definitions render byte for byte as before.
  - New guide: `docs/guides/fields.md` (defining fields in Studio, MCP, the API and the CLI; operations; languages; theme API; security).
- 05274d3: Typed custom fields, step 5 (RFC-0041 §7 / ADR-0043): Studio.
  
  - **Entry editor › Fields:** collections with field definitions get a "Fields" card in the entry editor (loaded only for them), one control per type — text, rich text (the body editor), number, yes/no, date, date and time in its own zone, link, image (the media picker) and choice (one or several). Labels and help follow the Studio language, required fields say "Needed to publish", and the API's issues show on their field. On a translation, shared (non-localized) fields are read-only with the original's value and a link to it; empty per-language fields show the original's value as their placeholder. Values save with the entry.
  - **Collection settings › Fields:** a builder to add fields (the key follows the label until saved), reorder them and edit labels, help, limits and options, saved together. Renaming, changing a type or the languages of a saved field, and removing one open a dialog that runs the dry run first (entries changed, values moved, converted or cleared, per language, examples, a note about themes), needs confirmation — and an explicit opt-in to clear values that cannot be converted — then runs the operation to the end and offers Revert. A running operation shows its progress and can be continued. Only people who may change site settings edit fields; others see them read-only.
  - Activity and Approvals name the collection and field tools, field operations that convert or remove values ask for confirmation before approval, and every field error code reads as a sentence in the Studio language. New words live in a lazy `fields` namespace (drafts in every language, awaiting review).

### Patch Changes

- 0ba1e01: Studio (RFC-0040 §4): a collection's settings get a Comments section (saved in the site's comment settings), the site overview lists recent content across every collection, and entries open at `/sites/<id>/collections/<collection>/<entry>` — the old `/articles/<entry>` links redirect there. The command palette goes to each collection.
- Updated dependencies [672b993]
- Updated dependencies [9d04a37]
- Updated dependencies [cc263c3]
- Updated dependencies [92d3362]
- Updated dependencies [bd5af88]
  - @cloudhal/core-contracts@0.5.0
  - @cloudhal/core-ts@0.5.0
  - @cloudhal/mcp-server@0.5.0
  - @cloudhal/api@0.5.0
  - @cloudhal/agent-runtime@0.5.0
  - @cloudhal/analytics@0.5.0
  - @cloudhal/comments@0.5.0
  - @cloudhal/schedules@0.5.0
  - @cloudhal/storage@0.5.0
  - @cloudhal/cloudflare@0.5.0

## 0.4.0

### Minor Changes

- 7f88a5a: Studio: first-class collections (RFC-0040 step 3).
  - **Sidebar:** lists every collection of the site, declared ones and those that agents or imports filled. Each shows its name in Studio's language, its icon and its entry count, followed by **Collections**.
  - **Collections screen:** shows each collection's address, entry count and whether it is named. It has a **New collection** dialog with plural and singular name, key, icon and address, and the API checks the address for overlaps.
  - **Collection list:** each collection gets the Articles list (`/collections/<key>`, where `/articles` now redirects). Category and tag columns and filters appear only where those taxonomies apply.
  - **Collection settings:** names in every site language, icon, RSS feed, sitemap, default order, and which categories and tags apply.
  - **Editor:** its breadcrumb leads back to the entry's own collection.
  - **Elsewhere:** the comments queue, the language review options and the taxonomy dialog cover every collection.
  - **Translations:** new strings in all 19 languages; every language except English is an AI draft awaiting review.

### Patch Changes

- f755ce6: `render_page` on Node: a Chrome that hangs or crashes on a cold start is launched once more with a fresh profile instead of failing the render.
- f9062ce: Studio loads about 32 kB (gzip) less before the first screen: the notification panel's items, the agent-mode and elevation views and the taxonomy helpers now load when they are needed.
- Updated dependencies [18a3960]
- Updated dependencies [c287a09]
- Updated dependencies [3c4453e]
  - @cloudhal/mcp-server@0.4.0
  - @cloudhal/core-contracts@0.4.0
  - @cloudhal/core-ts@0.4.0
  - @cloudhal/api@0.4.0
  - @cloudhal/cloudflare@0.4.0
  - @cloudhal/agent-runtime@0.4.0
  - @cloudhal/analytics@0.4.0
  - @cloudhal/comments@0.4.0
  - @cloudhal/schedules@0.4.0
  - @cloudhal/storage@0.4.0

## 0.3.13

### Patch Changes

- 6a39c6d: Fix: sites whose theme was copied from the starter before 0.3.11 rendered empty pages (200 with no body). Their `EntryList` calls the renderer's old one-argument `entryPath(entry)` (and `.map(entryPath)`), which became `entryPath(site, entry)` in 0.3.11. `entryPath` accepts the old call again (deprecated; it ignores collection permalinks — pass the site to get them).
- Updated dependencies [6a39c6d]
  - @cloudhal/core-ts@0.3.13
  - @cloudhal/api@0.3.13
  - @cloudhal/cloudflare@0.3.13
  - @cloudhal/comments@0.3.13
  - @cloudhal/mcp-server@0.3.13
  - @cloudhal/agent-runtime@0.3.13
  - @cloudhal/analytics@0.3.13
  - @cloudhal/core-contracts@0.3.13
  - @cloudhal/schedules@0.3.13
  - @cloudhal/storage@0.3.13

## 0.3.12

### Patch Changes

- c2b3f2e: Studio links to the live site: a "View site" button in the top bar (also in the site switcher and the ⌘K palette), "Live at" and "Last published" on the overview, "View live" and "Copy link" on published pages and articles, and the full address under the slug and path fields ("Live at" when the live snapshot serves it, "Will be at" until then). After a site publish the toast offers "View site" and "Copy link", as do rollback and approval toasts. Marking a page or article published now says it goes live with the next site publish, with a "Publish site" action, instead of "Page published".
- bc096b2: Studio shows changes that are not live yet: a badge beside Publish with the count ("2 changes", or "Not published" before the first publish) and a tooltip by kind ("3 changes aren't live yet · 2 articles and 1 page"). It comes from the new `GET /api/sites/:siteId/pending` (`site:read`): counts of what a publish would add, change and remove, by kind; adding or removing a page counts once. Studio refreshes it after every write to the site, on window focus and every 30 s.
- Updated dependencies [84d1fc3]
- Updated dependencies [bc096b2]
  - @cloudhal/core-ts@0.3.12
  - @cloudhal/api@0.3.12
  - @cloudhal/cloudflare@0.3.12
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
- 2d0a257: Collection permalinks, step 2 (RFC-0038 §3–§4): changing a collection's permalink in a site update adds a prefix redirect from the old URL prefix to the new one, in every locale and in the same batch as the site update. A template may not overlap another collection, a taxonomy archive, a page or a reserved path (`path_conflict`/`reserved_path`), and pages and archives may not be created inside a configured prefix. The search index rewrites entry links on the next publish.
- 4cd475d: Collection permalinks, step 3 (RFC-0038 §5): Studio's Site settings has a Collections section, one row per collection with the URL prefix before `/{slug}` and a real entry's address; saving goes through the site update, which writes the permanent redirect, and a path conflict shows on the row. The new MCP tool `set_collection_permalink` (`site:write`) moves a collection's URLs and always waits for a person, in every mode, with a prompt listing the old and new template, example entries' old and new URLs and the redirect; `dryRun: true` returns that plan without changing anything, and overlaps are refused before anyone is asked. `get_site` documents `collections`. `SiteGraphStore.updateSite(site, { dryRun: true })` runs every check without writing. A menu item for a collection links to a published page at the collection's permalink prefix when there is one, before the page that lists the collection. The blog starter's README describes collection permalinks. Only someone who may change site settings (`site:settings`) approves it: tool policies take a new `approverScopes`.
- 1d7998a: Studio's images load faster and stop re-downloading. Preview URLs carry the file's hash (`?v=`), so the browser keeps them for a day; without it the content route answers `private, no-cache` and a 304 through the ETag, instead of `no-store`. While an image loads, its tile shows the image's own colour and small blurred preview (computed at upload) instead of a spinner.
- bb15690: Studio switches screens faster: the signed-in session is kept between navigations (asked again after five minutes, on sign-out, on revoking sessions and on any 401) instead of being checked with the server on every click, and the pending screen shows after 150 ms instead of the router's one second, so a short wait no longer looks frozen.
- Updated dependencies [25b002c]
- Updated dependencies [55deb41]
- Updated dependencies [2d0a257]
- Updated dependencies [4cd475d]
- Updated dependencies [1d7998a]
  - @cloudhal/api@0.3.11
  - @cloudhal/cloudflare@0.3.11
  - @cloudhal/core-contracts@0.3.11
  - @cloudhal/core-ts@0.3.11
  - @cloudhal/mcp-server@0.3.11
  - @cloudhal/agent-runtime@0.3.11
  - @cloudhal/analytics@0.3.11
  - @cloudhal/comments@0.3.11
  - @cloudhal/schedules@0.3.11
  - @cloudhal/storage@0.3.11

## 0.3.10

### Patch Changes

- 46f59d5: The site Worker's responses carry `Vary: Host`, and redirect-host 301s never enter the edge cache (#62). Workers Cache keys by path, not hostname, so before this every host routed to one site Worker shared a cache entry per path: a `--redirect` host's 301 could be served on the site's own domain (a redirect loop), and the sites of a multi-site Worker could serve each other's cached pages.
- c2cd92e: `cloudhal deploy` retries its post-deploy calls (push check, primary domain) for up to 90 seconds while they get 401: a Workers Builds deploy makes a new deployment token, and the edge can answer from the previous admin Worker version for a few seconds. Such a build used to fail after both Workers had deployed.
- @cloudhal/api@0.3.10
  - @cloudhal/cloudflare@0.3.10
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

- 348a00a: `cloudhal domain set <host> --redirect www.<host>`: hosts that answer with a 301 to the site's domain (path and query kept), routed to the site Worker as Custom Domains on the next deploy (#49). `cloudhal domain remove redirects` drops them.
- 304246e: `cloudhal domain set <host>` also makes the host the local site's primary domain, so canonical links, the sitemap and feeds use it before the first deploy (#48).
- 6f002de: `cloudhal snapshot --publish` makes no new snapshot when nothing changed since the live one; it says "nothing changed since <snapshot>" instead (#51).
- @cloudhal/api@0.3.9
  - @cloudhal/cloudflare@0.3.9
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

- f646b76: Blog starter: pages send their type pairing's font preloads as a `Link` header too, so a Cloudflare zone with Early Hints on starts loading the fonts with a 103 before the page arrives.
- da8fe6f: Blog starter: no more text jumping when the web fonts load. Font files move to `/fonts/v1/` and are cached for a year (`public/_headers`), so reloads draw text in its font from the first paint, and each web font gets a metric-matched fallback face (`font-fallbacks.css`), so a first visit swaps fonts without moving the text.
- da8fe6f: `render_page` and `cloudhal render` gain a `font-fallback` check: text set in a web font with no metric-matched fallback after it in its stack, which moves when the font loads.
- Updated dependencies [da8fe6f]
  - @cloudhal/mcp-server@0.3.8
  - @cloudhal/api@0.3.8
  - @cloudhal/cloudflare@0.3.8
  - @cloudhal/agent-runtime@0.3.8
  - @cloudhal/analytics@0.3.8
  - @cloudhal/comments@0.3.8
  - @cloudhal/core-contracts@0.3.8
  - @cloudhal/core-ts@0.3.8
  - @cloudhal/schedules@0.3.8
  - @cloudhal/storage@0.3.8

## 0.3.7

### Patch Changes

- 0d6b49d: `cloudhal deploy` no longer fails with "Invalid URL" after deploying a site with a custom domain from a fresh checkout (Workers Builds): wrangler lists the domain as `example.com (custom domain)`, and the note is now dropped before the address is used.
- @cloudhal/agent-runtime@0.3.7
  - @cloudhal/analytics@0.3.7
  - @cloudhal/api@0.3.7
  - @cloudhal/cloudflare@0.3.7
  - @cloudhal/comments@0.3.7
  - @cloudhal/core-contracts@0.3.7
  - @cloudhal/core-ts@0.3.7
  - @cloudhal/mcp-server@0.3.7
  - @cloudhal/schedules@0.3.7
  - @cloudhal/storage@0.3.7

## 0.3.6

### Patch Changes

- 950fb3d: Studio has a favicon: the Cloudhal mark.
- @cloudhal/agent-runtime@0.3.6
  - @cloudhal/analytics@0.3.6
  - @cloudhal/api@0.3.6
  - @cloudhal/cloudflare@0.3.6
  - @cloudhal/comments@0.3.6
  - @cloudhal/core-contracts@0.3.6
  - @cloudhal/core-ts@0.3.6
  - @cloudhal/mcp-server@0.3.6
  - @cloudhal/schedules@0.3.6
  - @cloudhal/storage@0.3.6

## 0.3.5

### Patch Changes

- 0a6ac44: Cloudhal packages are now published from GitHub Actions with npm trusted publishing and provenance: each version on npm links to the commit and workflow run that built it, and `npm audit signatures` verifies it.
- @cloudhal/agent-runtime@0.3.5
  - @cloudhal/analytics@0.3.5
  - @cloudhal/api@0.3.5
  - @cloudhal/cloudflare@0.3.5
  - @cloudhal/comments@0.3.5
  - @cloudhal/core-contracts@0.3.5
  - @cloudhal/core-ts@0.3.5
  - @cloudhal/mcp-server@0.3.5
  - @cloudhal/schedules@0.3.5
  - @cloudhal/storage@0.3.5

## 0.3.4

### Patch Changes

- 94ca22c: New projects exempt `@cloudhal/*` and `create-cloudhal` from pnpm's `minimumReleaseAge` in their `pnpm-workspace.yaml`, so pnpm installs a Cloudhal release on the day it ships instead of refusing it for a day.
- Updated dependencies [d6427d5]
- Updated dependencies [aae143f]
  - @cloudhal/api@0.3.4
  - @cloudhal/mcp-server@0.3.4
  - @cloudhal/cloudflare@0.3.4
  - @cloudhal/agent-runtime@0.3.4
  - @cloudhal/analytics@0.3.4
  - @cloudhal/comments@0.3.4
  - @cloudhal/core-contracts@0.3.4
  - @cloudhal/core-ts@0.3.4
  - @cloudhal/schedules@0.3.4
  - @cloudhal/storage@0.3.4

## 0.3.3

### Patch Changes

- 54a524c: A `CLOUDHAL_DEPLOY_TOKEN` shorter than 32 characters no longer makes every `/api` request fail with 500. Only `/api/admin` is disabled (503 `deploy_token_invalid`): the error is logged once, `/api/health` reports `problems: ["deploy_token_invalid"]`, and sign-in and Studio keep working. The Workers Builds setup steps and the Deploy button guide now say not to edit `CLOUDHAL_DEPLOY_TOKEN`, because every build replaces it.
- Updated dependencies [54a524c]
  - @cloudhal/api@0.3.3
  - @cloudhal/cloudflare@0.3.3
  - @cloudhal/agent-runtime@0.3.3
  - @cloudhal/analytics@0.3.3
  - @cloudhal/comments@0.3.3
  - @cloudhal/core-contracts@0.3.3
  - @cloudhal/core-ts@0.3.3
  - @cloudhal/mcp-server@0.3.3
  - @cloudhal/schedules@0.3.3
  - @cloudhal/storage@0.3.3

## 0.3.2

### Patch Changes

- b2dfe81: The Deploy to Cloudflare button deploys the admin Worker under its own name. Workers Builds sets `WRANGLER_CI_OVERRIDE_NAME` to the Worker a build is connected to, and wrangler then deploys every config under that name, so the admin Worker overwrote the site Worker (the site's address served Studio). `cloudhal deploy` no longer passes `WRANGLER_CI_OVERRIDE_NAME` or `WRANGLER_CI_MATCH_TAG` to wrangler; it names each Worker itself.
- @cloudhal/agent-runtime@0.3.2
  - @cloudhal/analytics@0.3.2
  - @cloudhal/api@0.3.2
  - @cloudhal/cloudflare@0.3.2
  - @cloudhal/comments@0.3.2
  - @cloudhal/core-contracts@0.3.2
  - @cloudhal/core-ts@0.3.2
  - @cloudhal/mcp-server@0.3.2
  - @cloudhal/schedules@0.3.2
  - @cloudhal/storage@0.3.2

## 0.3.1

### Patch Changes

- 4a46df0: The CLI ships a freshly built Studio: 0.3.0 shipped one built before Studio's playground mode, so a playground opened at the sign-in page. On a playground, Studio's site sidebar also leaves out Analytics, Activity, Approvals, Agents and Schedules, and a `403 playground` answer reads as a feature that is off (no retries, no error states). `FetcherBlobStore` with `keys` never fetches another key: a static-assets binding with SPA fallback answers 200 for missing files.
- Updated dependencies [4a46df0]
  - @cloudhal/storage@0.3.1
  - @cloudhal/agent-runtime@0.3.1
  - @cloudhal/analytics@0.3.1
  - @cloudhal/api@0.3.1
  - @cloudhal/cloudflare@0.3.1
  - @cloudhal/comments@0.3.1
  - @cloudhal/core-ts@0.3.1
  - @cloudhal/mcp-server@0.3.1
  - @cloudhal/schedules@0.3.1
  - @cloudhal/core-contracts@0.3.1

## 0.3.0

### Minor Changes

- 346781b: Playground mode (RFC-0036): `createApi({ playground: { info } })` answers every request as the fixed `PLAYGROUND_PRINCIPAL` (an Editor with site settings and nothing installation-wide or upload-related), refuses blocked routes with `403 {error: "playground"}` through the pure `isBlockedInPlayground(method, path)` guard (also exported for the playground Worker), limits request bodies, and reports `features.playground` in `/api/instance`. Every declared route is either blocked or allowed, and a route on neither list is refused. Studio shows a session bar (time left, Reset, Deploy to Cloudflare) and leaves out team, agent and account screens on a playground.

### Patch Changes

- Updated dependencies [346781b]
- Updated dependencies [a28c22e]
- Updated dependencies [c70d3fa]
  - @cloudhal/api@0.3.0
  - @cloudhal/cloudflare@0.3.0
  - @cloudhal/storage@0.3.0
  - @cloudhal/mcp-server@0.3.0
  - @cloudhal/agent-runtime@0.3.0
  - @cloudhal/analytics@0.3.0
  - @cloudhal/comments@0.3.0
  - @cloudhal/core-ts@0.3.0
  - @cloudhal/schedules@0.3.0
  - @cloudhal/core-contracts@0.3.0

## 0.2.0

### Minor Changes

- 6612f2c: `cloudhal deploy` runs in Cloudflare Workers Builds (`WORKERS_CI=1`), so a Deploy to Cloudflare button can set up a whole installation (docs/guides/deploy-button.md). Names come from the committed `wrangler.jsonc`, and a database id there is used without any D1 call. The starter site is seeded under `cloudhal.json`'s `siteId` when the checkout has none. Secrets stay on the Workers: only missing ones are generated, and the deployment token is new on every build. The setup link is never printed; the first build explains how the owner sets their own setup token. `seedStarterSite` takes an optional `siteId`.

### Patch Changes

- 01e3ccd: `cloudhal render` and the MCP `render_page` tool give a local Chrome 30 seconds to start instead of 10. A cold start on a busy machine or CI runner could exceed 10 seconds and fail with "Chrome did not start".
- Updated dependencies [6612f2c]
- Updated dependencies [82fa917]
- Updated dependencies [e4b1c83]
  - @cloudhal/core-ts@0.2.0
  - @cloudhal/mcp-server@0.2.0
  - @cloudhal/api@0.2.0
  - @cloudhal/cloudflare@0.2.0
  - @cloudhal/comments@0.2.0
  - @cloudhal/agent-runtime@0.2.0
  - @cloudhal/analytics@0.2.0
  - @cloudhal/core-contracts@0.2.0
  - @cloudhal/schedules@0.2.0
  - @cloudhal/storage@0.2.0

## 0.1.1

### Patch Changes

- Updated dependencies
  - @cloudhal/api@0.1.1
  - @cloudhal/cloudflare@0.1.1
  - @cloudhal/agent-runtime@0.1.1
  - @cloudhal/analytics@0.1.1
  - @cloudhal/comments@0.1.1
  - @cloudhal/core-contracts@0.1.1
  - @cloudhal/core-ts@0.1.1
  - @cloudhal/mcp-server@0.1.1
  - @cloudhal/schedules@0.1.1
  - @cloudhal/storage@0.1.1

## 0.1.0

Initial public release. See the [README](https://github.com/cloudhal-dev/cloudhal#readme) and the [docs](https://github.com/cloudhal-dev/cloudhal/tree/main/docs).
