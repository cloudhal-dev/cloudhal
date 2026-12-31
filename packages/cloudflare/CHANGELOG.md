# @cloudhal/cloudflare

## 0.21.1

### Patch Changes

- Updated dependencies [780fd09]
  - @cloudhal/api@0.21.1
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

### Patch Changes

- Updated dependencies [ceb3798]
- Updated dependencies [62fe0b4]
  - @cloudhal/api@0.21.0
  - @cloudhal/storage@0.21.0
  - @cloudhal/core-ts@0.21.0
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

### Patch Changes

- Updated dependencies [b8a2a91]
- Updated dependencies [68dae03]
- Updated dependencies [5acf666]
- Updated dependencies [7914191]
  - @cloudhal/storage@0.20.0
  - @cloudhal/core-ts@0.20.0
  - @cloudhal/mcp-server@0.20.0
  - @cloudhal/api@0.20.0
  - @cloudhal/agent-runtime@0.20.0
  - @cloudhal/analytics@0.20.0
  - @cloudhal/comments@0.20.0
  - @cloudhal/forms@0.20.0
  - @cloudhal/schedules@0.20.0
  - @cloudhal/core-contracts@0.20.0

## 0.19.0

### Minor Changes

- 7c40a2d: **Experimental, off by default:** with `CLOUDHAL_DIRTY_SET=on`, the snapshot after an agent's save is made from the content that changed, instead of reading every node of the site (RFC-0059 phase D, #944). The snapshots are the same, and on a large site a save reads far fewer rows. Publishes and a person's own snapshots still read everything, and so does any save where the newest snapshot cannot be trusted to be complete, such as the hour after a deploy.
  
  - Set it on the admin Worker, in the self-host image's `.env`, or in the environment of `cloudhal studio`, `dev` and `mcp`. It can be turned on and off at any time. The self-host image refuses to start with a value other than `on` or `off`.
  - `GET /api/metrics` has `cloudhal_snapshot_reads_total`, which counts snapshots by how they read the site.
  - `SiteGraphStore` has the option `dirtySet`, and `recordOwn`, which makes a snapshot of its own row and answers a header without `nodes`.
- 49c355e: Opt-in snapshot squash (RFC-0059 §4.4, #677): `Site.history.squash` (`{ "after": "P30D" }`, off by default) folds the automatic snapshots of an agent's session or run into its last one once they are older than `after`. Folded snapshots keep their header, with `squashedInto`; snapshots that were published, named, or taken by a person, and any an approval or a release names, are never folded. Only a person with `site:settings` can set it: MCP tools, imports and pushes leave a site's own setting alone. The `snapshots.squash` job runs on the admin Worker, on self-host and in `cloudhal studio`. Migration `0053_snapshot_squash`. Snapshots from before this version are never folded, because nothing recorded whether they had been live.
  
  A folded snapshot is still listed, with `squashedInto`. Whatever needs its content (publish, diff, refs, a preview link, MCP's `diff_snapshots` and `diff_node`) answers `snapshot_squashed` (409) and names the snapshot it went into. A rollback to one does too, until the call confirms that id: `{ "confirmSquashedInto": "snap_…" }` on `POST …/snapshots/:id/rollback`, or the same input on MCP's `rollback` (refused for a snapshot that was not folded). Exports leave folded snapshots out, in both bundle formats, and keep the parent chain whole.

### Patch Changes

- 05966d9: The hourly comments job no longer loads the body of every entry (#923), on the admin Worker and in `cloudhal studio`, `dev` and `mcp`. It asks the database which commented entries are gone, and reads the collection and publication date of the published entries, 2,000 at a time. On a generated site of 3,600 entries with 10 KB bodies its answers went from 40 MB to 0.3 MB. What it deletes and purges does not change.
- 19e1bb5: Cloudhal now follows D1's current limits (#907): 1,000 queries per Worker invocation on Workers Free, a `batch()` counted as one, and no query result over 50 MB.
  
  - **Large sites publish and list again.** Publishing, a first snapshot, and every list of a site's pages, entries or terms read node bodies 500 at a time. They were one query, which D1 ends once its result passes 50 MB (about 1,000 long posts in three locales). A site of up to 500 nodes still takes one query. A commenter's own export reads 1,000 comments at a time.
  - **`cloudhal blocks rename --remote` no longer runs out of calls on Workers Free.** One request writes at most 80 nodes. The 200 it allowed made about 1,800 calls to D1 and R2, past the 1,000 a Free request has, so a larger rename stopped with an error part-way.
  - **`cloudhal gc --move-bodies --remote` on Workers Free copies 40 bodies a request instead of 13,** so a pass takes a third of the requests and of the D1 rows read.
  
  The Free tick (40 statements, one release), the sweep, the comment export pages and the bulk actions keep their sizes. They bound the CPU time and the rows written, not D1's queries.
- b202344: Mail from a sender without a name arrives on Cloudflare again (#957). Email Service refuses an address object that has no name, so reader form posts to a mailbox and newsletter confirmations were never sent there, and Studio's invites and reset links were not when `mail.fromName` was unset. The address is now passed as plain text. Self-host (SMTP) was not affected.
- e6ecdaa: A member who signs in with a passkey can turn their password off (RFC-0060 phase 5, server half, #947).
  
  - `DELETE /api/account/password` needs a passkey sign-in from the last 15 minutes, and two passkeys that work on this Studio's host or one synced one. The Owner also needs a mail sender or another Administrator.
  - An account always keeps a way back. The last passkey of an account without a password can't be removed. An Administrator who removes such a member's passkeys gets a one-time reset link in the same answer. The last Administrator can't be removed or demoted while an Owner without a password depends on them.
  - An Owner without a password transfers ownership after a passkey sign-in. A former member without one sets a password from an invite that was mailed to them or issued by an Administrator.
  - `/api/instance` and the members list tell Administrators and the Owner which accounts have no password and which of them can't sign in. `cloudhal deploy`, `cloudhal doctor --remote`, `cloudhal studio` and the self-host start warn before or when a setting locks such accounts out.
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

## 0.18.0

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
  - @cloudhal/api@0.18.0
  - @cloudhal/comments@0.18.0
  - @cloudhal/forms@0.18.0
  - @cloudhal/mcp-server@0.18.0
  - @cloudhal/agent-runtime@0.18.0
  - @cloudhal/analytics@0.18.0
  - @cloudhal/core-contracts@0.18.0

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
  - @cloudhal/storage@0.17.0
  - @cloudhal/mcp-server@0.17.0
  - @cloudhal/analytics@0.17.0
  - @cloudhal/comments@0.17.0
  - @cloudhal/forms@0.17.0
  - @cloudhal/schedules@0.17.0

## 0.16.0

### Minor Changes

- 568aa3c: Media roots from snapshot buckets (RFC-0059 §4.2, phase 3a-A, #763).
  
  - **Storage:** migration `0046_bucket_blobs` adds `bucket_blobs (site_id, bucket_hash, asset_id, sha256)`, `snapshot_buckets.blobs` (NULL until a record's rows are recorded) and two partial indexes, on SQLite, D1 and Durable Object SQLite.
  - **Core:** every snapshot writes the `bucket_blobs` rows of the bucket records it adds, in its own batch, from the asset bodies it already reads. Release apply takes them from the pinned items' blobs and copies unchanged assets' rows from the base bucket by asset id. `backfillBucketBlobs` records the rest (buckets from before the migration, imports, the tree backfill), budgeted and resumable. `collectMediaGarbage` moves to `media-gc.ts` (same API) and also keeps blobs named by `bucket_blobs` or pinned by a release that can still publish: a draft or scheduled release no longer loses a pinned asset's bytes after its node is deleted. Site deletion removes the rows. `snapshot_blobs` is still written.
  - **Cloudflare:** the admin Worker's `snapshots.blobs` system job, every five minutes at :x4 and :x9. On Workers Free it looks at up to 100 records within 12 statements; on Paid, up to 2,000. Self-host runs it on workerd's cron.
  - **CLI:** `cloudhal studio` runs the backfill once at start, after the tree backfill.
- 3456f87: The admin Worker can pin its public origin with `CLOUDHAL_BASE_URL` (#750), the name self-host and `cloudhal studio` already use. When it is set, Better Auth's `baseURL`, the MCP OAuth issuer, the links Studio mails or hands out (password resets, invites) and agents' upload links (RFC-0048) all use it, whatever `Host` a request carries, and the API trusts it as Studio's origin. A malformed value is refused rather than ignored. Without it nothing changes: each request's own origin is used, as on Cloudflare, where that is the routed domain.
  
  Self-host (`cloudhal selfhost`) now hands `CLOUDHAL_BASE_URL` to the admin Worker as a text binding when it is set; before, the admin Worker never saw it and took its origin from each request. Anyone who could reach the published port could then send a forged `Host` and get a password reset mailed with a link to their own site, the token in it. `CLOUDHAL_BASE_URL` must now be an http or https origin without a path (a trailing slash is dropped), and `start` notes when it is unset. Durable Object keys and every other line of the generated config are unchanged.

### Patch Changes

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
- Updated dependencies [b5d00ff]
- Updated dependencies [4f9e1dc]
- Updated dependencies [3229fd7]
- Updated dependencies [12b6d85]
- Updated dependencies [9089594]
- Updated dependencies [eb54d35]
- Updated dependencies [8caf1b9]
- Updated dependencies [2321644]
  - @cloudhal/core-ts@0.16.0
  - @cloudhal/api@0.16.0
  - @cloudhal/storage@0.16.0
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

### Patch Changes

- ad4e395: RFC-0058 (#627): a page room tells its people when it files a page proposal. `LiveNotice` gains `proposal_filed {proposalId, by}`, and the `notice` frame gains an optional `proposalId`. Both are additive. When a room files an agent's `patch_draft` as a page proposal, or adds it to the run's branch on the page, the room's next batch carries the notice to everyone in the room, on Node and on workerd. Listeners never hear it, and the agent still gets `downgraded_to_proposal` in its reply. `@cloudhal/mcp-server/live-room` exports `roomFrames`, the batch's frames from the room's writes, which both runtimes now send, and `proposalFrames`. Studio's page editor asks for the page's proposals again as soon as the notice arrives. Its poll is now a 60 s fallback instead of 20 s.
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
  - @cloudhal/core-contracts@0.15.0
  - @cloudhal/storage@0.15.0
  - @cloudhal/comments@0.15.0
  - @cloudhal/forms@0.15.0
  - @cloudhal/agent-runtime@0.15.0
  - @cloudhal/analytics@0.15.0
  - @cloudhal/schedules@0.15.0

## 0.14.0

### Minor Changes

- 1c8f1bc: Reader forms on a deployment (RFC-0057 P7d-3). The admin Worker serves the form settings (`adminForms`), sealing the Turnstile and webhook signing secrets with `CLOUDHAL_FORMS_KEY`. A settings change that alters how Forms draw (`enabled`, `protection`, the Turnstile site key, `allowWithoutScript`) purges the site and the audit row records the purge. `cloudhal deploy` generates `CLOUDHAL_FORMS_KEY` for both Workers (attached site Workers share it), self-host takes it as an optional secret (`selfhost secrets` generates it), and the release manifest's `SecretName` gains it: verifiers before this version refuse newer manifests (RFC-0046 amendment).
- afd35f6: Reader forms on self-host and key rotation (#546). The self-host image mails mailbox destinations through its SMTP sender (`FORMS_EMAIL`, optionally locked with `CLOUDHAL_FORMS_MAIL_TO`; newsletter confirmations with `CLOUDHAL_FORMS_NEWSLETTER=true`), and the SMTP client now writes `Reply-To` and attachments (`multipart/mixed`). `CLOUDHAL_FORMS_KEY` can be rotated: set the old key as `CLOUDHAL_FORMS_KEY_PREVIOUS` and raise `CLOUDHAL_FORMS_KEY_VERSION`; open challenges and confirmation links keep working, and stored secrets are sealed again under the new key (`SqlFormStore.resealSecrets`, the admin Worker's hourly `forms.reseal` job, `cloudhal studio` on start). See docs/guides/forms.md.
- 5430712: **Send a test** for reader form destinations (RFC-0057 §7). `POST /api/sites/:siteId/forms/test` delivers a sample document (`sampleFormDocument`, sample values only) to every destination, or to one `{destinationId}`, with `Cloudhal-Test: 1`, and answers each destination's code and status. It is person-only (`site:settings`), and the audit row holds destination ids and codes. The admin Worker and `cloudhal studio` send webhooks; a destination whose transport the server lacks (mail, service bindings) answers `no_transport`.
- 5223f99: Derived agent presence, session runs and `get_activity` (RFC-0058 phase A6, #572).
  - Every MCP tool call that names a node touches that node's live room after the policy decision, allowed or refused, within a 250 ms fire-and-forget budget. Reads are coalesced to one touch per agent, node and run every 10 s (in isolate memory); writes always touch. The activity comes from `activityOfTool` (`waiting_approval` for an approval wait), the step from `stepOf`, and the actor from the credential (name, a stable colour from `actorColor`, principal, mode, run, and `mcp <client name>`). People calling through MCP and sites with `live` off are never touched.
  - `open_run {siteId, parentRunId?, label?}` and `close_run {runId}`: session runs for any agent key or OAuth client, stored in `schedule_runs` with the subject `session` (migration `0038_session_runs` adds `parent_run_id` and `label`). A parent must be an open run of the same site; an idle run closes itself after 30 minutes (lazily: reads treat it as closed, and `open_run`/`close_run` write it down). Any call can pass `runId` to attach to an open session run of the same credential. `begin_run`/`end_run` are unchanged.
  - `get_activity {siteId, node?}` (`content:read`): with a node, its presence grouped by run and the fields, blocks or sections nobody is at (`free`); without, the lobby's nodes and runs. Says so when `live` is off.
  - `@cloudhal/cloudflare`'s admin Worker wires the rooms over the `ROOMS` and `LOBBIES` Durable Objects (`live-mcp.ts`); `ApiDeps.live` and the MCP server's `live` option carry them. Local `cloudhal studio`/`cloudhal mcp` have no rooms yet (#571).
  - `@cloudhal/core-ts/live` adds `ACTOR_COLORS` and `actorColor`.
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

### Patch Changes

- ed91a41: RFC-0058 phase D3b: the recovery revision. When the store has refused a live body's checkpoints for an hour, the room writes the body anyway, so nothing people typed is held only in the room's memory or op log. The same code runs on Node and workerd.
  - **When.** The first refused checkpoint (not a conflict) starts the hour, and a stored checkpoint ends it. The first checkpoint tried an hour or more later goes as a recovery revision. Everyone hears `notice {code: "recovery_saved", rev, version}` in place of `saved`, and checkpoints then go on as before. The hour is kept in the op log's meta (`OpLogMeta.recovery`), so a Durable Object evicted meanwhile keeps it.
  - **The write.** `@cloudhal/core-ts/live`'s `writeRecoveryRevision` is the entry writer's own write: one CAS in one atomic batch with the room's audit rows. It skips the body's content checks (catalog names, directive props, captions, a Form change without `forms:write`), which the room already ran per batch under each sender. It keeps the contract (1,000,000 characters), the 5,000-block cap (`too_large`), CAS, release holds, fields, terms, references, translation links, gates and paths. Only the live room can ask for one: the grant is a module-private symbol on the write's options.
  - **The audit.** Each op's row says `live recovery`. One more row by the room (`sys_liveroom`, tool `live_recovery`) names the actors whose ops it holds, when the refusals began and the last refusal.
  - **No loop.** A stored recovery ends the refusals. A recovery the store refuses too starts the hour again, and is not tried again until new steps come.
  - **API.** New: `RECOVERY_AFTER_MS`, `OpLogMeta.recovery`, `writeRecoveryRevision`, `RoomBody.recovery`, and `WorkspaceRoom`'s protected `clock()`, the clock of the room's writes.
- d4f5b67: Per-node history (#644). Migration `0041_node_history` adds the `node_history` table. Every snapshot now writes one row in that table for each node it adds, changes or removes compared with its parent, in the same batch as the snapshot itself.
  - `nodeHistory(sql, siteId, nodeId, { limit, cursor })` reads one node's log, newest first.
  - `removedAt(sql, siteId, nodeIds)` says when nodes were removed. The admin Worker's hourly comments job uses it to date deleted entries.
  
  The table starts empty, so readers fall back to the snapshots for anything older. The comments job keeps its old scan for entries the history doesn't cover.
- Updated dependencies [18de2cc]
- Updated dependencies [e91447a]
- Updated dependencies [c24b227]
- Updated dependencies [938f4ea]
- Updated dependencies [42d536f]
- Updated dependencies [bfbb0e9]
- Updated dependencies [6bf3219]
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
- Updated dependencies [08be825]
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
- Updated dependencies [ab981e3]
- Updated dependencies [88fae6c]
- Updated dependencies [d4f5b67]
- Updated dependencies [68a935f]
- Updated dependencies [68a935f]
- Updated dependencies [8797e8d]
- Updated dependencies [14f6ddc]
- Updated dependencies [48b8f9a]
- Updated dependencies [4662269]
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
  - @cloudhal/forms@0.14.0
  - @cloudhal/comments@0.14.0
  - @cloudhal/mcp-server@0.14.0
  - @cloudhal/analytics@0.14.0
  - @cloudhal/api@0.14.0
  - @cloudhal/storage@0.14.0
  - @cloudhal/agent-runtime@0.14.0
  - @cloudhal/schedules@0.14.0

## 0.13.0

### Minor Changes

- c639669: RFC-0051 §4: the catalog handshake takes `{ fresh: true }` to ask the site Worker again instead of the held answer (the deploy audit waits for the new manifest hash).
- 16505fa: The admin Worker checks writes against each site Worker's catalog manifest (RFC-0051 §3): an attached site's own blocks with their manifest's props schemas, and a site Worker without a confirmed manifest (an old Worker, no answer, a manifest that does not fit) as catalog 1.0 with the admin's bundle, where fresh unknown theme block names are kept and reported, not refused (unknown primitives still get 422). The var `CLOUDHAL_CATALOG_UNKNOWN=keep` turns the new 422 `unknown_component` back into keep-and-report until the next minor.
- ee2735f: RFC-0051 §3: the admin Worker (Cloudflare and self-host workerd) keeps one block registry per site Worker binding, built from that Worker's catalog manifest (`siteCatalogSupport` in `src/catalog.ts`, wired through `siteSupport`, held in isolate memory). It asks `/__cloudhal/features` again when a caller names a block the held manifest lacks, refetches the manifest when the hash moved, and counts a binding as catalog 1.0 with its own bundle after a restart, for an old site Worker or without a binding. `siteFeatures` also reports `catalog`; `SiteConfirmations` gains an optional `catalog`. The playground passes `CATALOG_SUPPORTED`. Reads only in this phase: `get_catalog`, `list_block_types` and `/block-types` now describe an attached site's own theme blocks.

### Patch Changes

- e5b9284: Docs: `workerd-prelude` is only for entries that wrangler bundles with esbuild, such as the admin entry from `cloudhal deploy`. An entry that Astro's Vite build bundles, such as a playground, must not import it: with Astro 7.4.13 its top-level await deadlocks the Worker at startup (#392).
- Updated dependencies [ea0f13d]
- Updated dependencies [1cf292b]
- Updated dependencies [8987113]
- Updated dependencies [c639669]
- Updated dependencies [c639669]
- Updated dependencies [c639669]
- Updated dependencies [c639669]
- Updated dependencies [16505fa]
- Updated dependencies [16505fa]
- Updated dependencies [16505fa]
- Updated dependencies [9220769]
- Updated dependencies [298a75c]
- Updated dependencies [ff334fc]
- Updated dependencies [89d9c2b]
- Updated dependencies [82a8f99]
- Updated dependencies [00fccd0]
- Updated dependencies [9592a16]
- Updated dependencies [941787e]
  - @cloudhal/core-ts@0.13.0
  - @cloudhal/mcp-server@0.13.0
  - @cloudhal/api@0.13.0
  - @cloudhal/agent-runtime@0.13.0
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

### Patch Changes

- 3bde876: Studio previews show their images again when Studio and the site are on different hosts (#383). Preview HTML pointed blob images at the site's `/media/…` path, which only the site's host serves; Studio answered it with its own HTML. Previews now name a short-lived signed URL that Studio serves itself, `GET /api/sites/:siteId/preview-media/:assetId/<slug>.<ext>?v=…&exp=…&sig=…`: HMAC-SHA256 over the site, asset, SHA-256 prefix and expiry, with a key derived (HKDF) from `CLOUDHAL_PREVIEW_SECRET` or else `BETTER_AUTH_SECRET`. The signature is the credential, because the sandboxed preview sends no session cookie and has an opaque origin (the route answers `Cross-Origin-Resource-Policy: cross-origin`). Expiries are bucketed to 6 hours, so re-renders keep the same URL and the browser cache hits. Covers, section images, `asset:` references, Markdown `/media/…` images and drafts' never-published uploads are all rewritten; external images keep their URL. A taken-down file answers 410. The playground routes these URLs to their session without the cookie.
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
- Updated dependencies [71e377e]
- Updated dependencies [4360189]
- Updated dependencies [ae08828]
- Updated dependencies [40f7494]
- Updated dependencies [3bde876]
- Updated dependencies [f215f7d]
- Updated dependencies [1f2efea]
- Updated dependencies [0fb2f95]
- Updated dependencies [e8eabce]
- Updated dependencies [c0e8651]
- Updated dependencies [e8a2146]
- Updated dependencies [311da20]
- Updated dependencies [4e175b1]
- Updated dependencies [42ee52a]
- Updated dependencies [88ebb41]
- Updated dependencies [b16a16e]
  - @cloudhal/core-ts@0.12.0
  - @cloudhal/storage@0.12.0
  - @cloudhal/api@0.12.0
  - @cloudhal/schedules@0.12.0
  - @cloudhal/mcp-server@0.12.0
  - @cloudhal/comments@0.12.0
  - @cloudhal/agent-runtime@0.12.0
  - @cloudhal/analytics@0.12.0

## 0.11.0

### Patch Changes

- 5f4ce1b: `migrate()` is safe when several instances start together on one store (#309). A run that loses the race for a migration now sees the peer's `_migrations` row and moves on, instead of throwing `StorageError: migration "…" failed` from the losing instance's first request. Each migration still applies at most once: its statements and its primary-key row stay in one atomic `batch()`. A migration that is still not applied after its batch fails throws as before. The admin Worker's retry-once wrappers around `migrate()` are gone.
- Updated dependencies [1693507]
- Updated dependencies [28b1d82]
- Updated dependencies [74ba722]
- Updated dependencies [ae480b8]
- Updated dependencies [5f4ce1b]
- Updated dependencies [7b70d96]
- Updated dependencies [107365c]
- Updated dependencies [0c9ceb9]
- Updated dependencies [e4485d0]
  - @cloudhal/api@0.11.0
  - @cloudhal/mcp-server@0.11.0
  - @cloudhal/core-ts@0.11.0
  - @cloudhal/storage@0.11.0
  - @cloudhal/comments@0.11.0
  - @cloudhal/agent-runtime@0.11.0
  - @cloudhal/analytics@0.11.0
  - @cloudhal/schedules@0.11.0

## 0.10.1

### Patch Changes

- @cloudhal/agent-runtime@0.10.1
  - @cloudhal/analytics@0.10.1
  - @cloudhal/api@0.10.1
  - @cloudhal/comments@0.10.1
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
- Updated dependencies [74d7098]
  - @cloudhal/core-ts@0.10.0
  - @cloudhal/storage@0.10.0
  - @cloudhal/api@0.10.0
  - @cloudhal/mcp-server@0.10.0
  - @cloudhal/agent-runtime@0.10.0
  - @cloudhal/analytics@0.10.0
  - @cloudhal/comments@0.10.0
  - @cloudhal/schedules@0.10.0

## 0.9.0

### Patch Changes

- 9aa67d3: RFC-0045 rollout step 3b: publishes purge the pages that show references. Nothing changes for sites without reference definitions. Their publish purge plans are the same, with no bundle read. Their release runs send the plan stored at pin time, as before, with no re-plan; the only addition is one read of the published site node, to tell them apart.
  
  - **The referrer closure** (`references/purge.ts`, called by `planCachePurge`).
    - The seeds are the groups of every changed, added or removed entry, and of every entry whose shown asset changed.
    - It purges the referrers of those groups, two hops deep, with every language version of each referrer.
    - It also purges every member of each group a changed entry names, before or after ("used by").
    - Values are resolved, so a translation that only inherits counts.
    - It reads only the `from` and `to` snapshots' bodies, never the working copy or `entry_refs`.
  - **Reads and budgets.** A publish that changes no entry and no shown asset reads nothing. Otherwise the closure keeps one hash-keyed cache:
    - one bundle (`to`'s, else `from`'s), streamed and cut down as each shard is parsed;
    - then the missing hashes, read by the closure itself, six at a time, and cut down the same way.
  
    A passed budget purges everything:
    - bytes (`maxBodyBytes`, 32 MB);
    - nodes (`maxNodes`, 50,000);
    - reads (`maxReads`, shard reads included);
    - tags (`maxTags`).
  
    So does any field-operation marker on either snapshot's site node, for sites that hold references or convert from them.
  - **`readSnapshotBundle`** (`SnapshotReader.readSnapshotBundle`, `SiteGraphStore.readSnapshotBundle`, `readSnapshotBundle` in bundles) takes optional `maxBytes`, `maxNodes`, `keep`, `only` (bodies node by node) and `spent` (a shared byte total). A passed budget throws `BundleBudgetError` before the shard is parsed. No new cache tags.
  - **Release runs on sites with references re-plan their purge at run time** (`references/release-purge.ts`), from the pointer they moved to the snapshot they made, instead of sending the plan stored at pin time.
    - The test is the published site node, which `publishRelease` now returns (`publishedSite`). That costs one blob read per run with a purger, except on a first publish; the read is counted, never refused. If it fails, the working row decides.
    - The re-plan runs over the tick's counting driver.
    - The release graph's blob calls (`refreshSearch`, `labelOf`, the re-plan) are charged to one allowance per invocation, shared by the cron's ticks (`ScheduledTickOptions.releaseBlobs`): 350 on Workers Free, 3,000 on Paid. "Publish now" sizes it from the deployment's tick budget (`ReleaseService` and `SchedulesDeps.tickBudget`).
    - Past the allowance, or if the re-plan fails, the run purges everything. A re-plan with more distinct terms than reads left purges everything before reading anything.
    - The pin-time plan skips the closure (`CachePurgeOptions.references: false`): for these sites it is the expected outcome only.
    - `RELEASE_EXECUTOR_COST` is 26 (it counts `refreshSearch` and `recordPurge` now).
  - **`@cloudhal/cloudflare`:** the cron handler passes one `releaseBlobs` allowance to both ticks of its invocation (`cronTick`); the alarm and the request backstop run one tick each, with the default allowance.
- Updated dependencies [41d783a]
- Updated dependencies [9aa67d3]
- Updated dependencies [bb43a16]
- Updated dependencies [dda55ee]
- Updated dependencies [3678855]
- Updated dependencies [b7ac2e9]
- Updated dependencies [4a5633d]
  - @cloudhal/core-ts@0.9.0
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
  - @cloudhal/mcp-server@0.8.0
  - @cloudhal/storage@0.8.0
  - @cloudhal/comments@0.8.0
  - @cloudhal/agent-runtime@0.8.0
  - @cloudhal/analytics@0.8.0
  - @cloudhal/schedules@0.8.0

## 0.7.3

### Patch Changes

- Updated dependencies [5cb0a5d]
  - @cloudhal/core-ts@0.7.3
  - @cloudhal/api@0.7.3
  - @cloudhal/comments@0.7.3
  - @cloudhal/mcp-server@0.7.3
  - @cloudhal/agent-runtime@0.7.3
  - @cloudhal/analytics@0.7.3
  - @cloudhal/schedules@0.7.3
  - @cloudhal/storage@0.7.3

## 0.7.2

### Patch Changes

- Updated dependencies [060a9c8]
  - @cloudhal/api@0.7.2
  - @cloudhal/core-ts@0.7.2
  - @cloudhal/mcp-server@0.7.2
  - @cloudhal/comments@0.7.2
  - @cloudhal/agent-runtime@0.7.2
  - @cloudhal/analytics@0.7.2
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
  - @cloudhal/comments@0.7.1
  - @cloudhal/agent-runtime@0.7.1
  - @cloudhal/analytics@0.7.1
  - @cloudhal/schedules@0.7.1
  - @cloudhal/storage@0.7.1

## 0.7.0

### Minor Changes

- 6057871: Remote MCP clients can now authorize with OAuth 2.1 against the deployment itself (RFC-0044 Phase 2, ADR-0045). Better Auth's `mcp()` and `jwt()` plugins run in the Studio's auth instance when the runtime has a stable public origin: the admin Worker uses its origin, `cloudhal studio` needs `--base-url` / `CLOUDHAL_BASE_URL` (it logs why OAuth is off otherwise), and `CLOUDHAL_MCP_OAUTH=off` turns it off. Access tokens are Ed25519 JWTs bound to `/mcp` for one hour, refresh tokens rotate with a 30-second reuse window, and each connection is approved on Studio's new consent screen (`/oauth/consent`), which narrows the requested scopes by the member's role and records an `agent_grants` row (migration `0031_oauth`). A token resolves to the same principal an agent key does; revoking a connection (`DELETE /api/agent-grants/:id`) or removing the member refuses it on its next call. The Better Auth family moves to 1.7.18. Client registration (CIMD, DCR) and the "Connected agents" screen follow in Phase 3.

### Patch Changes

- d363160: Remote MCP clients can now register themselves (RFC-0044 Phase 3a, ADR-0045). Clients that name an HTTPS Client ID Metadata Document as their `client_id` (Claude Code, Codex, VS Code) are accepted through `@better-auth/cimd`, fetched with the media import's SSRF-safe transport (pinned on Node, DoH-checked on Workers; https only, public addresses only, no redirects, 5 KB, 5 s). Clients without one (Cursor) use dynamic client registration at `/api/auth/oauth2/register`: public clients only, rate-limited per address and per day, capped at 5,000, and pruned by the scheduler after 30 unused days. Document clients are fetched at most hourly per client, with budgets in Cloudhal's own counters that never lock out stored clients, a cap of 5,000 that evicts unused clients (the well-known clients' hosts are exempt), pruning after three hours unused, and a failed refetch that refuses the client; migration `0032_oauth_client_kind_index` indexes them. Redirect URIs must be https, loopback http (any port) or a native app's private-use scheme (`cursor`, `vscode`, reverse-domain, `CLOUDHAL_MCP_REDIRECT_SCHEMES`), and the client host list applies at every authorization. With DCR off, the clients it registered earlier cannot start new authorizations. The consent screen shows client names plain and short, a document client's host first, and marks self-registered clients as unverified. `CLOUDHAL_MCP_CIMD=off`, `CLOUDHAL_MCP_DCR=off`, `CLOUDHAL_MCP_CLIENT_HOSTS` and `CLOUDHAL_MCP_REDIRECT_SCHEMES` control it on both runtimes, and the Docker compose file passes them through. The Phase 2 server-side test client (`OauthServer.createClient`) is removed. `set_embargo` through an OAuth connection now files the gate for a person's approval instead of leaving it unapplied, and the request is notified while it waits. `safeFetch` results carry the response headers.
- Updated dependencies [6057871]
- Updated dependencies [d363160]
- Updated dependencies [e6fe6eb]
  - @cloudhal/storage@0.7.0
  - @cloudhal/api@0.7.0
  - @cloudhal/mcp-server@0.7.0
  - @cloudhal/core-ts@0.7.0
  - @cloudhal/agent-runtime@0.7.0
  - @cloudhal/analytics@0.7.0
  - @cloudhal/comments@0.7.0
  - @cloudhal/schedules@0.7.0

## 0.6.5

### Patch Changes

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
  - @cloudhal/mcp-server@0.6.5

## 0.6.4

### Patch Changes

- Updated dependencies [471087a]
  - @cloudhal/api@0.6.4
  - @cloudhal/mcp-server@0.6.4
  - @cloudhal/agent-runtime@0.6.4
  - @cloudhal/analytics@0.6.4
  - @cloudhal/comments@0.6.4
  - @cloudhal/core-ts@0.6.4
  - @cloudhal/schedules@0.6.4
  - @cloudhal/storage@0.6.4

## 0.6.3

### Patch Changes

- 1dd79c2: Dependency updates from the November 2026 Dependabot sweep. `@cloudhal/astro-renderer`, `@cloudhal/cli` and `@cloudhal/cloudflare` use wrangler 4.152.0 (its `createTestHarness` runs Miniflare 5.20261019.2-beta, and `wrangler deploy` uploads source maps by default since 4.150). The Studio shipped in `@cloudhal/cli` is built with Tiptap 3.32.0 and `@codemirror/language` 6.13.1. The Rust crate validates with jsonschema 0.60.2, and the monorepo lints and formats with Biome 2.6.2 (Markdown and YAML formatting stay off).
- 7dddd88: `@cloudhal/astro-renderer`, `@cloudhal/cli` and `@cloudhal/cloudflare` use wrangler 4.158.0, and `@cloudhal/astro-renderer` uses `@astrojs/cloudflare` 14.4.4, which brings `@cloudflare/vite-plugin` 1.67 (its peer range is wrangler ^4.156.1, so the two move together). `@astrojs/cloudflare` 14.4 needs Astro 7.4, so projects move to Astro 7.4.7: the blog starter asks for it, and the `astro` peer range of `@cloudhal/astro-renderer` and `@cloudhal/cli` is now ^7.4.0 (was ^7.3.0). The blog starter asks for wrangler ^4.158.0.
- Updated dependencies [bf20e64]
- Updated dependencies [28e9406]
  - @cloudhal/api@0.6.3
  - @cloudhal/agent-runtime@0.6.3
  - @cloudhal/mcp-server@0.6.3
  - @cloudhal/analytics@0.6.3
  - @cloudhal/comments@0.6.3
  - @cloudhal/core-ts@0.6.3
  - @cloudhal/schedules@0.6.3
  - @cloudhal/storage@0.6.3

## 0.6.2

### Patch Changes

- d91ef8f: Dependency patch updates (#115). `@cloudhal/api` depends on Better Auth 1.7.12 and on exactly the versions it uses itself: `@better-auth/core` and `@better-auth/api-key` 1.7.12, `@better-auth/utils` 0.5.0 and `better-call` 1.4.4. `@cloudhal/cloudflare` asks for zod ^4.6.7 (GHSA-mrhx-c7xc-m3w5 is fixed in 4.6.6). `@cloudhal/core-ts` and `@cloudhal/astro-renderer` use marked ^18.1.1. `@cloudhal/core-ts` and `@cloudhal/schedules` use temporal-polyfill 1.0.6. `@cloudhal/astro-renderer` uses vite ^8.3.5. The Studio shipped in `@cloudhal/cli` is built with React 19.3.1, TanStack Router 1.170.46 and TanStack Query 5.104.5. marked 18.1.1 splits a few unusual markdown inputs differently: a blockquote ends before an unquoted line that follows a heading, rule or HTML block, and indented HTML blocks interrupt a paragraph. A stored body like that keeps rendering and shows virtual block ids until its next write.
- df8695e: The admin Worker's minute tick gains a `lists.backfill` system job (every five minutes): a budgeted `rebuildListValues` for listed collections that are new, changed, reset by a race or older than migration 0029, sized to the tick plan. Its declared cost (16 statements on the free plan, 150 on paid) is the run's statement budget, which the backfill enforces on every statement, discovery included, and each run starts at another waiting collection. On the paid plan it also removes rows of collections that list no fields any more, never those of a collection listed while it ran.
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
  - @cloudhal/api@0.6.2
  - @cloudhal/schedules@0.6.2
  - @cloudhal/storage@0.6.2
  - @cloudhal/mcp-server@0.6.2
  - @cloudhal/analytics@0.6.2
  - @cloudhal/comments@0.6.2
  - @cloudhal/agent-runtime@0.6.2

## 0.6.1

### Patch Changes

- Updated dependencies [40dbfcb]
- Updated dependencies [028f396]
- Updated dependencies [92c3867]
  - @cloudhal/core-ts@0.6.1
  - @cloudhal/mcp-server@0.6.1
  - @cloudhal/api@0.6.1
  - @cloudhal/comments@0.6.1
  - @cloudhal/agent-runtime@0.6.1
  - @cloudhal/analytics@0.6.1
  - @cloudhal/schedules@0.6.1
  - @cloudhal/storage@0.6.1

## 0.6.0

### Minor Changes

- 3e93878: Collections stage 3 in the renderer (RFC-0042 step 3, ADR-0044). A collection's `expiry` gives every entry a derived gate (`min(availability.until, field date + grace)`; a date ends at the next day's start in the site's zone), applied by both published sources at render time: `unlist` keeps the entry's page but leaves `entries()`, `allEntries()`, term filters and archives, related posts, feeds, the sitemap, `llms.txt` and search (search rows' `gateUntil`); `hide` answers 404 like an expired `availability`. The gate index adds every derived instant and every value instant of date/datetime list fields, so the edge cache expires there without a purge; previews ignore derived gates and say "Ended on …". New theme APIs: `GraphSource.queryEntries` and `queryEntries(source, q)` (`./queries`) list a collection by its list fields (`where`, `orderBy`, `sort`, `filter`, `limit`, `offset`, `includeExpired`) with one evaluator on live and snapshot sources; `contentListEntries`; `GraphSource.routableEntries` (entries with a public URL, unlisted included); `withStructuredData` and `entryStructuredData` (`./seo`) replace the generic `BlogPosting` with the collection's JSON-LD preset when the entry has every required value. `ContentList.astro` honours `where`/`orderBy`, also for theme copies that pass a source's list. `entryHead` is unchanged, so old themes keep today's output; the blog starter calls `withStructuredData` and `contentListEntries`. The site Worker's `GET /__cloudhal/features` answers `{ "gates": 2 }`, and writers (store, API, MCP, bundle import) refuse a new or changed `expiry` with `409 gates_unsupported` until it does (`GateSupport.enforced(siteId, version)`, `EXPIRY_GATES_VERSION`). A live entry whose published change adds a derived gate or moves it earlier is never low risk in `auto` mode (`expiringEntries`, auto-check code `expires`, for publishes and releases). Sites without the new settings render as before.

### Patch Changes

- Updated dependencies [321e8be]
- Updated dependencies [4f3f520]
- Updated dependencies [3e93878]
- Updated dependencies [90d0828]
- Updated dependencies [2e89658]
- Updated dependencies [84c6d94]
  - @cloudhal/core-ts@0.6.0
  - @cloudhal/mcp-server@0.6.0
  - @cloudhal/agent-runtime@0.6.0
  - @cloudhal/api@0.6.0
  - @cloudhal/analytics@0.6.0
  - @cloudhal/comments@0.6.0
  - @cloudhal/schedules@0.6.0
  - @cloudhal/storage@0.6.0

## 0.5.0

### Patch Changes

- Updated dependencies [672b993]
- Updated dependencies [9d04a37]
- Updated dependencies [cc263c3]
- Updated dependencies [92d3362]
- Updated dependencies [bd5af88]
  - @cloudhal/core-ts@0.5.0
  - @cloudhal/mcp-server@0.5.0
  - @cloudhal/api@0.5.0
  - @cloudhal/agent-runtime@0.5.0
  - @cloudhal/analytics@0.5.0
  - @cloudhal/comments@0.5.0
  - @cloudhal/schedules@0.5.0
  - @cloudhal/storage@0.5.0

## 0.4.0

### Patch Changes

- Updated dependencies [18a3960]
- Updated dependencies [c287a09]
- Updated dependencies [3c4453e]
  - @cloudhal/mcp-server@0.4.0
  - @cloudhal/core-ts@0.4.0
  - @cloudhal/api@0.4.0
  - @cloudhal/agent-runtime@0.4.0
  - @cloudhal/analytics@0.4.0
  - @cloudhal/comments@0.4.0
  - @cloudhal/schedules@0.4.0
  - @cloudhal/storage@0.4.0

## 0.3.13

### Patch Changes

- Updated dependencies [6a39c6d]
  - @cloudhal/core-ts@0.3.13
  - @cloudhal/api@0.3.13
  - @cloudhal/comments@0.3.13
  - @cloudhal/mcp-server@0.3.13
  - @cloudhal/agent-runtime@0.3.13
  - @cloudhal/analytics@0.3.13
  - @cloudhal/schedules@0.3.13
  - @cloudhal/storage@0.3.13

## 0.3.12

### Patch Changes

- Updated dependencies [84d1fc3]
- Updated dependencies [bc096b2]
  - @cloudhal/core-ts@0.3.12
  - @cloudhal/api@0.3.12
  - @cloudhal/comments@0.3.12
  - @cloudhal/mcp-server@0.3.12
  - @cloudhal/agent-runtime@0.3.12
  - @cloudhal/analytics@0.3.12
  - @cloudhal/schedules@0.3.12
  - @cloudhal/storage@0.3.12

## 0.3.11

### Patch Changes

- 25b002c: Fewer D1 round trips per admin API request. The session is cached in a signed cookie for 60 seconds, so a session revoked elsewhere can stay usable that long (ADR-0010 addendum); membership and roles still apply at once. A member and their site roles load in one query. `get-session` is no longer rate limited, since the limiter's D1 read and write landed on every session check. Due comment purges are swept at most every 10 seconds per isolate instead of on every request.
- Updated dependencies [25b002c]
- Updated dependencies [55deb41]
- Updated dependencies [2d0a257]
- Updated dependencies [4cd475d]
- Updated dependencies [1d7998a]
  - @cloudhal/api@0.3.11
  - @cloudhal/core-ts@0.3.11
  - @cloudhal/mcp-server@0.3.11
  - @cloudhal/agent-runtime@0.3.11
  - @cloudhal/analytics@0.3.11
  - @cloudhal/comments@0.3.11
  - @cloudhal/schedules@0.3.11
  - @cloudhal/storage@0.3.11

## 0.3.10

### Patch Changes

- @cloudhal/api@0.3.10
  - @cloudhal/mcp-server@0.3.10
  - @cloudhal/agent-runtime@0.3.10
  - @cloudhal/analytics@0.3.10
  - @cloudhal/comments@0.3.10
  - @cloudhal/core-ts@0.3.10
  - @cloudhal/schedules@0.3.10
  - @cloudhal/storage@0.3.10

## 0.3.9

### Patch Changes

- @cloudhal/api@0.3.9
  - @cloudhal/mcp-server@0.3.9
  - @cloudhal/agent-runtime@0.3.9
  - @cloudhal/analytics@0.3.9
  - @cloudhal/comments@0.3.9
  - @cloudhal/core-ts@0.3.9
  - @cloudhal/schedules@0.3.9
  - @cloudhal/storage@0.3.9

## 0.3.8

### Patch Changes

- Updated dependencies [da8fe6f]
  - @cloudhal/mcp-server@0.3.8
  - @cloudhal/api@0.3.8
  - @cloudhal/agent-runtime@0.3.8
  - @cloudhal/analytics@0.3.8
  - @cloudhal/comments@0.3.8
  - @cloudhal/core-ts@0.3.8
  - @cloudhal/schedules@0.3.8
  - @cloudhal/storage@0.3.8

## 0.3.7

### Patch Changes

- @cloudhal/agent-runtime@0.3.7
  - @cloudhal/analytics@0.3.7
  - @cloudhal/api@0.3.7
  - @cloudhal/comments@0.3.7
  - @cloudhal/core-ts@0.3.7
  - @cloudhal/mcp-server@0.3.7
  - @cloudhal/schedules@0.3.7
  - @cloudhal/storage@0.3.7

## 0.3.6

### Patch Changes

- @cloudhal/agent-runtime@0.3.6
  - @cloudhal/analytics@0.3.6
  - @cloudhal/api@0.3.6
  - @cloudhal/comments@0.3.6
  - @cloudhal/core-ts@0.3.6
  - @cloudhal/mcp-server@0.3.6
  - @cloudhal/schedules@0.3.6
  - @cloudhal/storage@0.3.6

## 0.3.5

### Patch Changes

- @cloudhal/agent-runtime@0.3.5
  - @cloudhal/analytics@0.3.5
  - @cloudhal/api@0.3.5
  - @cloudhal/comments@0.3.5
  - @cloudhal/core-ts@0.3.5
  - @cloudhal/mcp-server@0.3.5
  - @cloudhal/schedules@0.3.5
  - @cloudhal/storage@0.3.5

## 0.3.4

### Patch Changes

- Updated dependencies [d6427d5]
- Updated dependencies [aae143f]
  - @cloudhal/api@0.3.4
  - @cloudhal/mcp-server@0.3.4
  - @cloudhal/agent-runtime@0.3.4
  - @cloudhal/analytics@0.3.4
  - @cloudhal/comments@0.3.4
  - @cloudhal/core-ts@0.3.4
  - @cloudhal/schedules@0.3.4
  - @cloudhal/storage@0.3.4

## 0.3.3

### Patch Changes

- Updated dependencies [54a524c]
  - @cloudhal/api@0.3.3
  - @cloudhal/agent-runtime@0.3.3
  - @cloudhal/analytics@0.3.3
  - @cloudhal/comments@0.3.3
  - @cloudhal/core-ts@0.3.3
  - @cloudhal/mcp-server@0.3.3
  - @cloudhal/schedules@0.3.3
  - @cloudhal/storage@0.3.3

## 0.3.2

### Patch Changes

- @cloudhal/agent-runtime@0.3.2
  - @cloudhal/analytics@0.3.2
  - @cloudhal/api@0.3.2
  - @cloudhal/comments@0.3.2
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
  - @cloudhal/api@0.3.1
  - @cloudhal/comments@0.3.1
  - @cloudhal/core-ts@0.3.1
  - @cloudhal/mcp-server@0.3.1
  - @cloudhal/schedules@0.3.1

## 0.3.0

### Minor Changes

- a28c22e: New `@cloudhal/cloudflare/playground` (RFC-0036): `createPlaygroundWorker({ seed, render, deployUrl })` returns the playground Worker and its `PlaygroundSite` Durable Object — one SQLite database per visitor holding the store, the API in playground mode and the rendered site, a signed host-only session cookie, a 60-minute TTL with a 2-hour cap, Reset, size and node caps, per-IP and per-session rate limits, Turnstile after a limit hit, a daily session cap and a kill switch. `@cloudhal/astro-renderer/runtime` gains `withRequestStore(store, siteId, fn)`, which renders a request from a store the entry chooses; such pages are private and never edge-cached.

### Patch Changes

- Updated dependencies [346781b]
- Updated dependencies [c70d3fa]
  - @cloudhal/api@0.3.0
  - @cloudhal/storage@0.3.0
  - @cloudhal/mcp-server@0.3.0
  - @cloudhal/agent-runtime@0.3.0
  - @cloudhal/analytics@0.3.0
  - @cloudhal/comments@0.3.0
  - @cloudhal/core-ts@0.3.0
  - @cloudhal/schedules@0.3.0

## 0.2.0

### Patch Changes

- Updated dependencies [6612f2c]
- Updated dependencies [82fa917]
- Updated dependencies [e4b1c83]
  - @cloudhal/core-ts@0.2.0
  - @cloudhal/mcp-server@0.2.0
  - @cloudhal/api@0.2.0
  - @cloudhal/comments@0.2.0
  - @cloudhal/agent-runtime@0.2.0
  - @cloudhal/analytics@0.2.0
  - @cloudhal/schedules@0.2.0
  - @cloudhal/storage@0.2.0

## 0.1.1

### Patch Changes

- Updated dependencies
  - @cloudhal/api@0.1.1
  - @cloudhal/agent-runtime@0.1.1
  - @cloudhal/analytics@0.1.1
  - @cloudhal/comments@0.1.1
  - @cloudhal/core-ts@0.1.1
  - @cloudhal/mcp-server@0.1.1
  - @cloudhal/schedules@0.1.1
  - @cloudhal/storage@0.1.1

## 0.1.0

Initial public release. See the [README](https://github.com/cloudhal-dev/cloudhal#readme) and the [docs](https://github.com/cloudhal-dev/cloudhal/tree/main/docs).
