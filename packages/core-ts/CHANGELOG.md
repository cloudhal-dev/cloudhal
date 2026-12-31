# @cloudhal/core-ts

## 0.21.1

### Patch Changes

- @cloudhal/core-contracts@0.21.1
  - @cloudhal/schedules@0.21.1
  - @cloudhal/storage@0.21.1

## 0.21.0

### Patch Changes

- 62fe0b4: The Owner can approve a copy of one site (RFC-0064): the server part of a `cloudhal pull` that needs no deployment token. An approval in a signed-in session gives a one-use code, which the command exchanges for a token that only reads that site and ends after an hour. Studio asks the Owner on its own page (`/pull/approve`), and Site settings show a running copy with **Stop**. The command follows. New table `export_grants` (migration 0057).
- Updated dependencies [62fe0b4]
  - @cloudhal/storage@0.21.0
  - @cloudhal/schedules@0.21.0
  - @cloudhal/core-contracts@0.21.0

## 0.20.0

### Minor Changes

- 5acf666: `cloudhal pull` reads a deployment in pages, so a large site can be copied (RFC-0063 phase 2, #979). Until now the admin Worker built the whole site as one answer, which ran out of memory or calls at a few hundred nodes with some history. The copy is the site at one moment even while people and agents edit it, and a pull that breaks off changes nothing locally: run it again and it goes on. This needs both the CLI and the deployment at this version; every older pair still uses the one answer. On Cloudflare, a site that cannot fit one answer now gets `413 site_too_large` with the CLI version to install, instead of a Worker that dies. An import that only changes nodes now also waits for a running retention sweep (`gc_in_progress`), and keeps the next one off for an hour, as an import with new snapshots already did.
- 7914191: `cloudhal push` writes a large site to a deployment in pages (RFC-0063 phase 4, #986). Until now the whole site went in one request, which failed for a large one. The deployed site changes in the last step or not at all. A push that breaks off is run again and sends only what has not arrived yet. An edit made on the deployment meanwhile is never overwritten, with `--replace` too: the push stops and names the pages or entries. One push may change at most 10,000 of them. `--cancel-schedules` now cancels open releases just before the new content lands, so a push that breaks off earlier cancels nothing. This needs both the CLI and the deployment at this version: deploy first, then push. To an older deployment the CLI still sends one bundle, and an older CLI can still push to a newer deployment. The database gets three new tables, which are empty except while a push runs.
  
  `cloudhal push` also says more clearly why a deployment refused it. It no longer calls every refusal a diverged copy, and it stops when the deployment does not answer how it takes a site.

### Patch Changes

- b8a2a91: A busy D1 database that refuses a request no longer looks like an unknown failure (#984). Over REST the answer is `503 overloaded` with a `Retry-After` header; over MCP it is an `overloaded` error that says how many seconds to wait. When an edit was stored and only its snapshot was refused, the answer is a success: it carries the edit's new `rev` and a `snapshot` with `pending: true`, and the site's next snapshot includes the edit. So an agent no longer repeats an edit that is already saved. Cloudhal does not send a refused request again by itself. A live page or article whose first snapshot is refused now waits 30 seconds before it tries again; before, it asked again without a pause.
- 68dae03: `cloudhal pull`, `push` and `import` check a site's history one tree record at a time (RFC-0063 phase 3, #980). They used to write every snapshot out as its full list of nodes, so memory grew with snapshots times nodes; now it grows with what really changed between them. The rows written are the same. An import is stricter in three places: it refuses a snapshot whose counts do not match its tree records, a tree that is not the one its nodes build, and a snapshot that names a body the target already holds as another node, or one of another site.
- Updated dependencies [b8a2a91]
- Updated dependencies [7914191]
  - @cloudhal/storage@0.20.0
  - @cloudhal/schedules@0.20.0
  - @cloudhal/core-contracts@0.20.0

## 0.19.0

### Minor Changes

- 5b4148c: Every write of a node now leaves a mark in the new table `site_dirty`, in the same atomic batch: which version was written, who wrote it and when (RFC-0059, amendment of 2026-12-28, phase A, #941). Nothing reads the marks yet and snapshots are taken as before; later versions build a site's history from them. Migration `0054_site_dirty`; an older version keeps working on the migrated database, and its writes stay recognisable. A save writes one or two rows more, and the table holds at most one row per node, also for deleted ones.
  
  `SiteGraphStore.as(actor)` answers the same store writing as that person or agent, and `openLocalStore` and `importSite` take an `actor`. The REST API, the MCP server and the CLI use it. `RELEASE_EXECUTOR_COST` is 27 (it was 26): a release's pointer move has a mark too.
- 7c40a2d: **Experimental, off by default:** with `CLOUDHAL_DIRTY_SET=on`, the snapshot after an agent's save is made from the content that changed, instead of reading every node of the site (RFC-0059 phase D, #944). The snapshots are the same, and on a large site a save reads far fewer rows. Publishes and a person's own snapshots still read everything, and so does any save where the newest snapshot cannot be trusted to be complete, such as the hour after a deploy.
  
  - Set it on the admin Worker, in the self-host image's `.env`, or in the environment of `cloudhal studio`, `dev` and `mcp`. It can be turned on and off at any time. The self-host image refuses to start with a value other than `on` or `off`.
  - `GET /api/metrics` has `cloudhal_snapshot_reads_total`, which counts snapshots by how they read the site.
  - `SiteGraphStore` has the option `dirtySet`, and `recordOwn`, which makes a snapshot of its own row and answers a header without `nodes`.
- 49c355e: Opt-in snapshot squash (RFC-0059 §4.4, #677): `Site.history.squash` (`{ "after": "P30D" }`, off by default) folds the automatic snapshots of an agent's session or run into its last one once they are older than `after`. Folded snapshots keep their header, with `squashedInto`; snapshots that were published, named, or taken by a person, and any an approval or a release names, are never folded. Only a person with `site:settings` can set it: MCP tools, imports and pushes leave a site's own setting alone. The `snapshots.squash` job runs on the admin Worker, on self-host and in `cloudhal studio`. Migration `0053_snapshot_squash`. Snapshots from before this version are never folded, because nothing recorded whether they had been live.
  
  A folded snapshot is still listed, with `squashedInto`. Whatever needs its content (publish, diff, refs, a preview link, MCP's `diff_snapshots` and `diff_node`) answers `snapshot_squashed` (409) and names the snapshot it went into. A rollback to one does too, until the call confirms that id: `{ "confirmSquashedInto": "snap_…" }` on `POST …/snapshots/:id/rollback`, or the same input on MCP's `rollback` (refused for a snapshot that was not folded). Exports leave folded snapshots out, in both bundle formats, and keep the parent chain whole.
- 0be1683: `cloudhal push`, `pull`, `import` and the first push of `deploy` take sites of up to 50,000 nodes; above about 1,000 they were refused (#928, RFC-0063 phase 1). The node set is still replaced in one atomic batch, now in chunks of up to 1 MB. `cloudhal export` warns when an archive is over the limit.
  
  An edit made while one of them is being applied is no longer overwritten. When a node was edited, created or deleted since the write was planned, nothing of the site is replaced and the error is `site_changed` with the node ids (409 over REST), with `--replace` and `--revert` too. For `push` and `deploy`, deploy the new version first: the deployment applies them.
  
  `cloudhal deploy` asks the deployment for its list of sites instead of downloading the whole site to see whether it is there. An error from that question stops the push; it is never read as "the site does not exist".
- dbe8295: A daily check compares each site's newest snapshot with the site's content (RFC-0059, amendment of 2026-12-28, phase C, #943). When they differ and no recorded edit explains it, it takes a snapshot that is right, named "Daily check", and logs what was wrong. The wrong snapshot stays in the history as it was. This also finds a page that an older version deleted beside a newer one, for example during a rolling upgrade of a self-hosted installation.
  
  - It runs as the system job `snapshots.check`, every hour at :53, on the admin Worker, self-host, `cloudhal studio`, `cloudhal dev` and `cloudhal mcp`. Each site is checked at most once a day, and only when it has a new snapshot. On D1 a check reads about three rows per node.
  - On Workers Free, a site of more than 500 nodes, or with more than 20 edits not yet in a snapshot, is compared but not repaired by the check: its next snapshot repairs it. Elsewhere the limits are 20,000 nodes and 500 edits.
  - `/api/metrics` has `cloudhal_snapshot_checks_total` by outcome.
  - `createSnapshot` takes `onto`, the snapshot it must land on, and throws `SnapshotMovedError` when that is no longer the newest.
- 0cb93b7: A snapshot diff names who made each change (RFC-0059 phase E, #945). One snapshot can hold the changes of several people and agents, so `GET /api/sites/:siteId/snapshots/:id/diff/:otherId` and MCP's `diff_snapshots` answer with `authors`, one `{ id, author, others? }` per node:
  
  - `author` changed the node last between the two snapshots; `others` is how many other recorded authors changed it before that.
  - `author: null` means that nobody was recorded, as for snapshots from before this version and imported ones. It never names whoever took the snapshot instead.
  - `authors` is left out when the second snapshot does not come after the first in the same history (a comparison backwards, as before a rollback), or when more than 2,000 snapshots lie between them.
  
  Compare in Studio shows the author of each change. In code, `diffWithAuthors(store, from, to)` from `@cloudhal/core-ts` does the same; `store.diffSnapshots` is unchanged.
  
  The opt-in snapshot squash (`Site.history.squash`) never folds a snapshot that holds the changes of several authors or that several runs took part in, so folding does not hide who did what.
- 0d396f7: A snapshot now lands only while the one it was made from is still the site's newest, so a site's history is one line, also when many agents save at once (RFC-0059, amendment of 2026-12-28, phase B, #942). Before, two snapshots taken at the same moment shared a parent, and one of them could not be rolled back to. History that already forked keeps reading and rolling back as before.
  
  - A save that another snapshot overtakes tries again, or answers the snapshot that recorded its change. A tool call over MCP may therefore answer a snapshot another agent took; a node's history names whoever wrote each change. After two seconds of that, the snapshot is written anyway, and the next one puts the history right. `cloudhal_snapshot_contention_total` on `/api/metrics` counts these cases.
  - New `SiteGraphStore.recordSave(siteId, input)` for the snapshot after an automatic save; `createSnapshot` always writes one of its own. New store option `snapshotWaits` for tests.
  - Migration `0055_snapshot_recorder`, a table with at most one short-lived row per site. An older version keeps working on the migrated database.
  - `cloudhal deploy`, and `cloudhal studio` and `cloudhal mcp` when they start, mark their sites as "anything may have changed", because an older version may have written to them.

### Patch Changes

- 8904881: `copySite` no longer lands a snapshot whose body the retention sweep took meanwhile (#876; only with `CLOUDHAL_GC` bodies `on`). It leaves out the bodies the target already holds, and now checks them again after a long upload, before it writes a row. A body swept during the copy, or between its export and its plan (until now a plain "references a missing blob" error), answers `gc_in_progress`; the rerun sends the body.
- 19e1bb5: Cloudhal now follows D1's current limits (#907): 1,000 queries per Worker invocation on Workers Free, a `batch()` counted as one, and no query result over 50 MB.
  
  - **Large sites publish and list again.** Publishing, a first snapshot, and every list of a site's pages, entries or terms read node bodies 500 at a time. They were one query, which D1 ends once its result passes 50 MB (about 1,000 long posts in three locales). A site of up to 500 nodes still takes one query. A commenter's own export reads 1,000 comments at a time.
  - **`cloudhal blocks rename --remote` no longer runs out of calls on Workers Free.** One request writes at most 80 nodes. The 200 it allowed made about 1,800 calls to D1 and R2, past the 1,000 a Free request has, so a larger rename stopped with an error part-way.
  - **`cloudhal gc --move-bodies --remote` on Workers Free copies 40 bodies a request instead of 13,** so a pass takes a third of the requests and of the D1 rows read.
  
  The Free tick (40 statements, one release), the sweep, the comment export pages and the bulk actions keep their sizes. They bound the CPU time and the rows written, not D1's queries.
- 7c17561: Dependencies: Tiptap 3.35.3 (an empty numbered list item in an article is now edited as a list instead of being kept as source, and quotes in link titles survive a save) and `@hono/node-server` 2.2.
- 2fa0865: RFC-0059 3a-E2 (#792): migration `0050_drop_snapshot_blobs` drops the `snapshot_blobs` table and its index. Nothing has written or read the table since 0.18.0 (#769); snapshot buckets (`bucket_blobs`) are the only media root. Site deletion no longer lists it.
  
  **Rollback:** once this migration has run, never roll back below 0.18.0. Releases before 0.18.0 write `snapshot_blobs` on every snapshot and release publish, and fail without the table. Rolling back to 0.18.x stays safe.
- a4b117f: The body sweep (`CLOUDHAL_GC` bodies, still `report` by default) keeps every release item's target and base body until the release is pruned, so a canceled, failed or published release's diff still reads them (#840). An import that runs longer than five minutes checks the bodies it found on the target again before its first write, and answers `gc_in_progress` (409) when the sweep took one meanwhile; running it again writes the body.
- 3ef174e: The retention sweep's body step reads its live set once a run instead of once per page of listed bodies (#910). A body named after that read is still found by the check inside the statement that marks it for deletion, which reads the whole set again on each page that has a candidate. On D1, an idle run over 4,500 bodies (5 pages) reads 40,706 rows instead of 212,518; with something to collect on every page, 236,038 instead of 399,738. A site with more than 200,000 live bodies is judged page by page, as before.
- 006d13c: The retention sweep's daily pass no longer reads every snapshot's manifest to check a day's new records (#968). It first reads only the snapshots taken since its last pass, and is done if they hold every new record. On D1, a daily pass on a site of 1,000 nodes with 60 new snapshots reads 42,000 rows instead of 2.0 million at 4,000 snapshots, and 36,000 instead of 509,000 at 1,000. It deletes no more than before. After an import, a squash, or more than a week without a pass, it reads every manifest as it did.
- a626588: The retention sweep's writer guard ends with the quarantine (#876; only with `CLOUDHAL_GC` bodies `on`). A snapshot, publish, release or import that brought back a just-collected body answered `gc_in_progress` until the next daily pass; it now goes through 15 minutes after the delete. The sweep records the time of the delete itself, not the start of its run.
- 913bdda: The retention sweep's bucket step no longer reads every snapshot's manifest when there is nothing to check (#904). With no record to verify and no mark left by a squash or an earlier run, it moves its watermark in one statement and is done. On D1, an idle run on a site with 200 snapshots of 1,000 nodes reads 457 rows instead of 102,514.
- 8c0478d: The snapshot diff names the publisher for their own changes when a publish leaves out nodes held by a scheduled release (#963). It said that nobody was recorded.
- d8e7faa: `repair_blocks` and `POST /api/sites/:siteId/broken-blocks/repair` always fit the 1,000 calls to D1 and R2 a Workers Free request has (#924). One call writes at most 50 nodes, whatever `limit` asks for. When more need a repair, the answer has a `nextCursor` and the next call goes on from it; what the answer names is written and in its snapshot, and the other nodes are untouched. Before, 200 broken pages made about 1,600 to 2,200 calls and 100 made up to about 1,100, so a large repair could stop with an error part-way, without its snapshot. `limit` still accepts up to 200 nodes to read. Studio's **Repair** goes on by itself.
- 99e818d: The snapshot squash no longer stops at sessions that may not fold (#973). When a run's first sessions were all named by an approval or a release, every later run tried the same ones again, and nothing behind them was ever folded. This could happen on the Free plan's budget, which has room for about nine sessions a run. A run now goes on after the sessions it has tried. If `history.squash` is changed while a run is at work, the snapshots it had left are judged later under the new setting, instead of being passed over.
- ba03d93: The first squash of a long history (`Site.history.squash`) reads rows in line with its length, no longer with its square (#969). Each fold looked through every snapshot of the site; it now finds its own by id. On D1, a site of 1,000 nodes with 4,000 snapshots reads 2.1 million rows instead of 5.0 million, and one with 1,000 snapshots 515,000 instead of 696,000. What is folded does not change.
- Updated dependencies [19e1bb5]
- Updated dependencies [5b4148c]
- Updated dependencies [2fa0865]
- Updated dependencies [49c355e]
- Updated dependencies [0d396f7]
  - @cloudhal/schedules@0.19.0
  - @cloudhal/storage@0.19.0
  - @cloudhal/core-contracts@0.19.0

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

- 8825395: Release pinning carries the retention sweep's writer guard (RFC-0059 3a, #815). The `release_items` insert of a new or re-pinned release now runs the guard over its pinned bodies in the same batch. When the sweep is deleting one of them, or holds it in quarantine, the whole insert rolls back and the call answers 409 `gc_in_progress` (retry in a few minutes), so a release never names a deleted body. `SqlScheduleStore.createRelease` and `repinRelease` take an optional `guard` (statements appended to their batch).
- bddd5db: #826: kit-mode sites no longer allow inline `<style>` elements. Kit mode is a project with `cloudhal({ kit })`.
  
  The site policy (`SITE_CSP`) changes from `style-src 'self' 'unsafe-inline'` to `style-src 'self'; style-src-attr 'unsafe-inline'`. `style=` attributes are still allowed.
  
  - **Design settings move to a file.** The site's design settings are served as `/_cloudhal/theme.<hash>.css`, from a route kit mode injects. `KitLayout` links this file instead of drawing an inline `<style>`. The file is immutable under its own name. A name from before a settings change still returns the current CSS, which is not cached. Previews get their draft settings: the Site Worker carries the preview token on the link.
  - **Comment CSS moves to `platform.css`.** The comment section's functional rules (outcome notes, honeypot, live region) are now in `platform.css`. Before, they were an inline `<style>`. Old theme copies get the same rules from `platform.css` as before, so they look the same.
  - **Astro inlines no stylesheets in kit mode.** It builds with `inlineStylesheets: "never"`.
  - **Theme hooks lose `<style>` elements.** A theme's `head` or `bodyEnd` hook has its `<style>` elements left out, with a warning, as inline scripts already were.
  - **Inline styles are still allowed in these places:**
    - projects outside kit mode, whose own layouts may still inline the design settings (the Site Worker and a static build's `_headers`);
    - a theme's status page document;
    - `cloudhal dev`'s report-only policy, because Vite serves stylesheets as `<style>`.
  
  In kit mode, Astro's `transition:*` directives and `client:*` islands emit inline style or script, which the site CSP blocks. Use `@view-transition` and `view-transition-name` in CSS instead.
  
  URL checks now share one rule. The interaction runtime's navigate action checks its URL with the same steps as the renderer's `safeHref`. That code ships as `surface.16.js`, and older names still serve it. The chrome's `safeHref` (`./kit-layout`) uses the same check, returning `#` where it refuses. It now refuses a protocol-relative `/\host` and accepts phone links and relative URLs.
  
  `@cloudhal/core-ts`: `RUNTIME_MODULES` lists `surface.16.js`, with `surface.15.js` as an alias.
- 269f255: Test helpers (#819, part of #814):
  - **`createTableReset` (`@cloudhal/storage/testing`).** It now empties every table that exists at reset time, including one a store creates on first use. When the cheap reset fails, it falls back to the full drop-and-migrate.
  - **`describeSiteGraphStore` (`@cloudhal/core-ts/testing`).** It takes an optional shard (`{ index, count }`), so a slow backend can run its part of the suite in several files. Its suites reset shared databases with `createTableReset`.
- Updated dependencies [2dc60bb]
- Updated dependencies [8825395]
- Updated dependencies [b7eb589]
- Updated dependencies [269f255]
  - @cloudhal/storage@0.18.0
  - @cloudhal/schedules@0.18.0
  - @cloudhal/core-contracts@0.18.0

## 0.17.0

### Minor Changes

- 78ef26c: The renderer reads node bodies by the site key as well as the global key (RFC-0059 3a-B1b, #775). Lazy entry bodies, query upgrades and the site node now read through `readNodeBody` in `BODY_KEY_ORDER`, the same as every other reader since #774. `readBodies` and `fullEntries` take a required `siteId`. Bodies are still written to the global key, and reads still try it first, so a read costs one blob call as before.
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
- Updated dependencies [adf4ea9]
- Updated dependencies [7deb121]
- Updated dependencies [22373dd]
- Updated dependencies [5d39ee3]
- Updated dependencies [caf59e1]
  - @cloudhal/core-contracts@0.17.0
  - @cloudhal/storage@0.17.0
  - @cloudhal/schedules@0.17.0

## 0.16.0

### Minor Changes

- ae4d57b: Site bundles and archives @2 (RFC-0059 phase 1c-3, #690). `exportSite(…, { format: "cloudhal.site-bundle@2" })` writes each snapshot as its Snapshot v2 header with its tree (`root`, `tree`, `node_count`, `body_bytes`) and the trees' records once in `buckets`; a snapshot without a tree is converted with `snapshotV1ToV2`, and one that cannot be (`root = 'invalid'`, a missing body) stays a v1 row. `importSite` takes `@1` and `@2`: an `@2` bundle's trees are checked against their records, and either format's snapshots are written with trees built by the target, oldest first on the previous one. `exportSite` still answers `@1` by default. `cloudhal export` writes `cloudhal.site-archive@2` (a `buckets/NNNN.ndjson` part) by default, `--format @1` the older format for one more minor; `cloudhal import` reads both. The admin API serves `GET /api/admin/features` (`bundles`) and `GET …/bundle?format=`; `cloudhal push` and `pull` use `@2` only with a deployment that lists it.
- 568aa3c: Media roots from snapshot buckets (RFC-0059 §4.2, phase 3a-A, #763).
  
  - **Storage:** migration `0046_bucket_blobs` adds `bucket_blobs (site_id, bucket_hash, asset_id, sha256)`, `snapshot_buckets.blobs` (NULL until a record's rows are recorded) and two partial indexes, on SQLite, D1 and Durable Object SQLite.
  - **Core:** every snapshot writes the `bucket_blobs` rows of the bucket records it adds, in its own batch, from the asset bodies it already reads. Release apply takes them from the pinned items' blobs and copies unchanged assets' rows from the base bucket by asset id. `backfillBucketBlobs` records the rest (buckets from before the migration, imports, the tree backfill), budgeted and resumable. `collectMediaGarbage` moves to `media-gc.ts` (same API) and also keeps blobs named by `bucket_blobs` or pinned by a release that can still publish: a draft or scheduled release no longer loses a pinned asset's bytes after its node is deleted. Site deletion removes the rows. `snapshot_blobs` is still written.
  - **Cloudflare:** the admin Worker's `snapshots.blobs` system job, every five minutes at :x4 and :x9. On Workers Free it looks at up to 100 records within 12 statements; on Paid, up to 2,000. Self-host runs it on workerd's cron.
  - **CLI:** `cloudhal studio` runs the backfill once at start, after the tree backfill.
- 7e5ee0a: Index packs and entry bodies by hash (RFC-0059 phase 2b, #675). A site whose loaded bodies pass 8 MB (`LAZY_BODY_BYTES`) is served lazily: the snapshot source loads index packs (`index/<siteId>/<packId>.json`, grouped like render packs, with their own Gᵢ in `groups.json`'s `index: {g, bytes}`) holding pages, menus, assets and the other small nodes in full and every entry as an `EntryRecord` (§3's fields always kept, other values up to 200 bytes, about 4 KiB at most, reading minutes and asset refs), and reads an entry's body by hash only for its page, the feeds and queries on fields a record left out (`entryBodies`, `IndexFieldMissingError`, `needsPerson: "index_field_missing"` past 200 reads or 16 MiB). Bodies go through the isolate's one 16 MiB cache, shared with packs and dropped first, and the edge Cache API (at most 2 calls a request). A publish writes index packs past 6 MB (`writePublishPacks`), a missing group is rebuilt from the render packs and written back after the load, and deleting a site deletes `index/<siteId>/`. A source now opens from the snapshot's header and leaves instead of the whole snapshot, resolving loads no bodies, and `search.json` and the locale links read the site node alone (`siteOnly`). `entryReadingMinutes` reads a record's minutes; the starter's `EntryList` uses it. `CLOUDHAL_LAZY_BODIES=always` forces lazy mode in `cloudhal dev` and on the Site Worker.
  
  **Theme authors:** on sites past the lazy threshold `entry.body` is not loaded in listings; use `entryReadingMinutes` for reading time on list cards. A theme that counts words in `entry.body` there shows 1 minute. Entry pages and feeds still get the full body. Check a theme with `CLOUDHAL_LAZY_BODIES=always cloudhal dev`.
- be12c6d: Index scopes per locale (RFC-0059 2b follow-up, #762). A publish past 6 MB now cuts a lazy site's index into scopes: `base` (pages, menus, assets and the other small nodes), `routes` (one row per entry: id, locale, collection, slug, status, translation group, gates and asset refs, plus each translation group's members), one scope per locale with that locale's entry records (unchanged) and the derived gates the writer computed, and on a site with more than one locale a `links` scope (each default-locale entry by its path, with its versions in the other locales, in small groups of about 16 KB). A root pack per snapshot names the site, each scope's packs, the snapshot's coming gate instants and its asset gates; `packsNamedBy(rootPack)` returns the pack keys a root names, for the retention sweep. `groups.json`'s `index` keeps 2b's `{g, bytes}` beside each scope's cut (`index.base`, `index.routes`, `index.links`, `index.locales`).
  
  A page loads `base` and its own locale. A translation's derived expiry comes with its record, so a page never reads its originals' locale. Hreflang alternates, entries by id and a menu's links into another locale read one `routes` group each, and a page in another locale reads the `links` groups of the paths it links to (`linkLocalizer`'s new `prepare`, awaited by the locale middleware and the search route through `localizeLinksAsync`). The sitemap and reference conversions read every locale. Each locale's parsed view, and each parsed `routes` and `links` pack, is an entry of the isolate's one 16 MiB cache counted at its estimated heap size (`heapBytes`, `sampledHeapBytes`), so an isolate serving every locale stays bounded; records share the short values they repeat (site id, author, term ids). One edit writes `base`, the root and one group of the edited entry's locale; an original's new date also rewrites its translations' locale groups. A pointer without scope cuts still reads 2b's `v: 1` packs; the next publish past 6 MB writes the scopes, and a missing scope pack is rebuilt from the render packs and written back. New: `ScopedIndex`, `writeScopedIndex`, `packsNamedBy`, `EntryRoute`, `LinkTarget`, `viewCacheKey`, `parsedCacheKey`, `heapBytes`, `sampledHeapBytes`, and the optional `GraphSource.translationGroup` and `localizedLinks`.
- 6d6d981: RFC-0058 phase D7: live article bodies can be turned on. `bodies` joins `LIVE_SELECTABLE`, so `PUT /api/sites/:siteId/live/settings` accepts `{ "live": "bodies" }` and `GET` lists it among the `levels`. `level_unavailable` stays for a level a later release holds back, and `LiveSettingsStore` takes a `selectable` option to narrow the list. Studio's Site settings › Live presence offers a fourth choice, **Edit articles together live**: everyone types in the same article body at once, sees the others' carets, and the body is saved as they go. Its words are drafted in every language and await review. The `live-collaboration` skill now covers live bodies: agents keep block-level `edit_body`, read the body from the room, and act on `save_refused`.
- 829da91: Render packs (RFC-0059 2a, #674; ADR-0060 as amended on 2026-12-12). A published snapshot's bodies are stored in pack groups, `packs/<siteId>/<packId>.json`. G groups, a power of two in 1–256, are sized from the site's body bytes so that a group averages about 512 KiB (`PACK_TARGET_BYTES`), with hysteresis. A bucket's group is the top bits of its key, and a pack's id is the hash of its leaves, so snapshots share packs. The site's G is recorded in `packs/<siteId>/groups.json`.
  
  - A publish writes only the changed groups, and nothing is written under `bundles/` any more.
  - Reads go through a per-isolate LRU of pack bytes, `packCache`, capped at 16 MiB (`PACK_CACHE_BYTES`). Cached packs count against the load budget.
  - New modules:
    - `packs.ts`: `PACK_KINDS`, `packKey`, `readPacks` and `writePacks`.
    - `packs-layout.ts`: `groupCount`, `groupOf`, `packGroups`, `nextLayout`, `readLayout` and `writeLayout`.
    - `packs-cache.ts`.
    - `packs-snapshot.ts`: `snapshotLeaves`, `readSnapshotPacks` (with a per-group `fill`) and `writeSnapshotPacks`.
  - New store methods: `readSnapshotPacks` and `writeSnapshotPacks`.
  - `readSnapshotBundle` reads complete packs first, then an old bundle. `writeSnapshotBundle` is deprecated and writes packs.
  - Site deletion removes `packs/<siteId>/`.
- b5d00ff: RFC-0059 §1.6 (#692): restore one page or article to an earlier version. The MCP tools `node_history` (`content:read`: what each snapshot did to one node, newest first, with the body hashes, paged by `cursor`) and `revert_node` (`content:write`, own-limited for articles like `update_entry`; pages need full `content:write` like `update_page`), and `GET /api/sites/:siteId/nodes/:nodeId/history` and `POST /api/sites/:siteId/nodes/:nodeId/revert` (`{ hash, rev }`). A revert writes the body at `hash`, which must be an `added` or `changed` row of the node's `node_history`, back to the working copy through the normal writer (CAS on `rev`, own limits, catalog and form checks) and takes a snapshot (`cloudhal.revert` metadata over MCP). History is never rewritten. Deleted nodes and other kinds are refused. core-ts adds `historyEntry` (one indexed read over `node_history`) and `revertTarget`/`isNodeHash`.
- 4f9e1dc: A run's branches can be read for review (RFC-0058 E7, #724). `BodyProposals.list` and `PageProposals.list` take `runId` (a run, or a run and its child runs) and list those runs' open proposals on the partial run indexes; `SqlSessionRuns.descendants` reads a run and the runs nested under it (4 levels, 200 runs, `truncated` past that); `proposalBlocks` reads a body proposal per block, each block's markdown now and after its operations or why they no longer apply. Over REST, `GET …/proposals?runId=` and `GET …/page-proposals?runId=` include the run's child runs and name them in `runs`, and `GET …/proposals/:proposalId/blocks` serves the per-block read (`content:read`).
- 3229fd7: Runs to review (RFC-0058 E10, #727). `GET /api/sites/:siteId/proposals/runs` (`content:read`) lists the runs whose open proposals, body or page, wait for a person, each child run grouped under the run whose review covers it, newest first, with its label, kind and state where the run store knows them, the agent of its newest proposal, and how many proposals, runs and articles or pages; paged by `limit` (at most 50) and `cursor`, with `total` and `truncated`. The answer carries the site's live `level` and lists nothing below `coordination`. Bounded at every step: core-ts's `openRunRows` reads at most 1,000 open run-filed proposals of each kind on the partial run indexes, and schedules' `SqlSessionRuns.roots` finds the run whose review covers each run by walking up `parent_run_id` by primary key, 4 levels at most.
- 9089594: Node bodies are read under both their global key and their site key (RFC-0059 §4.3, 3a-B1, #765). The new `node-bodies.ts` names the keys and reads them. `nodeBodyKey(siteId, hash)` is `nodes/<siteId>/<hash>.json`, `globalBodyKey(hash)` is `nodes/<hash>.json` and `nodeBodyPrefix(siteId)` is `nodes/<siteId>/`; each checks its inputs and throws on a bad hash or site id. `readNodeBody`, `headNodeBody` and `readNodeJson` try the keys in `BODY_KEY_ORDER`, the one place the order is set; `nodeBodyKeys` lists a body's keys in that order. In this minor the global key comes first, because every body is still written there. The site key is read only when the global key holds nothing, so a body that a later minor wrote is still found during a deploy or after a rollback. An optional `onRead` counts each blob call, including that second one.
  
  `SiteGraphStore.readSnapshotNode(ref, siteId)` now requires the site id. `SnapshotReader.readSnapshotNode` and `snapshotFormChanges(store, siteId, diff)` take it as well. Every body reader in core-ts, the API and the MCP server moved to the helpers: snapshot reads and diffs, exports, restores and imports, bundle and pack reads, release apply, automations, the tree backfill and cache purges. `readBodies` takes an optional `siteId`. Without it, `readBodies` reads only the global key; the renderer passes `siteId` in a later release.
  
  The MCP server's `nodeVersion(graph, siteId, ref)` takes the site id; the helper now lives in `release-nodes.ts` and `schedules.ts` re-exports it. These functions take the release's site with its items as `{ release, items }`, where they used to take only `items`:
  
  - `approvalProblem`;
  - `notOwnRelease`;
  - `autoReleaseVerdict`.
  
  `releaseRiskFor` and the `release*` facts take `siteId`.
  
  **Bodies are still written to the global key only.** Writers, and the `head` checks that skip bodies already stored, are unchanged, and a read still costs one blob call. Site-keyed writes come in a later minor (#766), after every reader can find them. That minor also makes the site key the first one read.
- eb54d35: Deleting a site removes all of its own objects (RFC-0059 3a-D, #768).
  
  - **Node bodies:** the site's bodies under `nodes/<siteId>/` are now removed too. Global `nodes/<hash>.json` bodies may be shared with other sites, so they stay.
  - **Objects before rows:** `deleteSiteData` deletes objects first, through `listPage`/`deleteMany` where the store has them. It takes `{ maxObjects }`. When the budget runs out, it answers `more: true` before touching any row, and calling it again continues.
  - **Admin API:** `DELETE /api/admin/sites/:siteId` deletes at most 5,000 objects per call and answers `202 { more: true }` while objects remain.
  - **CLI:** `cloudhal site delete --remote` repeats the call until the site is gone.
- 8caf1b9: `SnapshotRefs.leaves(id)` answers a snapshot tree's leaf buckets (key, hash, count, bytes) in key order without reading their refs, with sub-manifests resolved; `leafEntries` is the same read over a manifest (RFC-0059 2a prep, #755). Render packs (#674) key on these.
- 2321644: Snapshots are served as version 2 headers (RFC-0059 §5.2, phase 1c-2, #689).
  
  - **What changes in the answers.** `GET …/snapshots` and `GET …/snapshots/:id` answer a Snapshot v2 header: no `nodes`, and a `refs` that names the snapshot's tree by root, count and bytes. So do the write routes that answer a snapshot: snapshots, rollback, menus, taxonomies, terms, redirects and page-proposal accept. A snapshot the tree backfill has not reached yet is still answered as the v1 snapshot it was written as.
  - **Reading the refs.** `GET …/snapshots/:id/refs` (`site:read`) pages through a snapshot's refs a few buckets at a time. It takes an opaque `?cursor=` and `?kind=` (repeated or comma-separated).
  - **The v1 shape for one minor.** `?include=nodes` on the list and on the get answers v1 with every ref inline, for one minor.
  - **MCP.** The snapshot summaries of write tools, `create_snapshot`, `list_snapshots`, `publish` and `rollback` gain `refs`. `list_snapshots` now reads headers only.
  - **core-ts.** `SnapshotRefs` gains `served`/`servedList`, `summary`/`summaries`, `v1`/`v1List` and `page`; `NODE_REF_KINDS` and `decodeRefCursor` are exported.

### Patch Changes

- 39578f5: Accepting a body proposal while people edit that body live no longer fails with a `409 conflict` (#725). Accept is an outside write to the body's room (RFC-0058 §5): the room stores the people's unsaved typing first, which moved the body's `rev` on after the accept had read it. `BodyProposals.accept` now reads the body again and applies the chosen operations once more (three tries in all). The operations' block hashes still guard every block they name, so a block someone is typing in makes the proposal `stale` instead of being written over.
- 7fe4d90: Accepting only some operations of a run branch now checks each chosen operation's block unless an earlier chosen operation names the same block, so a block a person changed since the branch was filed marks the proposal stale instead of being overwritten (#717).
- 70dee03: Accepting or previewing a run branch takes the whole branch (#739). A body proposal whose `landing` is `run_branch` now applies up to `BRANCH_OPS_MAX` (2,000) chosen operations in one accept or preview, and the per-block view (`proposalBlocks`) no longer reports a group of more than 50 operations as `invalid` for it. `applyBodyOps` takes the cap as an option (`{ maxOps }`, default `MAX_BODY_OPS`). Every other path keeps 50 operations a call: `edit_body`, `PATCH …/body`, and ordinary proposals.
- Updated dependencies [5fcb093]
- Updated dependencies [568aa3c]
- Updated dependencies [4f9e1dc]
- Updated dependencies [3229fd7]
- Updated dependencies [12b6d85]
  - @cloudhal/storage@0.16.0
  - @cloudhal/schedules@0.16.0
  - @cloudhal/core-contracts@0.16.0

## 0.15.0

### Minor Changes

- c5adfb1: RFC-0058 phase D6: others' carets in a live body, filtered by viewport. A room now keeps a view of its presence per person: someone whose presence names a `viewport` gets full carets (`at.range`) only for people in those blocks and the ten nearest (`NEAREST_CARETS`), and everyone else as their block (`at.block`, filled in from the caret's position), which Studio counts per block; a person with no viewport, a viewport naming blocks the body does not have, or a room with no live body gets every caret as before. In a live body each person gets at most one presence batch every 100 ms (ten a second), on Node and on workerd; a room with no live body keeps its 50 ms batch. No contract change: the room reuses `presence.viewport`, `at.block` and `at.range`. `@cloudhal/core-ts/live` exports `PresenceViews`, `BlockPlaces` and `NEAREST_CARETS`, and `PresenceRoom.flush()` returns each connection's own presence frames as `views`; `@cloudhal/core-ts/body-doc` exports `blockPlaces`, and `@cloudhal/mcp-server`'s `RoomBody` its `places()`. Studio's body editor draws others' carets and selections in their colours, an outline on a block an agent works in, a heat strip per block and a gutter of who is in which block.
- 84c1d08: RFC-0058 §4 (#619): people with own-only rights write live. The `/live` join gives `edit` access to a person holding `content:write:own`, or `content:draft:own`, on an article REST's entry writer would let them update (`checkEntryLimit`: theirs, and under `content:draft:own` never published and still a draft or in review), with a grant naming the article's author as the join judged it (`LiveOwnGrant`, signed in the `Cloudhal-Actor` header and kept in the socket's attachment on Cloudflare). Pages, menus, terms, the site, someone else's article and a published one under `content:draft:own` still view; agents are unchanged. The room checks every write under a grant against the article it holds as the write applies (`ownRefusal` in `@cloudhal/mcp-server/live-room`): field sets and body steps inside the room's queue, claim frames (`claim`, `release`, `takeover`, `stop`) before the coordination takes them (`ownClaimRefusal`), and a page `patch` never carries one. A refused write answers `rejected` with REST's code (`not_own`, `draft_only`), then `notice {code: "rejoin"}`, and closes the connection (1012), so Studio joins again, as a viewer once the article is no longer theirs. No contract change. `@cloudhal/core-ts/live` exports `LiveOwnGrant`, `isOwnGrant` and `ownGrantOf`; `@cloudhal/api`'s `accessOf` is now `admissionOf(c, ref)` (async, `{access, own?}`), and `LiveJoin` carries `own`.
- 4dedce6: The Snapshot contract now has two versions, phase 1c-1 of RFC-0059 (#688).
  
  `snapshot.schema.json` is a `oneOf` on `schemaVersion`:
  - `1` is today's shape, with `nodes` inline.
  - `2` names the node refs by a tree, `refs: { format: "tree/1", root, count, bytes }`, and can carry `squashedInto`.
  
  `reason` and `label` are now the shared `SnapshotReason` and `SnapshotLabel`. The generated type `Snapshot` is `SnapshotV1 | SnapshotV2`. Code that reads `nodes` narrows on `schemaVersion` or uses `SnapshotV1`. Rust gets an untagged `Snapshot` enum.
  
  `snapshotV1ToV2` (core-ts) is the first forward migration. It builds the tree with the format the store writes, and refuses a ref whose body size it was not given.
  
  **Nothing writes or serves version 2 yet.** The store, the REST API, MCP and archives still produce version 1. So this release changes no stored data, and rolling back past it is safe (RFC-0046 §8).
  
  Version 2 starts in 1c-2 (REST and MCP headers) and 1c-3 (archives `@2`). That opens RFC-0059's one-minor window for version 1 responses.
- 71e5c84: Snapshot reads by what the caller needs (RFC-0059 phase 1a, #671). `store.snapshotRefs` (`SnapshotRefs`) has these methods:
  - `header(id)` and `headerOf(siteId, id)`: the snapshot without its node refs.
  - `headers(siteId, { reason, runId, releaseId, migration, migrationId, limit })`: newest first, filtered on indexed columns.
  - `ref(id, nodeId)`: one ref.
  - `refs(id, { kinds, ids })`: all refs, or the matching ones.
  - `diff(fromId, toId)`: the refs one snapshot adds, removes or changes against another.
  
  SQLite picks the asked part out of the stored snapshot, so the rest is never sent back or parsed. Callers that only checked that a snapshot exists, needed one node, or filtered on metadata now use these methods. This covers the entry writers' live-version check, publish and rollback, the hold checks, the expiry check, broken blocks, and the REST, MCP and form-publish checks.
  
  Migration `0042_snapshot_columns` adds virtual generated columns over the snapshot body, with indexes: `reason`, `run_id`, `release_id`, `migration` and `migration_id`. There is no backfill. Release recovery and the tags, media and field-operation reverts now find their snapshots by index. Before, they scanned every snapshot body or read up to 1,000 whole snapshots. `getSnapshot`, `latestSnapshot` and `listSnapshots` are unchanged.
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
- e3b28af: Snapshot ref trees, phase 1b-1 of RFC-0059 (#672).
  
  Migration `0043_snapshot_trees` adds the `snapshot_buckets` table and four columns on `snapshots`: `root`, `tree`, `node_count` and `body_bytes`.
  
  **What a tree is.** A snapshot's refs are split into up to 256 buckets. A node's bucket is the first byte of the SHA-256 of its id. Each bucket also records the byte length of every node it holds. A bucket with more than 4,096 refs splits by the second byte. The manifest is stored in the snapshot row, and its SHA-256 is the snapshot's root.
  
  **Who writes trees.** `SnapshotEngine.create` and release apply now write a tree along with the inline `nodes` list. An edit writes only the buckets it changes. Release apply also records `node_history`.
  
  **Which snapshots get one.** A snapshot gets a tree when its parent has one, or when it has no parent. A site whose latest snapshot predates trees keeps writing rows without one until the backfill (1b-2) reaches it.
  
  **Reads.** `snapshotRefs.ref`, `refs` and `diff` read the tree when there is one. A single ref then reads one bucket. The new `snapshotRefs.treeRefs` returns refs with their byte counts.
  
  **Unchanged.** Every row still carries `nodes` in `body`. Readers from the previous release, and a rollback to it, keep working. Snapshot contracts are unchanged.

### Patch Changes

- f9e2b98: Term merges, term retirements (a rejected proposed term included) and the tags-to-terms migration now tell live rooms about the entries they rewrite. Before the change, the store asks the rooms of those entries, the same way a page or entry save does. After it commits, rooms holding a changed entry get a `changed` frame and keep their unsaved edits on top. Before this, such a room kept showing its old draft until its next save, which then failed with a 409. A slow room never fails or holds up the write. Applying a scheduled release writes no page or entry draft, so it has nothing to tell.
- ad4e395: RFC-0058 (#627): a page room tells its people when it files a page proposal. `LiveNotice` gains `proposal_filed {proposalId, by}`, and the `notice` frame gains an optional `proposalId`. Both are additive. When a room files an agent's `patch_draft` as a page proposal, or adds it to the run's branch on the page, the room's next batch carries the notice to everyone in the room, on Node and on workerd. Listeners never hear it, and the agent still gets `downgraded_to_proposal` in its reply. `@cloudhal/mcp-server/live-room` exports `roomFrames`, the batch's frames from the room's writes, which both runtimes now send, and `proposalFrames`. Studio's page editor asks for the page's proposals again as soon as the notice arrives. Its poll is now a 60 s fallback instead of 20 s.
- b1cef23: RFC-0058 §6 (#626): deciding a page proposal is a compare-and-swap on its status. Accepting writes the page only while the proposal is still `open`, checked in the page's own CAS statement, and the decision follows in the same `batch()`; so of two people accepting at once, or an accept racing a reject, one decision applies and the other applies nothing. The loser, and any decision on a proposal that is no longer open, gets `ProposalError` code `proposal_decided` (409 `proposal_decided` from `/api/sites/:siteId/page-proposals/:id/accept|reject`; before, a decided page proposal answered `not_open`, and an accept that lost to a reject could still have written the page). `NodeWriteOptions.guard` is the new hook: a condition a page or entry write's own CAS also requires. Studio words `proposal_decided` and asks the proposal list again.
- Updated dependencies [ad4e395]
- Updated dependencies [4dedce6]
- Updated dependencies [71e5c84]
- Updated dependencies [8ac9694]
- Updated dependencies [e3b28af]
  - @cloudhal/core-contracts@0.15.0
  - @cloudhal/storage@0.15.0
  - @cloudhal/schedules@0.15.0

## 0.14.0

### Minor Changes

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
- e868322: Catalog 1.1's other P3 upgrades (RFC-0052 §6, #413 P3b), all optional and additive, so `node scripts/catalog-compat.ts --check` still calls catalog 1.1 a minor change. New props: Accordion `exclusive`, Divider `decorative`, Dialog and Drawer `description`, Select `placeholder`, Slider `valueText` (bindable), and TextField and NumberField `error`. New parts: `dialog-description`, `drawer-description`, `select-placeholder`, `text-field-error` and `number-field-error` (the field helper, beside each field's `help`), and the Carousel's `marker` with the `current` state. Button's root declares the `pending` state and the kit word `sending` (`strings`), for RFC-0053's form module. The golden file's `runtime` section moves the carousel module to `/_cloudhal/carousel.4.js` (earlier names kept as aliases) and adds the `slider` module, which binds `slider-control` and `slider-value`.
- c86686e: Catalog 1.1 (RFC-0052 §6, #413 P3a). `CATALOG_VERSION` is `1.1`. Tabs gain an optional `label` prop (the tablist's accessible name) and Tabs and TabPanel gain their markup-2 parts: `tabs`/`tabs-list`/`tabs-tab` and `tabs-panel`/`tabs-panel-label`, with the `selected` state, the `--ch-active-tab-*` variables and horizontal orientation; markup 2 drops the radios and the panels wrapper. Tabs bind the new `tabs` runtime module. The golden file records markup 2 and the module, and `node scripts/catalog-compat.ts --check` names the bump as a minor change. Markup 1 is unchanged.
- c83a7ac: Every built-in primitive now says what it is for and documents itself (RFC-0054 P4a). Specs carry an `intent` (the reader's need, what to use instead, other names) and `docs` (summary, accessibility, behaviour without JavaScript), and every prop a description. The package ships the generated catalog reference as `@cloudhal/core-ts/docs/catalog/*` (`llms.txt`, one page per component, the built-in catalog manifest), and `./surfaces` exports the renderers (`catalogDocFiles`, `componentDoc`, `catalogLlmsTxt`, `componentsByIntent`) with `JOBS` and `TOPIC_IDS`.
- 71f55df: Refusals rank alternatives by intent, say why, and hand a person what only a person can fix; common other component names work at write time (RFC-0054 P4d).
  - `PatchIssue` gains `reason` (`unknown_component`, `unknown_prop`, `wrong_child`, `missing_id`, `overlay_target`, `pattern`) and `needsPerson` (`{ code, action }`); catalog findings gain `needsPerson` for `catalog_unsupported` and a theme's omitted primitive.
  - Alternatives are ranked in one place (`rankAlternatives`): a removed entry's replacement, an alias's target, the primitives whose `suggestFor` lists the name, then edit distance. "Slideshow" now offers Carousel first, each name with what it is for, and the message names the catalog version.
  - Unknown props list each prop with its kind and ask "Did you mean …?" when one is close; a wrong child gets the literal wrapper to copy; a value outside a known pattern gets the form in words and, when plain, the fixed value.
  - Aliases `Input` → `TextField` (`type` → `kind`), `SegmentedControl` → `Toggle`, `Separator` → `Divider` and `Collapsible` → `Disclosure` (`title` → `summary`) are repaired at write time and reported; they are never stored. `cloudhal doctor`'s `block_name_shadows_primitive` also warns about a theme block named like an alias.
  - `patch_draft` and `get_catalog` describe planning one call per change and choosing by intent; MCP refusals with `needsPerson` say to stop and tell the person. Build chat shows those to the person instead of sending them back to the model.
- 740ddf3: CheckboxGroup, in local mode (RFC-0053 P6b-2, stage A; catalog 1.2, experimental).
  - **CheckboxGroup.** A fieldset of 2–12 native checkboxes under a legend. The values of the ticked options are written as a list to the path `value` is bound to, in the options' order. Props: `minItems`, `maxItems`, `help`, `invalid` and `error`. Once `maxItems` boxes are ticked, the others are disabled. A check refuses repeated option values and counts that don't fit (`minItems` ≤ `maxItems` ≤ the number of options).
  - **`surface.15.js`** (`surface.14.js` stays an alias) ticks each box from the bound list and writes the list when the reader ticks one.
  - The field is a `FORM_CONTROLS` member, the `forms` and `inputs` prompt topics name it, and the platform CSS styles it by `data-slot` only.
- af5457c: Five display primitives in catalog 1.2 (RFC-0055 P5d), all `experimental`, all complete with scripts off and none writing structured data.
  - `Timeline`: 1–24 dated events (`date` as 2024, 2024-05 or 2024-05-17 by a fixed catalog pattern), or a binding to an entry list or data list where an entry's `published` and `summary` fill in; dates formatted on the server in the page's language (UTC) by their own precision or `dateStyle`; titles become headings with `level`.
  - `Progress` and `Meter`: `role=progressbar` / `role=meter` with `aria-valuemin`, `aria-valuemax`, the clamped `aria-valuenow` and an `aria-valuetext` (`valueText`, a percent, a number with its unit, or the kit's "3 of 5") in the server's HTML; Meter's low, high and optimum regions computed there. Checks refuse ranges that can't be read; repair clamps a written value.
  - `Rating`: a read-only star score drawn to the nearest half, named "Rated 4.5 out of 5" and counted "128 reviews" with plural forms in every language; repair rounds to a half. Never `AggregateRating`.
  - `Avatar`: a photo cropped square around its focal point, or initials chosen on the server (`Intl.Segmenter`, never `onerror`), the `user` icon when the name has no letters; decorative when `showName` shows the name beside it.
  - Kit strings `valueOf`, `ratingLabel`, `ratingCount` in every language. Live redraw of a bound Progress or Meter value comes later; today it is the server's value.
- 8394dee: Every field takes the props reader forms need (RFC-0053 P6c, stage A; catalog 1.2).
  - **`name`, `required`, `autocomplete`.** TextField, TextArea, NumberField, DateField, Select, RadioGroup, Checkbox, CheckboxGroup and Switch all take:
    - `name`: lowercase letters, digits and `_`, at most 32 characters. `website` is reserved. It is not drawn until stage B's Form.
    - `required`: the native attribute. The browser marks an empty field once the reader has been in it (`:user-invalid`), and screen readers say "required". A CheckboxGroup's `required` draws nothing yet.
    - `autocomplete`: on the fields whose control takes the attribute (TextField, TextArea, NumberField, DateField, Select), from a closed list of 18 tokens with no password, card, one-time-code or username token.
  
    All nine fields are now `FORM_CONTROLS`.
  - **TextField** `kind` adds `tel` and `url`. TextField and TextArea take `minLength`.
  - **Closed by tests.** A test lists the input types each renderer can emit; none can be password, file or hidden. The compat gate fails if the catalog or the golden file grows a regex, validator, action, endpoint or URL prop, or a `format: "regex"`.
  - **Build eval.** A new `age` brief, and the design pass fills an empty DateField with a sample day.
- 5d1812f: Reader forms' first fields, in local mode (RFC-0053 P6b, stage A; catalog 1.2, experimental).
  - **TextArea.** Several lines the reader types, written to the path `value` is bound to with line breaks kept (`rows` 2–12, `maxLength` up to 5000, `help`, `invalid`, `error`). TextField's suggestions no longer point a "Textarea" at it.
  - **DateField.** A native date input whose day is written as `YYYY-MM-DD`, for `daysBetween` and `age`. `min` and `max` are days too, checked by the new `date` prop format (`isDay`).
  - **Fieldset.** A native fieldset whose legend is its label, with an optional help line, around related fields.
  - Both fields set `traits.formControl` (`FORM_CONTROLS`), which stage B's form checks will read. The new `forms` prompt topic (204 tokens) holds their rules. The platform CSS styles them by `data-slot` only, so older theme copies gain these rules and nothing they draw changes.
- 02f56f5: `form.1.js` (RFC-0053 §3, RFC-0057 P7e). A surface that holds a Form loads the new form module. It posts the answers as JSON with a proof of work, solved off the page's thread in a worker that is the module itself. It keeps the submission id until a post is received, so a receiver can drop a repeat. While the post is pending, the send button shows "Sending…". Field errors are marked by code (`aria-invalid`, a `form-field-error` part, the new kit words `formFieldMissing` and `formFieldInvalid`, drafted in every language), and focus moves to the first one. The notes show as they do without scripts. Only a same-site redirect is followed. `@cloudhal/comments` exports its solver as `./client/solver` for the build.
- 67ceb39: The `Form` primitive and form mode (RFC-0053 §1 stage B as amended by RFC-0057; catalog 1.2, experimental). Forms stay dark: they are drawn disabled until a later phase turns posts on.
  
  - **`Form`.** It takes `purpose` (`contact`, `feedback`, `quote` or `rsvp`), `submitLabel`, `successMessage`, `privacyHref` and an optional `redirect`; both paths use the `path` format. Its children are the fields and their text.
  - **Form mode.** A field inside a Form is in form mode:
    - Its `name` is required, unique within the Form, and drawn as the attribute.
    - It is written out, never bound or computed, and may start empty.
    - It has no `visible`, and nothing is ticked in advance.
  - **What a Form may hold.** Only `Stack`, `Grid`, `Fieldset`, `Heading`, `Text` and 1–30 fields. Never a Button, Link, overlay or another Form.
  - **Deny-list.** It scans every text of the Form and its fields, field names included. A hit is refused with reason `form_sensitive_text` and is never repaired.
  - **Helpers.** `checkSurface` runs these checks. `formMembers` and `formModeIds` are exported. `isInteractive` no longer counts fields inside a Form, so a surface with only a Form loads no interaction runtime.
  - **Markup.** A native `<form method="post" action="/__cloudhal/forms">` that works without scripts:
    - The ref it posts under (`<node>:<surface>:<component>`) is the send button's `_form` value, so no hidden input is drawn.
    - It draws a `website` trap field out of sight and a privacy link.
    - It draws the sent, error and busy notes, shown by `:target` when a post returns to `#<id>-sent`, `-error` or `-busy`.
    - Its fields are disabled until the site takes posts (`MediaContext.forms`); a preview says why.
  - **Pages.** They pass their node id through `MediaContext.forms`. The footer region does not, so its Forms draw disabled.
  - **Words.** New kit words `formError`, `formBusy`, `formOff`, `formPrivacy` and `formTrap`, in every language. These are AI drafts awaiting review.
  - **CSS.** The platform CSS styles the Form by `data-slot`, so older theme copies gain these rules only.
- f180f4f: Reader form destinations are a person's (RFC-0057 §6, P7c-2):
  
  - **Settings routes.** `GET`/`PUT /api/sites/:siteId/forms/settings` (CAS on `rev`), `POST …/forms/destinations/:destinationId/secret` (a new signing secret, shown once) and `PUT`/`DELETE …/forms/settings/secrets/turnstile`. They need `site:settings` and a person; agents never list or change a destination. They are mounted when `ApiDeps.forms` is set, and `/api/instance` reports `features.forms`.
  - **Recent sign-in.** Changing the destinations, or making a signing secret, needs a sign-in from the last 15 minutes (403 `fresh_sign_in_required`). Sessions carry `Principal.signedInAt`. Audit rows name a destination by id and provider only, never its address or secret. A removed destination's secret is deleted with it.
  - **Publishing.** A publish that adds or changes a Form is refused while the site's forms are off (`forms_off`) or no destination names the Form (`forms_no_destination`). Both are "needs a person" refusals: 409 over REST, a denial over MCP, checked again when an approval is carried out. `formsPublishProblem` in `@cloudhal/forms` and `formRefOf` in `@cloudhal/core-ts` hold the rule.
  - **Local.** `cloudhal studio` and `cloudhal mcp` use the project's form settings; secrets are sealed with `CLOUDHAL_FORMS_KEY`, else `<dataDir>/forms.key`, which Studio creates.
- abace72: Newsletter Forms with double opt-in and no table (RFC-0057 §8, P8c): the `newsletter` purpose and its notice, the platform's consent box, a sealed 48-hour confirmation link mailed through `FORMS_CONFIRM_EMAIL`, and `GET`/`POST /__cloudhal/forms/confirm`; nothing reaches a destination until the reader confirms.
- 1bfbf82: Reader forms need a person (RFC-0053 §6, kept by RFC-0057 §6):
  
  - **A new scope, `forms:write`.** Adding or changing a Form, or any text, field or purpose under it, needs it. Editors and up hold it. Agent keys hold it only when a person grants it; no mode includes it by default.
  - **`formSignature`.** It covers a Form and everything it holds, as written. `surfaceForms`, `nodeForms` and `changedForms` are in `@cloudhal/core-ts/surfaces`.
  - **Writers without the scope.** The page, entry and site writers refuse an added or changed Form (`missing_scope`, 403) when they are reached through `withoutFormWrites(store)`. The MCP server and the REST API use that view for any caller without `forms:write`. Carry-over writers are covered too. A Form removed asks nobody for anything.
  - **Publishing.** A publish that adds or changes a Form waits for a person in every mode, `bypass` included. `pending_changes` says so in advance: `auto`'s new check code is `forms`, named before `structure`.
  - **Approving.** The person who approves such a publish or release needs `forms:write`, and so does a person publishing it through REST. A release carrying a Form is never scheduled by `auto` mode or by a local `bypass` agent alone.
  - **Helpers.** `pendingFormChanges` and `snapshotFormChanges` list the changes.
- 9b9096d: Reader forms take posts on the site (RFC-0057 §5, P7d-2):
  
  - **Site Worker.** `POST /__cloudhal/forms` and `GET /__cloudhal/forms/challenge` are answered before Astro and never cached, beside reader comments in one dispatch (`reader-endpoints.ts`), with `CF-Connecting-IP` as the client address. They need a usable `CLOUDHAL_FORMS_KEY`; the optional `FORMS_RL` binding adds a cross-isolate limit. `/__cloudhal/features` reports `forms: 1` when the key is there.
  - **Delivery.** Webhooks go through the new `safePost` in `@cloudhal/core-ts/media`: one checked POST, every resolved address public, the deployment's own hosts refused, and no redirect followed (`FetchTransport` requests may now be POSTs). Workers use `FORM_<NAME>` service bindings and a `FORMS_EMAIL` mail binding (`webhookTransport`, `serviceTransport` and `mailTransport` in `@cloudhal/forms`).
  - **Pages.** A published page or entry holding a Form draws its fields enabled only while the site's forms are on (`MediaContext.forms.on`, read through `formsBackend`); previews, drafts and a read error draw them disabled.
  - **`cloudhal dev`** answers the endpoints from a middleware on the local store, with webhooks through the pinning Node transport. The key is `CLOUDHAL_FORMS_KEY`, else `<dataDir>/forms.key`, the file `cloudhal studio` uses.
- 185d5b9: The `Stepper` primitive (catalog 1.2, RFC-0053 §1 stage C, P8d): a Form split into 2 to 8 Fieldset steps shown one at a time by the new `stepper` module, with Next after each step's checks and the send button on the last step; without scripts every step shows and the Form posts as before.
- a68a949: The text rules reader forms need come first (RFC-0053 P6a, stage A).
  - **`email` without a regex.** The surface `email` check is now a linear scanner that accepts exactly what the old pattern did (`isSurfaceEmail`). The old pattern backtracked on long runs of dots, and reader forms will run it on posted text (hard rule 13).
  - **`daysBetween` and `age`.** Two new surface functions count whole days and completed years between `YYYY-MM-DD` dates. A missing date is today: the request's date on the server (`ResolveContext.today`) and the reader's in the browser.
  - **`surface.14.js`** (`surface.13.js` stays an alias) carries the same scanner and functions.
  - **The deny-list.** `formSensitiveWord` finds words that ask for credentials or payment data, in eight languages, through whole words and a few stems (`FORM_DENY_LIST_VERSION` 1). Stage B's form checks will refuse them.
  - **`@cloudhal/core-ts/text-fold`.** The folding helpers (`foldForMatch`, `foldLoose`, `wordTokens`, `compileWordList`, `matchesWordList`, plus the new `matchedEntry`) moved here from `@cloudhal/comments`, which re-exports them unchanged.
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
- aebdcc3: RFC-0058 phase D2: the production body authority in `@cloudhal/core-ts/body-doc`. No room runs it yet (D3).
  - **Refusal is a suffix.** `BodyAuthority.receive` checks every step after it applies, on the blocks it replaced: `schema` (ProseMirror's `check()`, store block ids, heading levels 1–6), `profile` (the block's markdown stays one block, links and images pass `allowedHref`), `too_large` (growth past 1,000,000 characters or 5,000 blocks; past 1,000 steps a batch's rest). A refused step takes the rest of its batch; `accepted.code` says why. `rebaseBatch`'s `accept` now runs after the step applies and answers a refusal code.
  - **Policy hook.** `policy({actor, batch, steps, ids, fresh, doc})` is asked once per batch, after the rebase and the checks, with each step's top-level blocks (`stepBlocks`); it answers ok, or a code and the step to refuse from. `receive(batch, {actor, external})` takes the batch's actor. The `check` option is gone.
  - **Fairness.** `receiveMany` serves clients with three refusals in a row first (`RefusalStreaks`, `streak()`).
  - **Remembered answers** are kept per client and batch id (bounded), and `restore` takes each logged batch's actor, time and refusal.
  - **Checkpoints.** `checkpoint()` writes the codec's minimal-diff markdown, with each block's id and provenance (`by`/`via: "live"`/`at` from its last step's actor; untouched blocks keep the store's), and compares the next checkpoint against it. `loadBodyAuthority` loads a stored body with its index. `blockTexts()` gives each block's markdown as a checkpoint would write it.
  - **Outside writes** (`externalSteps`, `receiveExternal`): a stored body that changed outside the room becomes steps on the room's document from `bodyDiff`, under the outside actor; a stretch both sides changed stays the room's and is reported.
  - **Agents' ops** (`bodyOpSteps`, `agentBatch`): `edit_body` ops become minimal-range steps, `ifHash` checked against the room's block hashes (`BodyStepError`).
  - **Client.** `CommitClient.send` splits at 1,000 steps and 256 KiB of frame, one batch in flight (`batchLength`); `normalize` runs fix-ups on the client's own edits only.
  - **Codec.** `bodyCodec()` is the shared codec. A block Tiptap's serializer cannot write (an empty ordered item, `1.`) loads as source instead of throwing.
  - **Schema.** The structure fuzz kept Tiptap's content rules for list items, quotes and table cells (RFC-0058 §4).
  - **`@cloudhal/core-contracts`.** `LiveAcceptedFrame`'s description lists the refusal codes.
- ccd6025: `@cloudhal/core-ts/body-doc` (RFC-0058 phase 0): the body editor's Tiptap schema and Markdown codec without React, so a server can load, check and save a body with the editor's own rules. Top-level blocks carry the store's block id (`blockId`), `stepBlocks` maps a step to the blocks it touches, and `replaceBlockSteps` turns a block rewrite into the smallest step. The collab core for live bodies is here too, not yet used by any room: `rebaseBatch` (the room's rebase, equal to ProseMirror's `rebaseSteps` with a refused suffix), `BodyAuthority` (orders, rebases, checks and commits batches; idempotent by `batchId`) and `CommitClient` (one batch in flight, replaced by the batch as committed). `@cloudhal/ui/editor` now extends these nodes with its views; its exports are unchanged.
- ed91a41: RFC-0058 phase D3b: the recovery revision. When the store has refused a live body's checkpoints for an hour, the room writes the body anyway, so nothing people typed is held only in the room's memory or op log. The same code runs on Node and workerd.
  - **When.** The first refused checkpoint (not a conflict) starts the hour, and a stored checkpoint ends it. The first checkpoint tried an hour or more later goes as a recovery revision. Everyone hears `notice {code: "recovery_saved", rev, version}` in place of `saved`, and checkpoints then go on as before. The hour is kept in the op log's meta (`OpLogMeta.recovery`), so a Durable Object evicted meanwhile keeps it.
  - **The write.** `@cloudhal/core-ts/live`'s `writeRecoveryRevision` is the entry writer's own write: one CAS in one atomic batch with the room's audit rows. It skips the body's content checks (catalog names, directive props, captions, a Form change without `forms:write`), which the room already ran per batch under each sender. It keeps the contract (1,000,000 characters), the 5,000-block cap (`too_large`), CAS, release holds, fields, terms, references, translation links, gates and paths. Only the live room can ask for one: the grant is a module-private symbol on the write's options.
  - **The audit.** Each op's row says `live recovery`. One more row by the room (`sys_liveroom`, tool `live_recovery`) names the actors whose ops it holds, when the refusals began and the last refusal.
  - **No loop.** A stored recovery ends the refusals. A recovery the store refuses too starts the hour again, and is not tried again until new steps come.
  - **API.** New: `RECOVERY_AFTER_MS`, `OpLogMeta.recovery`, `writeRecoveryRevision`, `RoomBody.recovery`, and `WorkspaceRoom`'s protected `clock()`, the clock of the room's writes.
- 4954f1e: RFC-0058 phase D3: live bodies in the rooms. On a site at `bodies` (still not selectable until D7; the join carries it), an entry's body goes through its room, the same code on Node and workerd.
  - **Loading.** An editor's join loads the body (`@cloudhal/core-ts/body-doc`); `welcome.body` carries the version and, unless the room can catch the client up from its `bodyVersion`, the document. A body that is not markdown or has more than 5,000 blocks stays on REST saves.
  - **Steps.** `steps` frames go to the authority under their sender, with a per-op policy: the store writer's body checks as one synchronous call (`bodyOpChecker`: a Form change without `forms:write`, catalog names, directive props, captions) and others' exclusive claims on the blocks a step touches (`claimed`). The sender gets `accepted`, everyone else `bodySteps`, in the next 50 ms batch; a stale batch is rebased once and a refused suffix is reported to its sender. Each committed batch is one `body_steps` op in the room's log (audit `channel: "studio"`).
  - **Checkpoints.** After 2 s of quiet, every 50 steps, when the last editor leaves, and at least every 30 s: one CAS with `via: "live"` provenance and the audit rows in the same batch, the op log written first on workerd. Everyone hears `notice {code: "saved", version}` once it is stored; a refused checkpoint keeps the document and says `save_refused {version}`. New blocks get the ids the store kept.
  - **Waking and resync.** A Durable Object keeps the document of its last stored checkpoint beside the log (`oplog:body`) and commits its logged batches again on it after an eviction. Every authority counts versions afresh (`freshBodyVersion`), so a tab of an earlier copy gets the whole document.
  - **Outside writes.** A write that would replace unsaved steps makes the room checkpoint first; a stored body the room did not write comes in as steps by its writer. Agents' writes that would change a live body are refused until D4.
  - **API.** `PresenceRoom.receive` hands `steps` to the runtime (no more `not_yet`) and returns the `hello` with its `welcome`. New: `BODY_STEPS_OP`, `SignedActor.bodies`, `LiveJoin.bodies`, `loadBodyAuthority({doc})`, `BodyAuthority.storedAs`, `BatchFrom.carry`, `nameSteps`, `stepsFromJSON`, and `@cloudhal/mcp-server/live-room`'s `stepsInRoom`, `readyBody`, `bodyFrames`, `bodyHello`, `takesSteps` and `OpLogStorage.saveBody`/`loadBody`.
- 343aea5: RFC-0058 phase D5: Studio's body editor edits through the room. On a site at `bodies` (still not selectable until D7) the article editor's markdown body sends its steps to the entry's room as `steps` batches, one in flight, shows each batch as the room will commit it, and takes `accepted` and `bodySteps` from others; undo takes back the person's own steps only, and fix-ups run on local edits only. "Saved" shows once a stored checkpoint covers the person's last step; a refused change is marked on its block for a moment and dropped, and a refused checkpoint shows a banner until a later one is stored. Below `bodies`, with no room, or over the block cap the editor saves over REST as before. `@cloudhal/core-ts/body-doc`'s `CommitClient` takes `record: true` and hands out what each read rebased (`takeRebases`, `ClientRebase`), so an editor can replay it with its undo history mapped through.
- c3caaca: RFC-0058 phase B2: claims, the work board, fairness and the landing decision as pure code in `@cloudhal/core-ts/live`, for the Cloudflare and Node rooms to share. Nothing calls them yet; B3 wires them into the rooms.
  - **`ClaimBook`.** Claims over `LiveLocator` scopes, checked for overlap when they are made (`overlaps`: a node-level locator covers the node, a block is a block of `body`, different fields or blocks never overlap, JSON Pointers by prefix, explicit different locales never). A conflict answers `claim_conflict` with the holders, issues for a `rejected` frame and the nearest free scopes among the node's candidates; with `wait` the request joins a FIFO queue (at most 50 per scope, its position in the reply) and is granted in order with a `claim_granted` notice. Soft or exclusive (agents only in `auto`/`bypass` and on at most 20 blocks, people only as editor or above); five open claims per actor per node; TTL up to 900 s, renewed by `touch` and `renew`, `claim_expired` otherwise; `fence` from the caller (or the room's `fence` option for later grants); `check` refuses other actors' operations inside an exclusive claim (`claimed`); `takeover` for editors and above (never an agent over a person's claim); `preempt` ends the part of an agent's claim a person's steps touch, with a `preempted` notice; `endRuns` for Stop; `claimDelta` frames, `takeNotices` and `nextWake`.
  - **`WorkPlan`.** Up to 200 work items per node, kept 7 days after their last change; `plan`, `update` (order, cancel, finish, reopen) and `take`, which opens an ordinary claim linked to the item: `active` while it lives, `done` on release, `planned` again on expiry; `workDelta` frames.
  - **`Buckets`.** Token buckets: agents 5 ops/s with bursts of 20 (configurable), people 30 ops/s with bursts of 100 per connection, a per-document budget for agents; over budget answers a `slow_down {retryAfterMs}` notice, and a run that keeps going over is flagged for a run branch. `admit` caps agents per principal (`live.maxAgents`, default 50).
  - **`landWrite`.** §6's decision for an agent's write from plain data (presence, claims, the entry's owner, unflushed work, the run's block count, a page's structure): a run branch, a proposal (`downgraded_to_proposal` with `occupied`, `claimed` or `owner_present` and the holders) or a direct write. `isRestructure` is §6's definition.
  - Notice types (`LiveNotice` and one type per code) with `noticeFrame` and `rejectedFrame`; `PresenceRoom.nextSeq` numbers these frames in the room's sequence. The §11a gates (`scripts/live-gates.ts`) check §6a.9's "queued claims granted in order".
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
- c0473ac: RFC-0058 phase C2: the room-core rules for live fields and sequenced page patches in `@cloudhal/core-ts/live`. Plain data in, decisions out; no room acts on them yet (C4b).
  - **`FieldRegister`** (per node). It holds each field's value, its hash (`valueHash`: SHA-256 of canonical JSON) and the last writer, plus a merge base per field. `set` is last writer wins; a stale `baseHash` answers `field_moved` only while someone else's change is younger than 5 s (`FIELD_MOVED_MS`). Values are checked by RFC-0041's `checkFieldValues` (typed fields) and by the contract's own limits (title, summary, SEO; `fieldRefusal`). `dirty`/`checkpointed` move the merge base, and `mergeExternal` (§5) takes what only the store changed and keeps the room's value where both did, reporting `merged_live`. `liveFieldsOf` and `withLiveFields` read and write a node's fields by `LiveFieldPath`. `open`, `set` and `mergeExternal` are async (WebCrypto); each decides in one synchronous step after hashing.
  - **`PageSequencer`** (per page). `apply({rev, ops, actor})` runs `patchPage` (migrations, repairs, JSON Patch, surface checks) against the room's draft. A patch based on an older `rev` is rebased by section and component id (`rebaseOps`, within `PAGE_REBASE_WINDOW` commits; older ones answer `resync`), so edits on different components commute and one property resolves last writer wins. An op inside a section or component that a patch committed since then removed or moved is rejected `structure_changed` with the writer's pointer. A commit carries the ops as applied after repairs (`pagePatchedFrame`) and both drafts for `pageChangeOf`.
  - **Gates.** §11a's gates 1 and 4 run on both with 3 people and 1 agent (`scripts/live-gates.ts`, and a few seeds in the tests).
  - `patchPage` also returns the operations as it applied them (`PagePatchResult.ops`); `patch_draft` is unchanged.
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
- 40e7d3d: `@cloudhal/core-ts/live-page`: RFC-0058 §4's page patches for a live client, without the room core or its validators — `pageDiff`, `applyPatch`, and `rebaseOps` over `shapeOf`/`structureChanges`. Studio's page editor sends its component edits to a live room with them (C6a).
- 20e5bc3: RFC-0058 phase B3: rooms hold claims and planned work.
  
  - `@cloudhal/core-ts`: the site `live` level gains `coordination` (after `presence`). `Coordination` joins a room's `ClaimBook` and `WorkPlan` with Stop, Take over and where notices go (people's sockets, or agents' mailboxes returned with their next call), and saves and restores them; `parseCoordRequest` checks the room API's requests; `applyInRoom`, `receiveInRoom` and `stopInRoom` join it to a `PresenceRoom` (which gains `actorOf`). A signed actor may carry a person's `role` (never an agent's: `roleOfActor`; agents' rights come from their mode) and whether the site is at `coordination`.
  - `@cloudhal/schedules`: `SqlSessionRuns.tree` (a run and its descendants, ≤ 500) and `stop` (marks session runs `killed` with `run_stopped`).
  - `@cloudhal/mcp-server`: new tools `claim_work`, `renew_claim`, `release_claim`, `takeover_claim`, `plan_work`, `update_work` and `stop_run`; node tools take an optional `claimId`; `get_activity` at `coordination` lists claims (intents, queue lengths) in `free.claimed`, the work board and the caller's notices. A call of a stopped session run answers `run_stopped`; below `coordination` the new tools answer `coordination_off`. `LiveRooms` gains optional `coord` and `stop`; `stopRun` and `callerRole` are exported for REST.
  - `@cloudhal/api`: `POST /api/sites/:siteId/live/runs/:runId/stop` and `POST /api/sites/:siteId/live/:kind/:nodeId/claims/:claimId/takeover` for people; Node's in-process rooms keep claims and work items in memory (a restart forgets them) and answer people's claim frames.
  - `@cloudhal/cloudflare`: `WorkspaceRoom` keeps its coordination in its storage (restored after eviction), answers `POST /coord` and people's claim frames, sends claim and work deltas and notices, and expires claims on the alarm; `durableLiveRooms` implements `coord` and `stop` (through the lobby).
- 607521e: RFC-0058 phase A3: `@cloudhal/core-ts/live`, the live room core without a runtime. `PresenceRoom` keeps a document's presence: people per connection with the 45 s stall and 120 s removal, reconnects restored in place, ten presence updates a second coalesced; agents derived from their tool calls with `touch`. `groupByRun` nests runs; `LobbyRollup` keeps a site's lobby. Client frames are read with the precompiled `live-frame` validator.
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
- ab981e3: RFC-0052 P2a: the catalog compat gate's golden file gains a `markup` section (each primitive's parts per markup version: slot, tag, role, frozen `ch-` class, presence and native states, CSS variables, orientation; derived from the specs) and a `runtime` section (each `/_cloudhal/` module's served name, aliases and bound slots, from the new `runtime-modules.ts` list). `node scripts/catalog-compat.ts --check` now fails, without a new major, on a removed markup version, part, state, CSS variable or legacy class, a changed slot, tag or role, a moved legacy class, or a removed module, served name or bound slot of a stable primitive; additions pass as minor, and experimental primitives may change.
- d4f5b67: Per-node history (#644). Migration `0041_node_history` adds the `node_history` table. Every snapshot now writes one row in that table for each node it adds, changes or removes compared with its parent, in the same batch as the snapshot itself.
  - `nodeHistory(sql, siteId, nodeId, { limit, cursor })` reads one node's log, newest first.
  - `removedAt(sql, siteId, nodeIds)` says when nodes were removed. The admin Worker's hourly comments job uses it to date deleted entries.
  
  The table starts empty, so readers fall back to the snapshots for anything older. The comments job keeps its old scan for entries the history doesn't cover.
- 68a935f: RFC-0052 §5–§6 (#413 P3c): `@cloudhal/core-ts/surfaces` exports `overrideSlots(spec, markup)`, the `data-slot` values a theme's own component for a primitive must carry for the primitive's runtime module to bind (the module's `binds` in the golden file's `runtime` section, where the module runs: today Tabs under markup 2, `tabs tabs-list tabs-panel tabs-tab`), `legacyOnlyClasses()`, the frozen `ch-` classes markup 1 writes and markup 2 does not (derived from the specs: `ch-tabs`, `ch-tabs__panel`, `ch-tabs__panels`, `ch-tabs__radio`, `ch-tabs__tab`), and `primitiveSpec(name)`.
- 8797e8d: Catalog 1.2 starts with the Pagination primitive and paged entry lists (RFC-0055 P5b).
  - `Pagination` (`source`, `variant` numbers|compact, `siblings` 0–2, `align`; `experimental`) pages one `$source: entries` list of its surface. Checks: `source` names one of the surface's entry lists (the refusal lists them), and a page holds one Pagination. `SURFACE_LIMITS.pagedItems` is 1000. `CATALOG_VERSION` is 1.2.
  - Page n of a page with a Pagination is `/…/page/<n>` (`/page/<n>` for the home page): it renders with scripts off and is self-canonical, titled " – Page n" in the page's language, and tagged with the site's list tag, so a publish purges every page. `/…/page/1` is a 301; padded numbers and pages past the list or past the cap are 404; a published page at the same path wins; static builds write every page.
  - `loadPagedSources`, `pickEntries`' `offset`, `MediaContext.paging` and `RouteResult`'s `paged`. Previews draw page 1.
- 14f6ddc: RFC-0052 P1a: every catalog primitive is one `PrimitiveSpec` (`definePrimitive`, exported with `SPECS` and the spec types from `@cloudhal/core-ts/surfaces`), with its slot, parts (tag, role, frozen `ch-` class, native state) and traits. `PRIMITIVES`, `PRIMITIVE_META` and the trait sets (`ICON_PROPS`, `OVERLAY_COMPONENTS`, `OPENABLE`, `MODAL_OVERLAYS`, `INPUT_COMPONENTS`, `INPUT_MODEL`) are derived from the specs with unchanged names and values; the catalog and its prompt are byte-identical.
- 48b8f9a: The catalog prompt comes in tiers (RFC-0054 P4b).
  - `catalogPromptFor(catalog, { detail, components, topics })` returns an index (one line per component: what it is for), a core (the index, the rules and the everyday components) or the full text, with on-demand component chunks and topics and an `estimateTokens` size.
  - `catalogPrompt` still returns the full text, which now starts with the index, carries each component's "not for" line and ends with the topics.
  - MCP `get_catalog` takes `detail` (default `full`), `components` and `topics`, and reports what it included, the names it did not know and the size.
  - The Build eval records model calls, input tokens per turn and the system prompt's estimated size, runs `@cf/zai-org/glm-4.7-flash`, and names the four gate models (`BUILD_EVAL_GATE_MODELS`).
- 8b1d29a: One source for Chrome's WebMCP text budgets (#553). `@cloudhal/core-ts/form-tools` is a new, import-free subpath with `TOOL_BUDGETS` and the rest of RFC-0056's Form-tool rules. `render_page`'s `agent-tool-form` check now reads the budgets from it, and the mcp-server's own copy is gone. The budgets are unchanged: name 30, description 500, parameter description 150 characters.
- 67428d0: `Switch` in catalog 1.2 (RFC-0055 P5e), `experimental`, in local mode: `label`, `checked` (bound with `{path}`) and `help`.
  - A native checkbox with `role="switch"` inside its label (`label[data-slot=switch]` > `input[data-slot=switch-control]` and `span[data-slot=switch-label]`), named by the label alone and described by its help; Space turns it on or off and screen readers say on or off. With scripts off it can still be flipped, and the surface shows its JavaScript note, as for Checkbox.
  - It is a local input (`traits.input.model: "checked"`), so the interaction runtime writes it like a Checkbox; no new runtime bytes.
  - The thumb is drawn by CSS on the input and moves with a logical inset, so it mirrors right to left; on and off follow `:checked` (the browser's state, so no `data-checked` copy), with a forced-colors style and motion only for readers who allow it.
  - `Switch` is not `Toggle` (a choice among a few options): no alias, suggestion or repair maps one to the other. Checkbox no longer lists `Switch` as a name it stands in for, and Toggle's docs point single on/off choices at Switch or Checkbox.
  - Form mode (`name`, `required`) comes with RFC-0053's fields.
- 68098bd: A live Table redraws its rows when its data changes (RFC-0055 P5g-b, §10 "Live redraw").
  - **Markup.** In a live surface, a Table with bound `rows` carries its raw props in `data-ch-table`, as a live Chart does with `data-ch-chart`.
  - **Runtime.** The surface runtime is now `surface.12.js`; the earlier names keep working. It imports the table module the first time a live Table needs it, resolves the props against the data and draws `tbody` again. The rows stay in the reader's current order (the header with `aria-sort`), or else in `sort`'s.
  - **Example.** A monthly/yearly Toggle read through `choose` (picking between two column sets in the data) now updates the prices.
  - **Table module.** It is now `table.2.js` (1.7 KB gzip, within the 1.8 KB cap); `table.1.js` stays an alias. It bundles `table-cells.ts`, the same self-contained code the server draws rows with (order, cell text, sort keys), and builds cells with `textContent` only. A test pins that file's hash.
  - **Checks.** The `sort.field` check skips columns given as a binding, since they are only known when the table is drawn.
- 0b13769: Readers can sort a Table (RFC-0055 P5g-a, catalog 1.2). The new props are a column's `sortable` and the table's `sort: { field, order }`, where `sort.field` must name a column. A table with neither draws as before.
  - **Server order.** With `sort` set, the server sorts the rows: numbers, money, percentages and dates by value, text with `Intl.Collator` in the page's language. Empty cells go last, and equal rows keep their data order. Only the sorted column's header has `aria-sort`. With JavaScript off, this order is final.
  - **Sort buttons.** A table with a sortable column loads the new `/_cloudhal/table.1.js` (659 B gzip). It wraps each sortable header's text in `button[data-slot=table-sort]` and sorts the rows in place, by the typed key the server writes on the cells (`data-ch-key`) or by the cells' text. It moves `aria-sort` and says the new order in a visually hidden `[data-slot=table-status][role=status]`. The kit strings `tableSortedAscending` and `tableSortedDescending` are in 20 languages; the 19 non-English drafts await review.
  - The Chrome tier checks the APG sortable-table pattern, with a broken fixture. Old theme copies gain the new `data-slot` CSS only.
  - The live redraw of a bound Table follows in P5g-b.
- 58b2318: Catalog 1.2's Video, experimental (RFC-0055 P5f-b). It plays files from the media library only; a third-party video stays the `embed` block.
  - Props: `asset` (the video), `poster` (an image), `title`, `ratio` (16:9, 4:3, 1:1, 9:16, 21:9), `caption`, `captions` (0–8 `{ asset, lang, kind, label }`) and `playback` (`controls`, the default, or `ambient`).
  - `controls` draws `figure[data-slot=video] > video[controls][preload=none][playsinline][poster][aria-label]`, with one `<track>` per caption file. The first captions track in the page's language is `default`, and each track is labelled in the page's language through `Intl.DisplayNames` unless a person wrote a label. For a browser that plays no video, the player holds a download link (kit string `videoDownload`, 20 languages; the 19 non-English drafts await review). It works with scripts off.
  - `ambient` is `muted loop playsinline preload=none aria-hidden`, with no `autoplay` attribute. The motion module, now `/_cloudhal/motion.6.js` (`motion.1`–`5` serve the same code), plays it only at `standard` motion or above, when the reader has not asked for reduced motion, without Save-Data, while the page is not paused and the tab is visible. The page's pause control stops it, and with scripts off the poster shows. A page holds one ambient video at most.
  - The page and entry writers refuse a `controls` video without a captions track in the node's language with `invalid_surface` and `needsPerson: captions_missing`. Only what a write adds or changes is checked, carry-over writers included. Repair never invents a caption file.
  - A Video's files are asset references: counted in `asset_refs`, refused when unknown or newly retired, and checked for their kind. The video must be a video, the poster an image, each track a WebVTT file, all in the site's blob store; anything else is `invalid_asset`.
  - Old theme copies gain the new `data-slot` CSS only.
- b80afd2: WebVTT caption files are accepted uploads (RFC-0055 P5f, the intake ahead of the Video primitive).
  - `text/vtt`: kind `document`, `.vtt`, at most 1 MB, served inline as UTF-8. Sniffed from the `WEBVTT` signature after an optional BOM.
  - The whole file is checked in both upload paths, including the streamed `PUT`, where a refused file's stored object is deleted. It must be UTF-8 without NUL, have a signature line, and contain at least one well-formed cue timing. Cue text may only use WebVTT's cue tags (`c`, `i`, `b`, `u`, `ruby`, `rt`, `v`, `lang`, timestamps). No `STYLE` block is allowed, because its CSS could fetch from elsewhere.
  - Anything else is refused with the new `caption_invalid` code (422), naming at most five lines to fix. Every scan is linear (hard rule 13; 100k-character adversarial tests).
  - Caption files follow RFC-0004's rule for documents: a person approves them before they are published.
  - Site previews keep the preview token on `track[src]`, as they do for `video[src]` and `video[poster]`.
  - Studio accepts `.vtt` in the media library and explains `caption_invalid` in 20 languages; the 19 non-English drafts await review.

### Patch Changes

- 938f4ea: A read-only site search tool for the reader's browser agent (RFC-0056 phase C, `search_site`).
  
  - **`agent-tools.1.js`.** A new first-party runtime module (built from `runtime-src/agent-tools.ts`, ≤ 1.5 KB gzipped). It does nothing unless `'modelContext' in document`. Then it registers `search_site` with `document.modelContext.registerTool(tool, { signal })`: same-origin only (no `exposedTo`), `readOnlyHint` and `untrustedContentHint`. The input is `query` (≤ 200 characters), `kind` (`page`, `article`, `term`, `author`) and `page` (1–50), checked by the module itself. It asks the page's locale's `search.json` on the same origin (no redirects followed) and answers `{ total, hits: [{ title, href, kind, snippet }] }`: plain-text snippets, 1,500 characters in all, and only same-origin links. A `429` answers `{ error: "busy", retryAfter }` from `Retry-After`; other failures answer `unavailable` or `invalid_input` and never throw.
  - **Where it loads.** `KitLayout` draws `<script type="module" src="/_cloudhal/agent-tools.1.js" data-ch-agent-tools data-endpoint="…">` from the new `agentTools` layout prop, only on a published page whose site has `agents.webmcp` on (the same decision as `tools=(self)`) and whose search answers (the same test as the search form and the `SearchAction`). Never on previews or status pages. No inline script, no CSP change.
  - **Registry.** The module is in the runtime-module lock, the registry and core-ts's `RUNTIME_MODULES` (the runtime golden gains `agent-tools` at the next release).
- a8d2019: `CommitClient` (`@cloudhal/core-ts/body-doc`) rebases its batch in flight when it is read, not once per frame (#561). Others' steps move `confirmed` at once and wait until the next read: `doc`, `unconfirmed`, `apply`, `send`, or the client's own answer. N frames between two reads cost one rebase over the steps since the batch's base, not N. What the client shows is unchanged, and gate 7 still holds by construction. `doc` is now a read-only getter.
- bd85cec: RFC-0052 P1b: every surface primitive renders through `defineRenderer`, and each part it writes carries `data-slot="<slot>"` or `"<slot>-<part>"` from its spec (302 attributes on the catalog gallery). Nothing else in the HTML changes: classes, tags, attribute order, text and ARIA are byte-identical once the slots are removed. `slotAttrs(spec, part, { state, ids })` gives theme overrides the same attributes. Heading and Text specs gain their split-reveal parts (`split`, `word`, `char`).
- 2fd11bf: Reader forms carry posts, they don't keep them: the contracts, the settings store and the delivery model (RFC-0053 stage B as amended by RFC-0057, P7a). Nothing reads or writes these tables yet, and forms stay off.
  - **Contracts.**
    - The new root `FormSubmission` is the document a form destination receives for one post. It is never stored. Its values are typed `text`, `personal` (email or tel), `number`, `date`, `choices` or `flag`. It carries the page the Form was on, and labels `links` and `no-script`. Its `id` is also the `Cloudhal-Delivery-Id` header.
    - `Site.forms` holds the privacy page and a versioned notice per purpose (`FormsSettings`, `FormNotice`).
  - **Storage.** Migration `0036_forms` adds `form_settings` (with the destinations and the per-minute rate) and `form_secrets`. No table holds a submitted value. Deleting a site deletes its form rows.
  - **`@cloudhal/forms`** (new, Worker-safe):
    - Keys: `deriveFormKeys` (HKDF under `cloudhal/forms/<purpose>/v1` for `pow`, `secrets`, `rl` and `webhook`), and `formKeyring` with an optional previous key for rotation.
    - Destinations: `FormDestination`, and `FORM_PROVIDERS`, the presets `mailbox`, `webhook`, `sheet-script`, `form-endpoint` and `worker` over three transports (`email`, `webhook`, `service`).
      - `checkDestination`/`checkDestinations` check them: https, a public DNS name, port 443, never the deployment's own hosts, reviewed hosts for the presets, at most five.
      - `destinationsFor` picks a Form's destinations; `isDelivered` judges an answer.
    - Delivery: `signDelivery` and `verifyDeliverySignature` (`Cloudhal-Signature: t=…,v1=…`, five-minute tolerance), and `DELIVERY_HEADERS`.
    - Settings: the settings model, off by default.
    - `@cloudhal/forms/sql`'s `SqlFormStore`: settings with CAS on `rev`, sealed secrets (opened with the previous key after a rotation), and `rotateWebhookSecret`, which shows a destination's signing secret once.
    - `@cloudhal/forms/testing` is its conformance suite.
- 03ddc56: RFC-0053 §7 (P8a): a Form that asks for personal data goes live only with the site's notice for its purpose (`forms_notice_missing`); the notice is drawn above the send button, its version is raised by the store when its text changes, and the delivered document names it in `consent.version`.
- 08be825: Header submenus close the way readers expect (RFC-0055 P5h-a, §11 NavMenu).
  - **Names.** A header item's submenu button no longer repeats its link's name. It is the new kit word `navSubmenu` "{label} submenu", in 20 languages (19 drafts await review). `KitChromeWords.submenu` rewords it.
  - **Parts.** A menu item with children draws the `data-slot` parts `nav-menu`, `nav-menu-trigger`, `nav-menu-content` and `nav-menu-link`. Menu links mirror `aria-current` as `data-current`.
  - **`chrome.3.js`.** `chrome.1.js` and `chrome.2.js` stay aliases. It is 1,898 B gzip, under the 1.9 KB cap.
    - A submenu popover closes when focus leaves both it and its button.
    - Escape closes the innermost open disclosure submenu around focus and returns focus to its summary, before the phone menu closes.
    - Every nav menu mirrors its open state as `data-open`.
    - The header's bar gets `--ch-active-item-inline-start` and `--ch-active-item-inline-size` for its current item (logical, kept by a `ResizeObserver`), for a theme's indicator.
- 2077754: RFC-0058 phase D1: the contracts live bodies travel in. Nothing acts on them yet.
  - **Shared definitions.** `BodyBlock.via` gains `live` (a live room's checkpoint). `LiveBodyVersion` is a body's step version, prosemirror-collab's: dense, unlike a room's `LiveVersion`, so clients count from it. `LiveNotice` gains `recovery_saved {rev, version}` (the store refused a body's checkpoints for an hour, so the room wrote a recovery revision without validation). `LiveWriteVia` stays without `live`: it names writes outside the room.
  - **Client frames.** `steps {version, steps, clientId, batchId}` with 1–1,000 `LiveBodyStep`s, one variant per ProseMirror `stepType` (`replace`, `replaceAround`, `addMark`, `removeMark`, `addNodeMark`, `removeNodeMark`, `attr`, `docAttr`) over closed node, mark and slice shapes. `presence` gains `viewport {from, to}`: the visible top-level blocks, by block id. `hello` gains `bodyVersion`.
  - **Room frames.** `accepted {seq, version, clientId, batchId, steps, refused?, code?}` (the batch as committed, to its sender; `refused` is the refused suffix's length) and `bodySteps {seq, version, steps, actor, clientId?, batchId?}` (steps others committed). `welcome` gains `body {version, doc?}` (`LiveBodyDoc`, at most 5,000 top-level blocks). `rejected` gains `batchId`; `code: "resync"` with an issue `ahead`, `too_old` or `invalid` is a body's resync. The `notice` frame gains `version` and `rev`, for a body room's `saved`, `save_refused` and `recovery_saved`.
  - **`@cloudhal/core-ts`.** `LIVE_LEVELS` gains `bodies` at the end, so a site a later release put there reads as `bodies` (which includes `coordination`). `LIVE_SELECTABLE` and `isSelectableLevel` say which levels a save may ask for; `bodies` is not among them until phase D7, and `LiveSettingsStore.update` refuses it with `unavailable` (a site already at it may keep it). `parseClientFrame` reads `steps`, and `PresenceRoom.receive` answers it `not_yet`.
  - **`@cloudhal/api`.** `PUT /api/sites/:siteId/live/settings` answers 409 `level_unavailable` for `bodies`; `GET` lists the selectable levels.
- 197fc9e: RFC-0058 phase B1: the contracts claims, work items, digests and notices travel in. Nothing acts on them yet.
  - **Shared definitions.** `LiveClaim` (`clm_` id, the actor, an optional `wki_` work item, a `scope` of 1–50 `LiveLocator`s, an `intent` of at most 280 characters, `soft` or `exclusive`, `expiresAt`, and a `fence` of the `rev` and block hashes) and `LiveWorkItem` (`wki_` id, optional `parentId`, `scope`, `intent`, `state` `planned | active | done | abandoned`, `claimId` while active, `createdBy`, `order`), as RFC-0058 §1 writes them. `LiveNotice` is what MCP replies on a live node will carry in `notices[]`: one variant per closed `code` (`preempted`, `claim_granted`, `slow_down`, `downgraded_to_proposal`, `run_stopped`, `claim_expired`), each with only its own fields, and server-written codes only (`LiveDowngradeReason`), never prose.
  - **Frames.** Clients may send `claim {scope, intent, mode, ttlSec ≤ 900}`, `release {claimId}`, `takeover {claimId}` and `stop {runId}`. Rooms send `claimDelta` and `workDelta` (`{seq, upsert[], remove[]}`), `digest {seq, changedBlocks, presenceCounts}` and `rejected {seq, code, issues[]}`. `welcome` gains optional `claims[]` and `workItems[]`, and the `notice` frame gains `LiveNotice`'s optional fields (`claimId`, `blocks`, `by`, `reason`, `holders`, `runId`), so a notice wrapped in a frame's envelope is a notice frame. Its `code` stays open for the room's own codes.
  - **`@cloudhal/core-ts/live`.** `parseClientFrame` reads the four new client frames (`LiveClaimClientFrame`; `LiveClientFrame` is now both phases). `PresenceRoom.receive` answers them with the new problem `not_yet`.
- 753cca5: RFC-0058 phase C1: the contracts that live fields, sequenced page patches and external writes travel in. Nothing acts on them yet.
  - **Shared definitions.** `LiveFieldPath` (one to three dot-separated field keys, as `LiveLocator.field` names them: `title`, `seo.description`, `fields.price`) and `LiveValueHash` (SHA-256 hex of a value's canonical JSON). `LiveNotice` gains `field_moved {field, value, hash, by}` (a stale `baseHash` on a field someone changed in the last 5 s; `value` is any JSON) and `merged_live {fields}` (an outside write's fields where the room's values won).
  - **Client frames.** `fieldSet {field, value, baseHash}`, with `value` any JSON, and `patch {rev, ops, clientId, batchId}`, whose 1–500 `ops` are RFC 6902 operations (`LivePatchOp`, one variant per `op`, on `/title`, `/sections` and `/seo` as `patch_draft` takes them).
  - **Room frames.** `fieldDelta {seq, fields[]}` (each `{field, value, hash, actor, at}`), `pagePatched {seq, rev, ops, actor, clientId?, batchId?}` and `changed {seq, rev, changed[], actor, via}`: 1–1,000 `LiveLocator`s and `LiveWriteVia`, the store writer's channels (`BodyBlock.via`'s values, without the room's own `live`). The `notice` frame gains `field`, `value`, `hash` and `fields`, so the two new notices wrapped in a frame's envelope are notice frames. `rejected` issues already name a JSON Pointer (`pointer`).
  - **`@cloudhal/core-ts/live`.** `parseClientFrame` reads `fieldSet` and `patch` (`LiveEditClientFrame`, `isEditFrame`); `PresenceRoom.receive` counts them as a heartbeat and answers the new problem `not_yet`.
- 54a4210: `@cloudhal/core-ts/live-page` also exports `actorColor`, so a live client can colour an agent the room is not showing right now (Studio's page proposals, RFC-0058 C6b).
- 2618346: The kit's search modal follows the combobox pattern more closely (RFC-0055 P5h-b, §11 SearchDialog).
  - **Names.** The results listbox has its own name, the new kit word `searchModal.results` "Results", in 20 languages (19 drafts await review). It no longer repeats the dialog's label.
  - **Parts.** The modal draws the `data-slot` parts `search-dialog`, `search-input` and `search-list`. Each result is a `search-option`, and the active one mirrors `aria-selected` as `data-active`.
  - **`search.2.js`.** `search.1.js` stays an alias. It is 2,630 B gzip, within 0.1 KB of `search.1.js`. The module's English fallbacks are gone: every word comes from the kit catalog.
  - **One renderer.** `SearchDialog.astro` and the Chrome tier draw the modal from the same function, `searchDialogHtml`. The Chrome tier checks the APG combobox pattern on it, left to right and right to left.
- 69d9741: Rollback's ancestry check walks `snapshots.parent_id` in one recursive SQL query and no longer reads and parses a full snapshot per step of the chain (#641). The answers are the same: strict ancestors only, a missing snapshot ends the chain, and a cycle ends the walk.
- afe7c8f: A snapshot after an agent edit no longer reads every node body of the site (#640). It reads the refs, plus the bodies of new hashes and assets; a publish still reads every body for its bundle. A write between the two reads falls back to the single consistent read. At 2,000 long entries, a snapshot after one edit takes about 5 ms locally, where the old read alone took 240 ms.
- 6722127: Toasts can now be paused and closed (RFC-0055 P5h-c, §11 toast region).
  - **Region.** `KitLayout` draws `section[data-slot=toast-region]`, named by the new kit word `notifications` (20 languages; 19 drafts await review). The region holds an `ol.ch-toasts` and a template of `li[data-slot=toast]` with `button[data-slot=toast-close]`, named by `dismiss`. The `[data-ch-toasts]` live region stays: it is now visually hidden and holds the text only, so a screen reader hears "Copied", not "Copied Dismiss". `.ch-toasts` now styles the region's list.
  - **`toast.1.js`** (697 B gzip, cap 0.7 KB):
    - a toast stays 6 s plus 60 ms per character, at most 12 s;
    - every timer pauses while the pointer or focus is in the region (`data-paused`);
    - Escape closes the focused toast, and so does its button;
    - at most three show.
  - **`surface.13.js`** (`surface.12.js` stays an alias) imports `toast.1.js` on the first copy or share toast where the page has the region. Theme layouts without the region keep the old four-second toast.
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
- Updated dependencies [20e5bc3]
- Updated dependencies [f0ed39a]
- Updated dependencies [d18c2fc]
- Updated dependencies [1d09c70]
- Updated dependencies [d4f5b67]
  - @cloudhal/core-contracts@0.14.0
  - @cloudhal/storage@0.14.0
  - @cloudhal/schedules@0.14.0

## 0.13.0

### Minor Changes

- ea0f13d: Surface refusals now name what is valid, and repair no longer writes the catalog's example text into pages (#413 P0).
  
  - An unknown prop lists the props the component takes: `not a prop; the props are text, level, align, …`.
  - An unknown component lists its closest catalog names and says that `get_catalog` lists them all.
  - A missing child id lists the surface's ids.
  - A wrong child names its type and how to wrap it: `Tabs holds only TabPanel: "x" is a Heading; wrap it in a TabPanel …`.
  - An `open` or `close` target that is not an overlay lists the surface's overlays.
  - Repair fills a missing required prop from the example only when it is a setting (a number, true or false, or an enum value). Missing text, lists and bindings stay missing and are refused as `required`. Before, a missing `Disclosure.summary` silently became the example's "Can I cancel any time?" and could reach a published page.
  - `patch_draft`'s description says so.
- 8987113: Block names (RFC-0051 §2, ADR-0052). `createBlockRegistry` no longer throws when a theme declares a built-in's name: the built-in wins and the registry logs one `cloudhal.block_name_conflict` line (JSON through `console.warn`). Two theme types with one name still throw.
  
  - New subpath `@cloudhal/core-ts/block-names`: `FROZEN_BUILT_IN_BLOCKS` (`callout`, `button`, `embed`, `faq`), `RESERVED_BLOCK_PREFIX` (`ch-`, for every new built-in), `isReservedBlockName`, `isBuiltInBlock`, `isPrimitiveName`, `shadowedPrimitive`, `themeBlockNameProblems` (errors `block_name_reserved`, `block_name_built_in`; warning `block_name_shadows_primitive`) and `blockRenameRefusal`.
  - `renameBlockType(store, siteId, { from, to, actor, dryRun?, continued?, budget? })` renames a theme block type in the stored drafts: component sections, page surfaces and the footer region, `::`/`:::` directives and ```` ```surface ```` fence components in richText sections, entry bodies and markdown field values and props. It writes through the store's writers (drafts only, CAS), skips a node changed meanwhile, counts uses behind a quote or list marker as `leftovers`, answers `done: false` when its budget runs out, and takes one snapshot after the last write. New invariant code `block_rename_refused`.
  - `parseOpening` is exported from `directives.ts`.
- c639669: RFC-0051 §4: `listBrokenBlocks` (the blocks a site no longer draws, in the draft or the published snapshot, paged by node), `repairBrokenBlocks` (the catalog's migrations and the deterministic repairs written to drafts, CAS per node, one snapshot, never a publish), `checkPublishedBlocks` (the deploy audit's counts) and `droppingEntries` (entries a publish would take live with drops). `CatalogSupport.catalog` takes `{ fresh }` to ask the site Worker again.
- 16505fa: Writes are checked against the catalog of the renderer serving the site (RFC-0051 §3, phase D2). `checkCatalog` runs beside `checkGates` in the page, entry and site writers, only on what a write adds or changes:
  
  - A component, block type or directive name written fresh that no registry of the site knows is refused with 422 `unknown_component`; one the site's renderer does not draw yet with 409 `catalog_unsupported`. Both list the nearest names the site knows in `details.issues[].alternatives`. Props and surface refusals add `allowedProps` and `allowedValues` at the failing pointer.
  - Names already stored are never refused, even when the section around them is edited. Carry-over writers (`carryOver`: edition copies, translations, foreign A2UI imports) keep and report unknown names.
  - Experimental and deprecated entries are saved and reported through the new `onCatalog` write option (`warnings`, `unknownBlocks`).
  - Push, pull, import and restore (`checkBundle`, `assertSnapshotCatalog`) refuse a bundle that uses a built-in the target cannot draw, and report other themes' names as `unknownBlocks`.
  - A site whose Worker gives the admin no confirmed manifest (`CATALOG_UNCONFIRMED`, `SiteCatalog.unconfirmed`) keeps and reports fresh unknown theme block names (lowercase: section types, directives, blocks in surfaces and fences) instead of the 422; an unknown primitive is still refused. Node, the playground and a store without `catalog` refuse both.
  - Rollback until the next minor: `CLOUDHAL_CATALOG_UNKNOWN=keep` (store option `unknownComponents: "keep"`) keeps and reports fresh unknown names instead of the 422.
- 9220769: RFC-0051 §3, phase D1 (the catalog handshake's data). `@cloudhal/core-ts/surfaces` gains:
  - `buildCatalogManifest({ blockTypes, omit, theme })`: the site Worker's catalog manifest (`CATALOG_VERSION`, the primitives, the theme's omit list and its block types as full data, words as per-locale maps, theme types a built-in shadows left out), with a `hash` that is SHA-256 over its canonical JSON (key order never matters), validated with the precompiled `catalog-manifest` validator; `catalogManifestHash` and `manifestBlock`;
  - `manifestBlockTypes(data)`: the admin's arrival check (the contract, then `checkBlockType` per block; a failing or duplicate block is left out and reported);
  - `CatalogSupport`, `CATALOG_SUPPORTED` and `CATALOG_BASELINE`, and `siteCatalogOf(store, siteId, { names })` / `catalogOfSite(theme, siteCatalog)`: the catalog of the renderer serving a site, with the store's own registry as the fallback, at the older of the site's version and this release's.
  
  `SiteGraphStoreOptions.catalog` (and `SiteGraphStore.catalog`) carries the capability; `openLocalStore` passes `CATALOG_SUPPORTED`. Without it a site counts as catalog 1.0 with the store's `blocks`. Writes are unchanged: they still validate against `SiteGraphStore.blocks` (phase D2 adds `checkCatalog`).
- 89d9c2b: The surface catalog has a version and stability tiers (RFC-0051 phase A). `@cloudhal/core-ts/surfaces` exports `CATALOG_VERSION` (`"1.0"`), `UNSTAMPED_VERSION`, `compareCatalogVersions` (numeric: 1.10 is newer than 1.7) and each primitive's and built-in block's `since` and `stability` (`PRIMITIVE_META`, `BUILT_IN_BLOCK_META`, `catalogEntryMeta`, `catalogTiers`). Every existing entry is `since: "1.0"`, `stable`.
  
  - **Theme blocks** may declare `stability: "stable" | "experimental" | "deprecated"` on a block type (optional; `stable` by default).
  - **Props** may be marked `deprecated: true`, with `x-replacement: "<prop>"` naming a prop of the same object to use instead. Deprecated props stay valid.
  - **`catalogPrompt`** now opens with `catalog <theme>@<major> · core 1.0`, tags experimental components, adds one "prefer stable components" line when any exist, and collapses deprecated components and props into one `Do not use: X → Y` line. With an all-stable catalog the prompt grows by 11 characters.
  
  **Older CLIs:** a CLI from before this release refuses a theme whose props schemas use `deprecated` or `x-replacement` ("not in the props schema subset"), and ignores a block type's `stability`. Upgrade the CLI (`npx @cloudhal/cli@latest upgrade`) before using them in a theme.
- 82a8f99: New optional `overlaysHeader` on a theme's block type (RFC-0050 §7): one of `inverse`, `brand`, `accent` or `gradient`, the surface the block paints. A page that opens with such a block can carry a transparent header, which takes that surface's text color, as it does over a painted Band. `checkBlockType` checks the value and requires `where` to include `"section"`. `resolveChrome(site, page, blockTypes)` takes the block types as an optional third argument; without it, only a Band counts, as before. `list_block_types` reports the field, and `get_chrome`'s description names both cases.
- 9592a16: RFC-0051 §4–§5, phase C. `@cloudhal/core-ts/surfaces` gains:
  - `Dropped` (`{ where, id, reason, component?, issues }`, reasons `unknown | props | structure | removed`) and `surfaceDrops`, `surfaceDropIndex`, `componentSectionDrop`, `directiveDrop`, `fenceDrop` and `markdownDrops`, which say what stored content does not draw and why;
  - `migrateSurface(section, fromVersion)`, pure and eval-free, applying the new `REMOVED` and `RENAMED_PROPS` tables (both empty in catalog 1.0) after the section's own `catalogVersion` (`migrateDirective` for `::` directives, which count as unstamped);
  - a `catalogVersion` read from a ```` ```surface ```` fence's info string (`parseSurfaceFence`).
  
  The page and site writers stamp `catalogVersion` on a surface or built-in component section only when the write changes it (compared after migration), ignore writers' values, keep an unchanged section exactly as stored, and check sections in their migrated form. Push and import keep stamps. `patchPage` migrates stored sections before its repairs; repairs move a renamed prop before deleting unknown ones, and `nearestComponent` never guesses for a removed name.

### Patch Changes

- Updated dependencies [c2ee0b1]
- Updated dependencies [c9b03e4]
- Updated dependencies [15ac095]
  - @cloudhal/core-contracts@0.13.0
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
- 42ee52a: Observability for self-host (#293; RFC-0047 §7a).
  - **Traces.** `OTEL_EXPORTER_OTLP_ENDPOINT` takes `https://` too, and `OTEL_EXPORTER_OTLP_HEADERS` adds a backend's headers. Every export carries `x-cloudhal-instance` and `x-cloudhal-version` headers for the collector to turn into resource attributes.
  - **Metrics.** The admin Worker gains `GET /api/metrics` (Prometheus text). It is off unless `CLOUDHAL_METRICS_TOKEN` is set, and then answers only that bearer token. It covers requests of the admin and site Workers (the site's through `/__cloudhal/metrics`), publish durations, scheduler lag and health, and store errors.
  - **Supporting changes.** `D1Driver` takes an `onError` hook, and `@cloudhal/core-ts` exports the per-isolate counters (`RequestMetrics`, `Histogram`).
  - **Recipes.** The compose file gains an `otel` profile (an OpenTelemetry Collector with `otel-collector.yaml`), Caddy no longer serves `/api/metrics` publicly, and the Helm chart gains `otel.headersSecret` and `metrics.enabled`.

### Patch Changes

- 71e377e: Graph writes caught while D1 moves (#324) are no longer lost or applied twice. When a write gets D1's transient error (a graceful handoff in a self-host cluster, a deploy or an eviction on Cloudflare), the store reads its aim back:
  - the new content hash, or the operation's `op_guards` row, means it applied and is reported as a success;
  - the node still at the revision it read means the write was lost, and it runs once more;
  - anything else is a `ConflictError`, as for any concurrent change.
  
  This covers single-node CAS writes, every `OpBatch` operation, site updates and publishes, entry and page deletes, snapshots and scheduled release publishes. `@cloudhal/storage` exports `isTransientD1Error`.
- ae08828: Dependency updates: hono 4.13.23 (`@cloudhal/api`), temporal-polyfill 1.0.8 (`@cloudhal/core-ts`, `@cloudhal/schedules`), and in the starter that `cloudhal init` copies, Astro ^7.4.13 and Tailwind CSS ^4.3.5 (`tailwindcss` with `@tailwindcss/vite`). The Astro peer range of `@cloudhal/astro-renderer` and `@cloudhal/cli` stays `^7.4.0`.
- 3bde876: Studio previews show their images again when Studio and the site are on different hosts (#383). Preview HTML pointed blob images at the site's `/media/…` path, which only the site's host serves; Studio answered it with its own HTML. Previews now name a short-lived signed URL that Studio serves itself, `GET /api/sites/:siteId/preview-media/:assetId/<slug>.<ext>?v=…&exp=…&sig=…`: HMAC-SHA256 over the site, asset, SHA-256 prefix and expiry, with a key derived (HKDF) from `CLOUDHAL_PREVIEW_SECRET` or else `BETTER_AUTH_SECRET`. The signature is the credential, because the sandboxed preview sends no session cookie and has an opaque origin (the route answers `Cross-Origin-Resource-Policy: cross-origin`). Expiries are bucketed to 6 hours, so re-renders keep the same URL and the browser cache hits. Covers, section images, `asset:` references, Markdown `/media/…` images and drafts' never-published uploads are all rewritten; external images keep their URL. A taken-down file answers 410. The playground routes these URLs to their session without the cookie.
- 4e175b1: `render_page` on self-host through an optional Chrome sidecar (#292).
  - **The setting.** `CLOUDHAL_BROWSER_URL` (Chrome's DevTools port) gives the admin Worker a `BROWSER_CDP` binding.
  - **The driver.** `@cloudhal/cloudflare`'s new `devtoolsRenderer` drives it with the shared `cdpSession`: one browser context per render, and the shared browser is never closed.
  - **What it opens.** `render_page` opens only the page's signed preview link. With `RenderDeps.origin` (`CLOUDHAL_RENDER_ORIGIN`, default `http://cloudhal:8788`) it opens the link at that private origin, so a site without a domain renders too. `@cloudhal/core-ts` gains `previewUrlAt`.
  - **The recipes.** The compose file gains a `chrome` profile: no port, and a network shared with Cloudhal only. The Helm chart gains `chrome.*` values: a Deployment, a Service and a NetworkPolicy.
- Updated dependencies [71e377e]
- Updated dependencies [4360189]
- Updated dependencies [ae08828]
- Updated dependencies [0fb2f95]
- Updated dependencies [e8eabce]
- Updated dependencies [c0e8651]
- Updated dependencies [fd496b4]
- Updated dependencies [42ee52a]
- Updated dependencies [b16a16e]
  - @cloudhal/storage@0.12.0
  - @cloudhal/schedules@0.12.0
  - @cloudhal/core-contracts@0.12.0

## 0.11.0

### Patch Changes

- 74ba722: `diffSnapshots` (MCP `diff_snapshots`) no longer lists the site node when it differs only in what every publish rewrites: its live pointer, `rev` and `updatedAt` (#248). `pendingChanges` already left this out, so agents comparing the live snapshot with a draft no longer see a site change that `diff_node` cannot explain. The `publish` tool description now says it waits for a person except for a low-risk article publish in `auto` mode.
- 107365c: A site restored from a D1 backup gets its search back on the next publish (#253). D1 cannot export FTS5 tables, so a backup leaves the index out while `search_state` survives. The planner used to trust that state, so it rewrote only changed nodes, or nothing at all, and search stayed empty until `cloudhal search reindex`. A state whose rows the index no longer has now counts as none, and the next publish or refresh rebuilds the site in full. The search guide gives a D1 backup recipe that D1 accepts.
- Updated dependencies [5f4ce1b]
  - @cloudhal/storage@0.11.0
  - @cloudhal/schedules@0.11.0
  - @cloudhal/core-contracts@0.11.0

## 0.10.1

### Patch Changes

- @cloudhal/core-contracts@0.10.1
  - @cloudhal/schedules@0.10.1
  - @cloudhal/storage@0.10.1

## 0.10.0

### Patch Changes

- 74d7098: RFC-0045 rollout step 7b: **reference and repeater fields are now enabled.** Sites can define `reference` fields (entries of one to five collections of the same site, one or several, with optional conditions) and `repeater` fields (ordered lists of items with up to ten flat sub-fields) wherever the renderer serving them reads the two types. See [docs/guides/fields.md](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/guides/fields.md).
  
  - **Where.** On Cloudflare, once the site Worker serving the site answers `GET /__cloudhal/features` with `fields: 2` (0.9.0 and later): the admin Worker asks the Worker each site is routed to (`SITE`, or an attached `SITE_n`), as it asks for time gates, and remembers a yes for that Worker only. Time gates are now confirmed per site Worker too, so a site on an older attached Worker no longer inherits the installation Worker's answer. Deploy the site Worker first; until it reports `fields: 2`, the types stay refused with `fields_unsupported` on every path. On Node (`cloudhal dev`, `studio`, self-host, Docker) and in the playground, always, since the renderer runs in the same process (`openLocalStore` passes `FIELDS_SUPPORTED`).
  - **Every write path follows the capability:** Studio, MCP, the API, field operations and their dry runs, and every bundle: `cloudhal push` (the admin route passes the store's capability), `pull`, `cloudhal import` (dry runs included), `--replace` and `--revert`. A bundle that defines either type is still refused whole where the capability does not hold, and a site's new snapshot cannot point at another site's held site body to bring the types in.
  - **MCP and Studio.** `update_collection` and `change_field_type` list both types, and `/api/instance` answers `features.referenceFields: true`, on servers that have the capability. The store still decides per site.
  - **A one-time `entry_refs` check per site** (`rebuildEntryRefs`, new core-ts export): the admin Worker's new `refs.rebuild` system job (every five minutes, offset from `lists.backfill`, until every site is done; then two reads a run), and `openLocalStore` at start-up. Rows are written per entry, anchored on the hash each entry was read with, so a concurrent edit keeps its own rows; each chunk is anchored on the site node's hash, so no statement grows with the site's settings; it leaves a site alone while a text ↔ reference type change runs there; progress is in the new `entry_refs_state` table (storage migration `0034_entry_refs_state`), so a run stopped anywhere resumes. It is a safety net and should find nothing to change.
- Updated dependencies [61825b8]
- Updated dependencies [74d7098]
  - @cloudhal/core-contracts@0.10.0
  - @cloudhal/storage@0.10.0
  - @cloudhal/schedules@0.10.0

## 0.9.0

### Patch Changes

- 41d783a: RFC-0045 rollout step 3a: the renderer resolves reference and repeater fields. Both types stay refused on every write path until rollout step 7, so nothing changes for existing sites.
  
  - **`@cloudhal/astro-renderer`.**
    - `entryFields` resolves a reference to cards (`RenderedField.references`: `ReferencedEntry` with group id, id, collection, locale, slug, title, summary, the graph `path` to link with (the locale middleware localizes it), the canonical `url`, cover image and `fromFallbackLocale`), in stored order, by `pickMember`'s locale rule among the members the source's view shows, gates included. `depth: 2` adds each card's own fields, with their references as cards without fields. Resolution is breadth-first over a visited set of groups, one `groupMembers` call per level, and spends the request's 200 targets (`PlaceholderBudget.references`; `placeholderBudget()` includes it); past the budget the rest resolve to nothing, with one `console.warn` per request.
    - A repeater renders its items' sub-fields (`RenderedField.items`), like fields; empty items are left out.
    - An unresolved target leaves nothing behind: no id, no title, no empty item. `value` keeps only the resolved group ids.
    - `GraphSource.groupMembers?` and `GraphSource.referencedBy?` on `SnapshotSource` (in memory: gate-independent indexes built once per snapshot, filtered per view) and `LiveSource` (one `entry_refs` read expanded by the `shared` rule, each candidate resolved like the snapshot's index). `referencedBy` lists entries whose resolved values name the group, exactly as each page resolves them (a translation reads its original only while the view shows it), newest first with ties by id, at most 100.
    - `GraphSource.conversionEntries?` builds the entry maps of a text ↔ reference conversion while one runs (rollout step 4 adds the conversions).
    - `EntryFields.astro` draws references as links (`lang` on a fallback-locale card, a `ul.ch-references` for several) and repeaters as an `ol.ch-items` of nested `dl`s. Old theme copies get both with no change of their own.
    - The site Worker's `GET /__cloudhal/features` answers `{ "gates": 2, "fields": 2 }`.
  - **`@cloudhal/core-ts`.** `getGroupMembers` and `referrerCandidates` (the live renderer's reads, by `site_id`); `conversionEntries`, `conversionTargets`, `conversionCollections` and `foldText` in `./fields`; `resolveFields` takes an optional fourth argument with the conversion maps (`ConvertContext.entries`).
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
- 4a5633d: RFC-0045 rollout step 7a: two fixes ahead of enabling reference and repeater fields. Both types stay refused on every production write path until step 7b; nothing changes for the nine existing types.
  
  - **core-ts (#215).** While a top-level conversion from references runs without a text ↔ reference path (reference (multiple) ↔ repeater, reference single ↔ multiple, a repeater converting away), a stored value still in the old shape that does not convert keeps its `entry_refs` rows through a person's unrelated write, such as a title edit. Before, the write dropped them, and the target's delete guard under-blocked. The writer holds the rows at the old type's paths, the same ones the import rebuild keeps (one helper, `oldShapePairs`), so the rows no longer depend on which touched the entry last.
  - **core-ts: held rows follow their holder's status.** A row a write holds (a value a running conversion did not accept, here or during a text ↔ reference conversion) kept the `source_status` of its last insert, so publishing the holder left the target deletable and unpublishing left it locked. The write now updates the held rows' `source_status` in the same batch, anchored on the entry's new hash.
  - **mcp-server, core-ts (#218).** Once a translation holds its own list for a localized repeater, `get_translation_source` returns the source's whole list for that key under `fields` (in the source's order, with every sub-value) instead of item paths, and names it in the new `wholeLists` output: send it back whole, translated. `save_translation` already refused item paths there (`translation_shape_mismatch`); its hint and the tool descriptions now say what to send. `save_translation` also checks a given `sourceRev` against whole repeater lists (`conflict` when the source moved on); without one they save as before. New core-ts export: `translationSourceValues`.
- Updated dependencies [3b8e846]
  - @cloudhal/core-contracts@0.9.0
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
- Updated dependencies [b6cf70f]
- Updated dependencies [d107895]
  - @cloudhal/core-contracts@0.8.0
  - @cloudhal/storage@0.8.0
  - @cloudhal/schedules@0.8.0

## 0.7.3

### Patch Changes

- 5cb0a5d: `asset_refs` is scoped by site (RFC-0045 §2.5, rollout step 0), and an unchanged import no longer rebuilds it (#196).
  
  - An import, push or pull planned `unchanged` used to rebuild the site's `asset_refs` from rows read at plan time. An edit that committed in between could lose its new row, so the asset it started using could be deleted and showed as unused. The rebuild now runs only in a batch that also writes the node set.
  - The rebuild records only references to assets of the same site, and splits its `INSERT` so each statement stays below 90 KB (large sites could exceed D1's statement limit). Its statements count against the import's 1,000-statement cap.
  - Deleting an asset and the media library's "unused" filter look only at references from the asset's own site, so a foreign archive naming another site's asset no longer blocks its delete or hides it.
  - A publish that changes an asset now also purges the pages that show it through a typed `image` or `richText` field (RFC-0041), not only through covers, bodies and sections.
  - While a field rename runs, entries not rewritten yet still hold the old key. Both the rebuild and the purge planner now read those entries through the definition's `migration.fromKey`, as the renderer does. An archive exported mid-rename keeps those entries' rows, and an asset change purges their pages.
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
- @cloudhal/core-contracts@0.7.2
  - @cloudhal/schedules@0.7.2
  - @cloudhal/storage@0.7.2

## 0.7.1

### Patch Changes

- 24fe76b: Security fixes from the CodeQL backlog on `main`.
  
  - **Prototype pollution.** A2UI `updateDataModel` paths (`@cloudhal/core-ts/interop`) that name `__proto__`, `constructor` or `prototype` at any depth are now refused with an `InteropError` instead of being skipped, step into arrays by index only, and write own properties only; an input whose component id is one of those keys gets the data key `<id>-value`. Surface pointers the page writes through (an input's `value`/`checked`, a Scrolly's `step`, a Button action's `path`) may not name those keys (a `checkSurface` issue); read bindings still may. The Build eval's sample inputs never write through them, and `set_chrome` and `update_entry`'s `fields` merge patch refuse them as keys. `RESERVED_KEYS` and `isReservedKey` are new in `@cloudhal/core-ts/names`.
  - **Plain text from HTML.** `htmlText` (meta and feed descriptions, JSON-LD, table-of-contents labels) is plain text: `&lt;script&gt;` in markdown is the text `<script>`, as before, and every place it goes escapes it (now tested sink by sink). Tags are dropped with a linear scan, and entities are decoded once (`&amp;#60;` is the text `&#60;`, no longer `<`).
  - **Linear scans (AGENTS.md rule 13).** The svg sniff of uploads (exponential on `<!--` followed by many `--><!--`), the code-fence opener of surface bodies, the rich-text-to-text and text-to-rich-text field conversions, hostname normalization, the leading-H1 check of articles, the table of contents, the `::embed` check, the sender-address check (`isMailAddress`, new in `@cloudhal/api`; `MAIL_ADDRESS` in `@cloudhal/cloudflare/mail` is deprecated) and Studio's origin trim no longer backtrack. Each gives the old regex's answers; one intended difference: an svg comment ends at its first `-->`.
- @cloudhal/core-contracts@0.7.1
  - @cloudhal/schedules@0.7.1
  - @cloudhal/storage@0.7.1

## 0.7.0

### Patch Changes

- d363160: Remote MCP clients can now register themselves (RFC-0044 Phase 3a, ADR-0045). Clients that name an HTTPS Client ID Metadata Document as their `client_id` (Claude Code, Codex, VS Code) are accepted through `@better-auth/cimd`, fetched with the media import's SSRF-safe transport (pinned on Node, DoH-checked on Workers; https only, public addresses only, no redirects, 5 KB, 5 s). Clients without one (Cursor) use dynamic client registration at `/api/auth/oauth2/register`: public clients only, rate-limited per address and per day, capped at 5,000, and pruned by the scheduler after 30 unused days. Document clients are fetched at most hourly per client, with budgets in Cloudhal's own counters that never lock out stored clients, a cap of 5,000 that evicts unused clients (the well-known clients' hosts are exempt), pruning after three hours unused, and a failed refetch that refuses the client; migration `0032_oauth_client_kind_index` indexes them. Redirect URIs must be https, loopback http (any port) or a native app's private-use scheme (`cursor`, `vscode`, reverse-domain, `CLOUDHAL_MCP_REDIRECT_SCHEMES`), and the client host list applies at every authorization. With DCR off, the clients it registered earlier cannot start new authorizations. The consent screen shows client names plain and short, a document client's host first, and marks self-registered clients as unverified. `CLOUDHAL_MCP_CIMD=off`, `CLOUDHAL_MCP_DCR=off`, `CLOUDHAL_MCP_CLIENT_HOSTS` and `CLOUDHAL_MCP_REDIRECT_SCHEMES` control it on both runtimes, and the Docker compose file passes them through. The Phase 2 server-side test client (`OauthServer.createClient`) is removed. `set_embargo` through an OAuth connection now files the gate for a person's approval instead of leaving it unapplied, and the request is notified while it waits. `safeFetch` results carry the response headers.
- Updated dependencies [6057871]
- Updated dependencies [d363160]
  - @cloudhal/storage@0.7.0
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
- Updated dependencies [c15218e]
  - @cloudhal/storage@0.6.5
  - @cloudhal/schedules@0.6.5
  - @cloudhal/core-contracts@0.6.5

## 0.6.4

### Patch Changes

- @cloudhal/core-contracts@0.6.4
  - @cloudhal/schedules@0.6.4
  - @cloudhal/storage@0.6.4

## 0.6.3

### Patch Changes

- @cloudhal/core-contracts@0.6.3
  - @cloudhal/schedules@0.6.3
  - @cloudhal/storage@0.6.3

## 0.6.2

### Patch Changes

- 7223152: `importSite` (behind `cloudhal pull`, the admin bundle route `cloudhal push` uses, and `cloudhal import`) now checks a bundle's project row before inserting it: it must be the site node's project (`projectId`), a valid Project, with its `id` and `rev` columns matching its body. Before, a bundle could plant any projects row.
- d91ef8f: Dependency patch updates (#115). `@cloudhal/api` depends on Better Auth 1.7.12 and on exactly the versions it uses itself: `@better-auth/core` and `@better-auth/api-key` 1.7.12, `@better-auth/utils` 0.5.0 and `better-call` 1.4.4. `@cloudhal/cloudflare` asks for zod ^4.6.7 (GHSA-mrhx-c7xc-m3w5 is fixed in 4.6.6). `@cloudhal/core-ts` and `@cloudhal/astro-renderer` use marked ^18.1.1. `@cloudhal/core-ts` and `@cloudhal/schedules` use temporal-polyfill 1.0.6. `@cloudhal/astro-renderer` uses vite ^8.3.5. The Studio shipped in `@cloudhal/cli` is built with React 19.3.1, TanStack Router 1.170.46 and TanStack Query 5.104.5. marked 18.1.1 splits a few unusual markdown inputs differently: a blockquote ends before an unquoted line that follows a heading, rule or HTML block, and indented HTML blocks interrupt a paragraph. A stored body like that keeps rendering and shows virtual block ids until its next write.
- f73d05a: RFC-0042 §4, #110: `queryContentEntries` (the API's `GET /entries?where=…`, Studio's lists, MCP `list_entries`) answers `where`, `orderBy`, status, locale, `limit` and `offset` in SQL from the new `entry_list_values` side table once a collection is ready, instead of reading and evaluating the whole collection; results are the shared evaluator's, which stays the fallback (term filters, collections not ready, operands SQL cannot compare exactly) and the oracle of a seeded property suite on SQLite, D1 and Durable Object SQLite. On the 10,000-entry benchmark the store path drops from 124 ms CPU / 10,001 rows (SQLite) and 176 ms / 10,003 rows read (D1) to 0.6 ms / 22 rows and 5.3 ms / 5,068 rows read; a page at offset 4,980 costs about the same as the first.
  
  The store keeps the table exact. Entry creates, updates, moves and deletes write an entry's rows (its `listFields` values as `resolveFields` reads them) in their own batch, and an original's write rewrites its same-site translations' rows; site writes and field operations that change a collection's list definitions reset its readiness in the same batch, and imports reset the site's. A race never refuses a write: it marks the collection not ready. New `rebuildListValues(sql, options)` is the resumable, budgeted backfill (guarded per chunk, safe to run concurrently; `budget.statements` bounds every statement it issues, `start` rotates where a run begins, `tidy` removes rows of unlisted collections); `updateSite`, finished field operations and `importSite` run it for what they reset, and `openLocalStore` runs it on open. A field operation's revert resets every listed collection whose values its restored bodies change. `deleteContentEntry` behaves as before.
  
  `revertTagsToTerms` now leaves an entry that was edited after the migration's before-snapshot (by a concurrent write, or before a resumed run) as it is and reports it in `edited`, instead of restoring its earlier fields, status or collection.
- f669266: `importSite`, used by `cloudhal pull`, by the admin bundle route `cloudhal push` uses, and by `cloudhal import`, now runs every check before it writes anything, the bootstrap conflict and the 1000-statement limit included, and plans the media ledger with them. A refused bundle leaves the target as it was; before, node bodies could land ahead of a conflict and snapshots ahead of the size limit. Only a storage failure can stop it between its writes, and importing the bundle again completes it. New checks, each before the first write:
  
  - Every node body the target lacks must be a valid contract document of the kind of each snapshot ref that points to it, with that ref's id and rev, of the bundle's site (precompiled validators). A body no snapshot references is refused. Before, a body was only checked against its hash, so a crafted bundle could put invalid content behind the published snapshot.
  - Node and snapshot ids may not belong to another site of the target, each appears once, and no two nodes share a kind and key or a translation group and locale (the node batch's unique keys).
  - Every takedown entry has its fields with their types (`reason`, `legal`, `by`, `at`).
  - The media ledger (`snapshot_blobs`) reads the target's own asset bodies, never the bundle's text for a body the target already holds.
  
  New `planImport(to, bundle, options)` returns what an import would change, without writing:
  
  - the nodes added, changed and removed;
  - the snapshots and node bodies to add;
  - whether the project row is new;
  - the listed media that are present, missing, of another size or taken down on the target;
  - the bundle's takedowns, those whose bytes the target holds (an import deletes them) and those its ledger does not hold yet.
  
  With `report: true` it returns a bootstrap conflict and missing media instead of throwing them. A node body that is not JSON is refused as `blob <hash> is not JSON` instead of with the parser's message.
- 786a455: New `restoreBundle(from, snapshot)`: a site bundle of one snapshot's nodes, rebuilt from the stored node bodies, for `importSite(…, { mode: "replace" })`, which checks it like any bundle. The site's working copy and published pointer become that snapshot's again (`cloudhal import --revert`, RFC-0039). Revs only move forward: a node the site holds at the snapshot's rev or a later one, with other content, comes back at the rev after its current one, so a Studio tab or agent still holding a rev that node had gets a conflict instead of saving over it; a node whose content already is the snapshot's is left as it is. It lists the media those nodes need and carries the store's takedowns among them, so taken-down content stays down; a missing node body, or one that is not the node its snapshot ref names, is refused before anything is written. `exportSite`'s output is unchanged.
- Updated dependencies [d91ef8f]
- Updated dependencies [970c8a1]
- Updated dependencies [6cb7945]
- Updated dependencies [8a30e30]
  - @cloudhal/schedules@0.6.2
  - @cloudhal/storage@0.6.2
  - @cloudhal/core-contracts@0.6.2

## 0.6.1

### Patch Changes

- 40dbfcb: Gaps an agent hit building a site through MCP:
  
  - **Section-only theme blocks in article bodies are refused.** A theme block type with `where: ["section"]` (say `link-cards`) has no component in an article, and drew "unknown component" there. `create_entry`/`update_entry` now refuse it inside a body ```` ```surface ```` fence (`invalid_surface`, with the component's path); primitives, built-in blocks and theme blocks that allow `body` stay. `get_catalog`'s "In article bodies" lists which blocks a body may use and which are page sections only.
  - **`list_entries` lists every collection by default**, not only `posts`: a site whose articles live in `blog` got `[]`. `where`/`orderBy` need the collection whose list fields they use; without one they are refused (`invalid_query` at `collection`) instead of ignored.
  - **`long-line` gives a text column one verdict.** It counted characters over a rounded line count, so how full a paragraph's last line was decided whether it passed, and identical paragraphs in one column disagreed. It now counts the characters on each rendered line, leaves each paragraph's last line out, and pools the paragraphs of one width and font: one example per column, with its width and how many paragraphs it holds.
  - **Blog starter:** a primary surface `Button` in an article body keeps its `on-brand` text; the body's link colour no longer applies to buttons (it failed contrast at 2.5:1 light, 1.3:1 dark).
- 028f396: A collection's template may now sit on top of a page at its prefix: `set_collection_permalink` with `posts` → `/blog/{slug}` no longer fails with `path_conflict` because a page lives at `/blog`. That page is the collection's index page (RFC-0038), so only pages strictly under the prefix conflict, in the template check, its SQL race guard (`noPageUnder`) and the reverse check on page writes. Studio's "Create listing page" now works for a collection with its own permalink too.
- @cloudhal/core-contracts@0.6.1
  - @cloudhal/schedules@0.6.1
  - @cloudhal/storage@0.6.1

## 0.6.0

### Minor Changes

- 321e8be: Collections stage 3 contract and pure core (RFC-0042 step 1, ADR-0044). `CollectionSettings` gains optional `listFields` (up to 4 field keys), `expiry` (`{ field, action: "unlist" | "hide", afterMinutes? }`) and `structuredData` (`{ type: "Event" | "JobPosting" | "Product" | "Recipe", properties }`, each property sourced by `kind`: `field`, `entry`, `site` or a plain-text `text` constant); `contentList` sections gain `where` (up to 4 `FieldCondition`s) and `orderBy` (`FieldOrder`), both new in `common.schema.json`. New `@cloudhal/core-ts/structured-data`: the closed preset table, `checkStructuredData` (save-time mapping check) and `structuredDataFor` (an entry's JSON-LD, none when a required value is missing, capped at 32 KB). `@cloudhal/core-ts/fields` adds the listing evaluator (`checkFieldQuery`, `parseFieldQuery`, `matchesFieldQuery`, `compareByField`) and the derived expiry gate (`fieldGateInstant`, `expiryInstant`, `effectiveUntil`, `dayStartIn`). Nothing reads them yet: no behaviour change.
- 3e93878: Collections stage 3 in the renderer (RFC-0042 step 3, ADR-0044). A collection's `expiry` gives every entry a derived gate (`min(availability.until, field date + grace)`; a date ends at the next day's start in the site's zone), applied by both published sources at render time: `unlist` keeps the entry's page but leaves `entries()`, `allEntries()`, term filters and archives, related posts, feeds, the sitemap, `llms.txt` and search (search rows' `gateUntil`); `hide` answers 404 like an expired `availability`. The gate index adds every derived instant and every value instant of date/datetime list fields, so the edge cache expires there without a purge; previews ignore derived gates and say "Ended on …". New theme APIs: `GraphSource.queryEntries` and `queryEntries(source, q)` (`./queries`) list a collection by its list fields (`where`, `orderBy`, `sort`, `filter`, `limit`, `offset`, `includeExpired`) with one evaluator on live and snapshot sources; `contentListEntries`; `GraphSource.routableEntries` (entries with a public URL, unlisted included); `withStructuredData` and `entryStructuredData` (`./seo`) replace the generic `BlogPosting` with the collection's JSON-LD preset when the entry has every required value. `ContentList.astro` honours `where`/`orderBy`, also for theme copies that pass a source's list. `entryHead` is unchanged, so old themes keep today's output; the blog starter calls `withStructuredData` and `contentListEntries`. The site Worker's `GET /__cloudhal/features` answers `{ "gates": 2 }`, and writers (store, API, MCP, bundle import) refuse a new or changed `expiry` with `409 gates_unsupported` until it does (`GateSupport.enforced(siteId, version)`, `EXPIRY_GATES_VERSION`). A live entry whose published change adds a derived gate or moves it earlier is never low risk in `auto` mode (`expiringEntries`, auto-check code `expires`, for publishes and releases). Sites without the new settings render as before.
- 90d0828: Collections stage 3 in the store and the API (RFC-0042 step 2, ADR-0044). `updateSite` checks the new collection settings when they change: `listFields` and `expiry.field` name fields of the collection (`unknown_field`), the expiry field is a date or datetime field (`invalid_expiry`), and a structured-data preset passes `checkStructuredData` (`structured_data_invalid`; warnings are not refused). Unlisting, dropping or retyping a list field, or dropping a select option, that `contentList` sections still filter or sort by is refused as `list_field_in_use` naming the pages, kept true by a guard on the site CAS. Page writes check changed `contentList` `where`/`orderBy` against the collection's list fields (`invalid_query`, with `sections/<i>/…` paths). Field operations follow: `rename_field` renames the field in `listFields`, `expiry`, structured-data sources and sections' queries in phase A's batch (and back on revert); `remove_field` refuses while any of them names the field; `change_field_type` refuses when the new type would break them. New `queryContentEntries` (and `applyFieldQuery`) filters and orders a collection's entries by list fields with the shared evaluator over resolved values. `GET /api/sites/:id/entries` takes `where` (JSON), `orderBy` (JSON), `limit` (1–100) and `cursor`; with `limit` it answers `{ entries, total, nextCursor? }`, without it the plain array as before. New error codes `invalid_query`, `structured_data_invalid`, `invalid_expiry` (422) and `list_field_in_use` (409). Sites without the new settings behave as before.

### Patch Changes

- 84c6d94: Typed fields follow-ups (RFC-0041). One asset check for field values, `fieldAssetIssues` in `@cloudhal/core-ts/media` (with `fieldAssetRefs` and `newFieldAssetRefs`), now used by both the store's entry write and MCP's `create_entry`/`update_entry` precheck; same codes and messages. Machine translation now follows §5: `get_translation_source` returns only the localized text and rich-text field values to translate (`fields`) and names the shared ones (`sharedFields`); `save_translation` takes translated `fields`, refuses shared ones in precheck with `field_not_localized` (paths in `details.issues`), and no longer copies the source's field values into a new translation in the same site. New helpers in `@cloudhal/core-ts/fields`: `localizedFieldValues`, `translatableFieldValues`, `sharedFieldKeys`, `sharedFieldIssues`. Studio's "write by hand" draft copies only localized field values.
- Updated dependencies [321e8be]
  - @cloudhal/core-contracts@0.6.0
  - @cloudhal/schedules@0.6.0
  - @cloudhal/storage@0.6.0

## 0.5.0

### Minor Changes

- 672b993: Typed custom fields, step 1 (RFC-0041 / ADR-0043). `Site.collections.<key>.fields` takes an ordered list of 1–30 field definitions in nine types (`text`, `richText`, `number`, `boolean`, `date`, `datetime`, `url`, `image`, `select`), discriminated by `type`, each with per-locale labels, `localized` and (except `boolean`) `requiredToPublish`. The new `@cloudhal/core-ts/fields` subpath (Worker-safe, eval-free) checks definitions (reserved keys, unique keys and options, 30 per collection, 200 per site, 256 KB of collection settings, the plain-edit guard), checks values through ADR-0030's `validateProps` (only changed values; unknown keys refused once a collection has definitions; 256 KB per entry), checks `requiredToPublish`, emits the JSON Schema agents receive (strict-mode safe), and resolves values across translations (`resolveFields`). Nothing reads it yet: the store, API, MCP, Studio and renderer adopt it in later steps, so nothing changes for existing sites.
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
- bd5af88: Typed custom fields, step 2 (RFC-0041 / ADR-0043): the store and the API enforce field definitions.
  
  - **Site writes** (`updateSite`, `createSite`, `PUT /api/sites/:id/collections/:key`, dry run included) check definitions: reserved (`field_key_reserved`) and duplicate keys or options, `minimum` above `maximum`, 30 fields per collection and 200 per site (`too_many_fields`), 256 KB of collection settings (`too_large`). A plain edit never loses a value: changing a field's `type`, `localized` or `multiple`, or dropping a key or a select option that an entry still holds, is refused with `409 field_change_needs_operation`, naming the field operation to use. Other site writes do not re-run the checks.
  - **Entry writes** check only the field values that changed: `422 invalid_fields`, `unknown_field` (a new key without a definition, once the collection has definitions; stored unknown keys are kept), `field_not_localized` (a translation's own copy of a non-localized value) and `required_field` (review or published without a `requiredToPublish` value; drafts save freely). `fields` is capped at 256 KB per entry in every collection when it changes (`too_large`). Image values must be image assets of the site, and image and rich-text asset references are recorded in `asset_refs` under `fields.<key>`, so a used file cannot be deleted. Every refusal lists its problems with paths in `details.issues` (`fields/startsAt/at`).
  - **API inputs** remove a key with `null` in a collection that has definitions. Collections without definitions keep `fields` as any JSON, exactly as before.
  - **Search**: `text` and `richText` fields marked `searchable` add their words to the entry's search text at the next publish (off by default; sites without searchable fields index byte for byte as before).
  - `refuseFieldIssues` and `fieldRefusalCode` are exported from `@cloudhal/core-ts/fields`.

### Patch Changes

- Updated dependencies [672b993]
  - @cloudhal/core-contracts@0.5.0
  - @cloudhal/schedules@0.5.0
  - @cloudhal/storage@0.5.0

## 0.4.0

### Minor Changes

- c287a09: First-class collections, step 1 (RFC-0040 / ADR-0042). `Site.collections.<key>` takes optional `labels` (singular and plural per locale), `icon`, `feed`, `sitemap` and `sort` next to `permalink`, with at most 50 collections per site. `SiteGraphStore.listCollections(siteId)` returns the registry: declared collections, those inferred from existing entries, and `posts`, with entry counts per status. The new `@cloudhal/core-ts/collections` subpath adds `collectionLabel` and `collectionSettings` for themes. Nothing changes for existing sites.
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

- Updated dependencies [c287a09]
  - @cloudhal/core-contracts@0.4.0
  - @cloudhal/schedules@0.4.0
  - @cloudhal/storage@0.4.0

## 0.3.13

### Patch Changes

- 6a39c6d: Fix: sites whose theme was copied from the starter before 0.3.11 rendered empty pages (200 with no body). Their `EntryList` calls the renderer's old one-argument `entryPath(entry)` (and `.map(entryPath)`), which became `entryPath(site, entry)` in 0.3.11. `entryPath` accepts the old call again (deprecated; it ignores collection permalinks — pass the site to get them).
- @cloudhal/core-contracts@0.3.13
  - @cloudhal/schedules@0.3.13
  - @cloudhal/storage@0.3.13

## 0.3.12

### Patch Changes

- 84d1fc3: `@cloudhal/core-ts/locale-paths`: the locale URL helpers (`localeRouting`, `localizedPath`, `localeUrl`) move from the renderer into core-ts, browser-safe, with `itemUrl(site, origin, item)` for a page's or entry's public URL. `@cloudhal/astro-renderer/locales` re-exports them unchanged.
- @cloudhal/core-contracts@0.3.12
  - @cloudhal/schedules@0.3.12
  - @cloudhal/storage@0.3.12

## 0.3.11

### Patch Changes

- 55deb41: RFC-0038 step 1: `Site.collections.<key>.permalink` in the contracts (a template, `/blog/{slug}`; v1 is fixed segments plus `{slug}`), and `entryPath(site, entry)` / `entryAt(site, path)` in `@cloudhal/core-ts` (also `@cloudhal/core-ts/permalinks`). Every entry URL in the renderer, starter, API, MCP server, CLI and Studio now comes from them; with no `collections` set, every URL is the same as before. The renderer's one-argument `entryPath(entry)` is replaced by core's `entryPath(site, entry)` (re-exported from `@cloudhal/astro-renderer/routing`); themes pass the site, or `MediaContext.permalinks`.
- 2d0a257: Collection permalinks, step 2 (RFC-0038 §3–§4): changing a collection's permalink in a site update adds a prefix redirect from the old URL prefix to the new one, in every locale and in the same batch as the site update. A template may not overlap another collection, a taxonomy archive, a page or a reserved path (`path_conflict`/`reserved_path`), and pages and archives may not be created inside a configured prefix. The search index rewrites entry links on the next publish.
- 4cd475d: Collection permalinks, step 3 (RFC-0038 §5): Studio's Site settings has a Collections section, one row per collection with the URL prefix before `/{slug}` and a real entry's address; saving goes through the site update, which writes the permanent redirect, and a path conflict shows on the row. The new MCP tool `set_collection_permalink` (`site:write`) moves a collection's URLs and always waits for a person, in every mode, with a prompt listing the old and new template, example entries' old and new URLs and the redirect; `dryRun: true` returns that plan without changing anything, and overlaps are refused before anyone is asked. `get_site` documents `collections`. `SiteGraphStore.updateSite(site, { dryRun: true })` runs every check without writing. A menu item for a collection links to a published page at the collection's permalink prefix when there is one, before the page that lists the collection. The blog starter's README describes collection permalinks. Only someone who may change site settings (`site:settings`) approves it: tool policies take a new `approverScopes`.
- Updated dependencies [55deb41]
  - @cloudhal/core-contracts@0.3.11
  - @cloudhal/schedules@0.3.11
  - @cloudhal/storage@0.3.11

## 0.3.10

### Patch Changes

- @cloudhal/core-contracts@0.3.10
  - @cloudhal/schedules@0.3.10
  - @cloudhal/storage@0.3.10

## 0.3.9

### Patch Changes

- @cloudhal/core-contracts@0.3.9
  - @cloudhal/schedules@0.3.9
  - @cloudhal/storage@0.3.9

## 0.3.8

### Patch Changes

- @cloudhal/core-contracts@0.3.8
  - @cloudhal/schedules@0.3.8
  - @cloudhal/storage@0.3.8

## 0.3.7

### Patch Changes

- @cloudhal/core-contracts@0.3.7
  - @cloudhal/schedules@0.3.7
  - @cloudhal/storage@0.3.7

## 0.3.6

### Patch Changes

- @cloudhal/core-contracts@0.3.6
  - @cloudhal/schedules@0.3.6
  - @cloudhal/storage@0.3.6

## 0.3.5

### Patch Changes

- @cloudhal/core-contracts@0.3.5
  - @cloudhal/schedules@0.3.5
  - @cloudhal/storage@0.3.5

## 0.3.4

### Patch Changes

- @cloudhal/core-contracts@0.3.4
  - @cloudhal/schedules@0.3.4
  - @cloudhal/storage@0.3.4

## 0.3.3

### Patch Changes

- @cloudhal/core-contracts@0.3.3
  - @cloudhal/schedules@0.3.3
  - @cloudhal/storage@0.3.3

## 0.3.2

### Patch Changes

- @cloudhal/core-contracts@0.3.2
  - @cloudhal/schedules@0.3.2
  - @cloudhal/storage@0.3.2

## 0.3.1

### Patch Changes

- Updated dependencies [4a46df0]
  - @cloudhal/storage@0.3.1
  - @cloudhal/schedules@0.3.1
  - @cloudhal/core-contracts@0.3.1

## 0.3.0

### Patch Changes

- Updated dependencies [c70d3fa]
  - @cloudhal/storage@0.3.0
  - @cloudhal/schedules@0.3.0
  - @cloudhal/core-contracts@0.3.0

## 0.2.0

### Minor Changes

- 6612f2c: `cloudhal deploy` runs in Cloudflare Workers Builds (`WORKERS_CI=1`), so a Deploy to Cloudflare button can set up a whole installation (docs/guides/deploy-button.md). Names come from the committed `wrangler.jsonc`, and a database id there is used without any D1 call. The starter site is seeded under `cloudhal.json`'s `siteId` when the checkout has none. Secrets stay on the Workers: only missing ones are generated, and the deployment token is new on every build. The setup link is never printed; the first build explains how the owner sets their own setup token. `seedStarterSite` takes an optional `siteId`.
- 82fa917: Four surface gaps found while building interactive articles (RFC-0022, after 22e).
  - **Computed comparisons:** a `visible` condition or `if`'s `cond` takes a call as an operand, e.g. `{"lt": [{"call": "calculate", …}, {"call": "calculate", …}]}`, within the same nesting and call limits. `evaluateCondition` takes an optional `ResolveContext`.
  - **`Toggle` label:** a labelled Toggle shows its label as a `<legend>`, as RadioGroup does.
  - **`Table` columns:** `hideOnPhone: true` keeps a column (never the first) out of the phone card.
  - **`formatNumber`:** `minDigits` keeps trailing zeros (9.60).
  - **Runtime:** it is now `surface.11.js`; the earlier names keep working.

### Patch Changes

- @cloudhal/core-contracts@0.2.0
  - @cloudhal/schedules@0.2.0
  - @cloudhal/storage@0.2.0

## 0.1.1

### Patch Changes

- @cloudhal/core-contracts@0.1.1
  - @cloudhal/schedules@0.1.1
  - @cloudhal/storage@0.1.1

## 0.1.0

Initial public release. See the [README](https://github.com/cloudhal-dev/cloudhal#readme) and the [docs](https://github.com/cloudhal-dev/cloudhal/tree/main/docs).
