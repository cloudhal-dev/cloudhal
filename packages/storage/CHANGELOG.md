# @cloudhal/storage

## 0.21.1

### Patch Changes

- @cloudhal/core-contracts@0.21.1

## 0.21.0

### Minor Changes

- 62fe0b4: The Owner can approve a copy of one site (RFC-0064): the server part of a `cloudhal pull` that needs no deployment token. An approval in a signed-in session gives a one-use code, which the command exchanges for a token that only reads that site and ends after an hour. Studio asks the Owner on its own page (`/pull/approve`), and Site settings show a running copy with **Stop**. The command follows. New table `export_grants` (migration 0057).

### Patch Changes

- @cloudhal/core-contracts@0.21.0

## 0.20.0

### Minor Changes

- 7914191: `cloudhal push` writes a large site to a deployment in pages (RFC-0063 phase 4, #986). Until now the whole site went in one request, which failed for a large one. The deployed site changes in the last step or not at all. A push that breaks off is run again and sends only what has not arrived yet. An edit made on the deployment meanwhile is never overwritten, with `--replace` too: the push stops and names the pages or entries. One push may change at most 10,000 of them. `--cancel-schedules` now cancels open releases just before the new content lands, so a push that breaks off earlier cancels nothing. This needs both the CLI and the deployment at this version: deploy first, then push. To an older deployment the CLI still sends one bundle, and an older CLI can still push to a newer deployment. The database gets three new tables, which are empty except while a push runs.
  
  `cloudhal push` also says more clearly why a deployment refused it. It no longer calls every refusal a diverged copy, and it stops when the deployment does not answer how it takes a site.

### Patch Changes

- b8a2a91: A busy D1 database that refuses a request no longer looks like an unknown failure (#984). Over REST the answer is `503 overloaded` with a `Retry-After` header; over MCP it is an `overloaded` error that says how many seconds to wait. When an edit was stored and only its snapshot was refused, the answer is a success: it carries the edit's new `rev` and a `snapshot` with `pending: true`, and the site's next snapshot includes the edit. So an agent no longer repeats an edit that is already saved. Cloudhal does not send a refused request again by itself. A live page or article whose first snapshot is refused now waits 30 seconds before it tries again; before, it asked again without a pause.
- @cloudhal/core-contracts@0.20.0

## 0.19.0

### Minor Changes

- 5b4148c: Every write of a node now leaves a mark in the new table `site_dirty`, in the same atomic batch: which version was written, who wrote it and when (RFC-0059, amendment of 2026-12-28, phase A, #941). Nothing reads the marks yet and snapshots are taken as before; later versions build a site's history from them. Migration `0054_site_dirty`; an older version keeps working on the migrated database, and its writes stay recognisable. A save writes one or two rows more, and the table holds at most one row per node, also for deleted ones.
  
  `SiteGraphStore.as(actor)` answers the same store writing as that person or agent, and `openLocalStore` and `importSite` take an `actor`. The REST API, the MCP server and the CLI use it. `RELEASE_EXECUTOR_COST` is 27 (it was 26): a release's pointer move has a mark too.
- 2fa0865: RFC-0059 3a-E2 (#792): migration `0050_drop_snapshot_blobs` drops the `snapshot_blobs` table and its index. Nothing has written or read the table since 0.18.0 (#769); snapshot buckets (`bucket_blobs`) are the only media root. Site deletion no longer lists it.
  
  **Rollback:** once this migration has run, never roll back below 0.18.0. Releases before 0.18.0 write `snapshot_blobs` on every snapshot and release publish, and fail without the table. Rolling back to 0.18.x stays safe.
- 49c355e: Opt-in snapshot squash (RFC-0059 §4.4, #677): `Site.history.squash` (`{ "after": "P30D" }`, off by default) folds the automatic snapshots of an agent's session or run into its last one once they are older than `after`. Folded snapshots keep their header, with `squashedInto`; snapshots that were published, named, or taken by a person, and any an approval or a release names, are never folded. Only a person with `site:settings` can set it: MCP tools, imports and pushes leave a site's own setting alone. The `snapshots.squash` job runs on the admin Worker, on self-host and in `cloudhal studio`. Migration `0053_snapshot_squash`. Snapshots from before this version are never folded, because nothing recorded whether they had been live.
  
  A folded snapshot is still listed, with `squashedInto`. Whatever needs its content (publish, diff, refs, a preview link, MCP's `diff_snapshots` and `diff_node`) answers `snapshot_squashed` (409) and names the snapshot it went into. A rollback to one does too, until the call confirms that id: `{ "confirmSquashedInto": "snap_…" }` on `POST …/snapshots/:id/rollback`, or the same input on MCP's `rollback` (refused for a snapshot that was not folded). Exports leave folded snapshots out, in both bundle formats, and keep the parent chain whole.
- 0d396f7: A snapshot now lands only while the one it was made from is still the site's newest, so a site's history is one line, also when many agents save at once (RFC-0059, amendment of 2026-12-28, phase B, #942). Before, two snapshots taken at the same moment shared a parent, and one of them could not be rolled back to. History that already forked keeps reading and rolling back as before.
  
  - A save that another snapshot overtakes tries again, or answers the snapshot that recorded its change. A tool call over MCP may therefore answer a snapshot another agent took; a node's history names whoever wrote each change. After two seconds of that, the snapshot is written anyway, and the next one puts the history right. `cloudhal_snapshot_contention_total` on `/api/metrics` counts these cases.
  - New `SiteGraphStore.recordSave(siteId, input)` for the snapshot after an automatic save; `createSnapshot` always writes one of its own. New store option `snapshotWaits` for tests.
  - Migration `0055_snapshot_recorder`, a table with at most one short-lived row per site. An older version keeps working on the migrated database.
  - `cloudhal deploy`, and `cloudhal studio` and `cloudhal mcp` when they start, mark their sites as "anything may have changed", because an older version may have written to them.

### Patch Changes

- Updated dependencies [49c355e]
  - @cloudhal/core-contracts@0.19.0

## 0.18.0

### Minor Changes

- b7eb589: Node bodies are written under the site key (RFC-0059 3a-B2, #766). Snapshot create, release apply, release pinning and sync import now put `nodes/<siteId>/<hash>.json`, and their existence check looks at that key only, so a body held only under the old global key `nodes/<hash>.json` is written again for the site. Release pinning keeps its `head`-gated cap. Readers try the site key first, then the global key, so bodies written before this release still read.
  
  `cloudhal gc --move-bodies [--remote] [--site <id>] [--dry-run]` copies under the site key the old global bodies the site still names: its working copy, every snapshot bucket and the releases that can still publish. Each run is budgeted, and an unfinished pass resumes from a cursor kept in the new `gc_moves` table (migration `0052_gc_moves`). It prints copied, already there and missing, and never deletes a global body. With `--remote` it calls the deployment's new `POST /api/admin/gc/move-bodies` (deployment token).

### Patch Changes

- 2dc60bb: `@cloudhal/storage/testing` adds `onMiniflare`, `miniflareSkipped` and `MINIFLARE_SKIP_ENV`. With `CLOUDHAL_TEST_SKIP_MINIFLARE=1`, a suite's Miniflare half is registered as skipped, with the switch in its title. Only the contributor setup run sets it (#824, #814).
- 269f255: Test helpers (#819, part of #814):
  - **`createTableReset` (`@cloudhal/storage/testing`).** It now empties every table that exists at reset time, including one a store creates on first use. When the cheap reset fails, it falls back to the full drop-and-migrate.
  - **`describeSiteGraphStore` (`@cloudhal/core-ts/testing`).** It takes an optional shard (`{ index, count }`), so a slow backend can run its part of the suite in several files. Its suites reset shared databases with `createTableReset`.
- @cloudhal/core-contracts@0.18.0

## 0.17.0

### Minor Changes

- 7deb121: The activity routes filter by audit channel (RFC-0061 phase 2, ADR-0062).
  
  - **Index:** migration `0048_audit_channel` adds `audit_channel ON audit (site_id, channel, id) WHERE channel IS NOT NULL`. It is numbered below `0049` and `0051` but still applies to databases that already have them, because the migrator applies every migration name not yet recorded.
  - **Filter:** `GET /api/sites/:siteId/activity` and `GET /api/activity` take `channel=studio|rest|mcp|schedule|cli`. Any other value is a 400. `audit:read` and the own-rows rule are unchanged: without `audit:read`, the channel narrows a person's own rows and never widens them.
  - **Runtime:** `@cloudhal/agent-runtime` exports `isAuditChannel`, plus `auditListQuery` and `AuditListFilter`, the SELECT that `AuditLog.list` runs.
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
- 5d39ee3: RFC-0059 3a-C (#767): a site-local retention sweep. Migration `0047_gc` adds `gc_state` and `gc_objects`; the `gc.sweep` system job (admin Worker, self-host, `cloudhal studio`/`mcp`) takes one site a run under a lease and budgets, and walks unreachable snapshot buckets, render and index packs, bundles older than 30 days, site-keyed bodies (15-minute quarantine) and media: mark, re-check, delete. `CLOUDHAL_GC` sets each phase to `on`, `report` or `off` (default: `on` for packs and bundles, `report` for the rest; an unknown value is refused at start). Snapshot, release and sync-import writes are refused with `ConflictError` `gc_in_progress` (409) while one of their new bodies is being collected. New: `cloudhal gc [--dry-run] [--site <id>] [--remote]`, `GET`/`POST /api/admin/gc`. Self-host's own daily bundle sweep is removed; the sweep's bundle step replaces it.
- caf59e1: Snapshot rows with a tree store only their header (RFC-0059 1b-3, #685). The three row writers (`createSnapshot`, release apply, bundle import) write `body` without `nodes` when they write the tree; a site whose latest snapshot predates trees keeps writing full rows until the backfill reaches it. `getSnapshot`, `latestSnapshot`, `listSnapshots`, the `@1` export and the built-in automations rebuild the refs from the tree (`snapshotRefs.many` reads several snapshots with their shared records once). The `snapshots.trees` backfill now also strips `nodes` from the rows it converts and, within its row budget, from rows written by 0.14–0.16 that have a tree; migration 0049 adds the partial indexes that find them (`snapshots_inline_nodes`, `snapshots_invalid`). `GET /api/admin/features?siteId=` adds `snapshots: "tree/1"` once that site has no row left without a tree, invalid, or with inline `nodes` (`snapshotFormat`). An agent edit's row is now a header of about 1 KB at any site size.
  
  **Upgrading:** once the backfill has stripped a site's rows, a deployment running 0.16 or older can no longer read them in full (`getSnapshot` there expects inline `nodes`). After this release has run its backfill, roll back only to 0.17 or newer.

### Patch Changes

- Updated dependencies [adf4ea9]
  - @cloudhal/core-contracts@0.17.0

## 0.16.0

### Minor Changes

- 5fcb093: `BlobStore` gains two optional methods for RFC-0059's retention sweep (#764): `listPage(prefix, { cursor, limit })` pages the objects under a prefix (sorted keys, at most 1000 a page, an opaque cursor) with each object's `size` and, where the store records it, `uploaded`; `deleteMany(keys)` deletes many keys, a missing one being no error. R2 reports `R2Object.uploaded` and deletes in batches of 1000, the filesystem store the file's `mtime`, the memory store the put time; `SqlBlobStore` reports sizes only (`_blobs` keeps no write time). `LayeredBlobStore` pages and deletes its upper layer only, as the base is shared and never swept, and `FetcherBlobStore` has neither method. `describeBlobStoreConformance` covers both, and its factory takes `reportsUploaded`.
- 568aa3c: Media roots from snapshot buckets (RFC-0059 §4.2, phase 3a-A, #763).
  
  - **Storage:** migration `0046_bucket_blobs` adds `bucket_blobs (site_id, bucket_hash, asset_id, sha256)`, `snapshot_buckets.blobs` (NULL until a record's rows are recorded) and two partial indexes, on SQLite, D1 and Durable Object SQLite.
  - **Core:** every snapshot writes the `bucket_blobs` rows of the bucket records it adds, in its own batch, from the asset bodies it already reads. Release apply takes them from the pinned items' blobs and copies unchanged assets' rows from the base bucket by asset id. `backfillBucketBlobs` records the rest (buckets from before the migration, imports, the tree backfill), budgeted and resumable. `collectMediaGarbage` moves to `media-gc.ts` (same API) and also keeps blobs named by `bucket_blobs` or pinned by a release that can still publish: a draft or scheduled release no longer loses a pinned asset's bytes after its node is deleted. Site deletion removes the rows. `snapshot_blobs` is still written.
  - **Cloudflare:** the admin Worker's `snapshots.blobs` system job, every five minutes at :x4 and :x9. On Workers Free it looks at up to 100 records within 12 statements; on Paid, up to 2,000. Self-host runs it on workerd's cron.
  - **CLI:** `cloudhal studio` runs the backfill once at start, after the tree backfill.
- 12b6d85: Child-run reads search an index instead of every run of the site (#744). Migration `0045_schedule_runs_parent` adds `schedule_runs_parent`, a partial index on `schedule_runs (site_id, parent_run_id) WHERE parent_run_id IS NOT NULL`, on SQLite, D1 and Durable Object SQLite. `SqlSessionRuns`' run-tree reads (Stop's `tree`, a review's `descendants` and `roots`) now join the tree's queue first, so each level is one search of that index (or of the primary key, walking up), with or without SQLite statistics. Their SQL moves to `src/sql/run-tree-sql.ts`, and the session-run suite checks their query plans on better-sqlite3 and D1.

### Patch Changes

- @cloudhal/core-contracts@0.16.0

## 0.15.0

### Minor Changes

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

- Updated dependencies [ad4e395]
- Updated dependencies [4dedce6]
  - @cloudhal/core-contracts@0.15.0

## 0.14.0

### Minor Changes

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
- c2319ec: RFC-0058 phase B4b: landings, preemption and fairness in live rooms.
  
  - `@cloudhal/core-contracts`: a closed `LiveNotice` variant `save_refused {seqs, dropped}` (a checkpoint could not save an agent's ops; `dropped` when the replay left them out), also on the `notice` frame.
  - `@cloudhal/storage`: migration `0039_live_landings`: `body_proposals.run_id` and `landing` (with an index on a run's open proposals), `live_settings.max_agents`.
  - `@cloudhal/core-ts`: `LandingDesk` (admission against `live.maxAgents`, the token buckets, the run tally, `landWrite` and `routeOf`), `FairQueue` (people's jobs before agents'), `RunTally`, `sectionChanges`/`pageChangeOf`, `Buckets.retain`, the coordination op `preempt` (people only) and `Coordination.tell`. `BodyProposals.land` files a proposal or appends to the run's branch (one open proposal per run per body, appended by CAS, up to 2,000 operations); proposals carry `runId` and `landing`. `LiveSettings.maxAgents` (default 50, 1–1,000) and `LiveSettingsStore.update`. §11a gate 5's harness `runLandings`.
  - `@cloudhal/mcp-server`: a room write a person is in the way of lands as a proposal or the run's branch (`edit_body`), or is refused `conflict` with the reason (`patch_draft`, `update_entry`: no proposals before phase C). Over budget answers `slow_down` and goes on; one agent past `live.maxAgents` on a node is refused `too_many_agents`. Every reply of a tool on a node may carry `notices` (the agent's waiting ones, through the touch); a checkpoint that could not save an agent's ops tells it `save_refused`. `LiveRooms.touch` may answer `{notices}`.
  - `@cloudhal/api`: a person's PUT or PATCH of an entry or page preempts agents' claims over the blocks it changed; `live.maxAgents` on the live settings route (Owner only); RFC-0058 §6's publish rule: a pending `publish` request that carries a run's work (its audit rows with a `run_id` on the nodes the publish changes, or its accepted proposals, since the live snapshot) is not approved by the person who started that run (403 `cannot_decide`, `details.code: "own_run"`; they may deny it). Accepting a run's proposals is unchanged.
  - `@cloudhal/cloudflare`: `WorkspaceRoom` answers a touch with the agent's waiting notices, tells agents about refused checkpoints, and `writeRoom` accepts `proposed` answers.
- c8a462c: RFC-0058 phase C3: page proposals. A live room no longer refuses an agent's `patch_draft` because a person is in the way: it files the write as a page proposal (or the run's branch on the page) for a person to accept per component.
  
  - `@cloudhal/storage`: migration `0040_page_proposals` (the writes, each with the `rev` and shape of the draft it was planned against; actor, run, landing `proposal`/`run_branch`, status `open`/`accepted`/`partial`/`rejected`, the decision; an index on a run's open branch on a page). Deleting a site deletes its rows.
  - `@cloudhal/core-ts`: `SiteGraphStore.pageProposals` (`PageProposals`: `land`, `get`, `list`, `preview`, `accept`, `reject`). A run's writes on a page gather into one branch (appended by CAS, up to 2,000 operations), each write filed once by its id. A component is one surface component (`c:<sectionId>/<componentId>`), a section as a whole (`s:<sectionId>`, and everything inside a section the proposal adds) or the page's `p:title`/`p:seo`/`p:sections` (`componentsOf`). Accepting rebases the chosen components' ops by id onto the page as it is now (C2's `rebaseOps`, which gains `skip` and reports the `failed` ops), runs `patchPage` and the page writer's checks, CAS on `rev`, writes the decision in the same batch anchored on the page's new hash, and snapshots; components that no longer apply are reported as `stale` (`partial`), and only when none applies is the accept refused. `routeOf` holds back field writes only. `namesIn` moved here from the MCP server (`@cloudhal/core-ts/surfaces`). Conformance suite on sqlite, D1 and Durable Object SQLite.
  - `@cloudhal/mcp-server`: in a live room, a `patch_draft` a person is in the way of answers `{proposal: {id, status}}` with the `downgraded_to_proposal` notice (its output schema gains `proposal`; `page`, `snapshot` and `repairs` are no longer required); a field write is still refused, now saying only fields take no proposals.
  - `@cloudhal/api`: `/api/sites/:siteId/page-proposals` (list, get, preview and accept with optional component ids, reject; deciding needs `content:write`, a Form change `forms:write`), in `ROUTE_SCOPES` and the playground. RFC-0058 §6's publish rule (`own_run`) also counts a run's accepted or partly accepted page proposals.
- d4f5b67: Per-node history (#644). Migration `0041_node_history` adds the `node_history` table. Every snapshot now writes one row in that table for each node it adds, changes or removes compared with its parent, in the same batch as the snapshot itself.
  - `nodeHistory(sql, siteId, nodeId, { limit, cursor })` reads one node's log, newest first.
  - `removedAt(sql, siteId, nodeIds)` says when nodes were removed. The admin Worker's hourly comments job uses it to date deleted entries.
  
  The table starts empty, so readers fall back to the snapshots for anything older. The comments job keeps its old scan for entries the history doesn't cover.

### Patch Changes

- Updated dependencies [e91447a]
- Updated dependencies [bfbb0e9]
- Updated dependencies [2fd11bf]
- Updated dependencies [1c8f1bc]
- Updated dependencies [abace72]
- Updated dependencies [aebdcc3]
- Updated dependencies [2077754]
- Updated dependencies [197fc9e]
- Updated dependencies [753cca5]
- Updated dependencies [09fbdd3]
- Updated dependencies [c2319ec]
- Updated dependencies [f0ed39a]
- Updated dependencies [d18c2fc]
- Updated dependencies [1d09c70]
  - @cloudhal/core-contracts@0.14.0

## 0.13.0

### Patch Changes

- Updated dependencies [c2ee0b1]
- Updated dependencies [c9b03e4]
- Updated dependencies [15ac095]
  - @cloudhal/core-contracts@0.13.0

## 0.12.0

### Minor Changes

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
- 4360189: `D1Driver` retries a read-only `get` or `all`, about 2 s in all, when D1 lost the request in transit ("Network connection lost", a Durable Object reset). This happens when D1's object moves: on Cloudflare after a deploy or an eviction, and in a self-host cluster on every graceful handoff (RFC-0047 §7). The cluster failover test (#290) found it as one 503 page during a SIGTERM. Writes and batches are never retried, because a lost write may still have been applied. `readRetryDelaysMs: []` turns the retries off.
- b16a16e: `cloudhal studio` on Node no longer fails a sign-up (422 "Failed to create user: database is locked") when the store writes during it (#342). Better Auth and the store hold two connections to the project's `data.db`. A Better Auth transaction spans awaits (a sign-up reads, hashes the password, then writes), and a store write in between made its snapshot stale, or, once it had written, had to wait for SQLite's lock with the event loop blocked. Each SQLite file now has one in-process lock (`sqliteFileLock`, `@cloudhal/storage/sqlite`): Better Auth's transactions hold it from `BEGIN IMMEDIATE` to `COMMIT`, the store's driver takes it for each statement, and it is re-entrant inside a transaction. Both connections set a 5 s busy timeout for writers in other processes. Cloudflare and the workerd self-host image (D1) are not affected.
- Updated dependencies [0fb2f95]
- Updated dependencies [e8eabce]
- Updated dependencies [fd496b4]
  - @cloudhal/core-contracts@0.12.0

## 0.11.0

### Patch Changes

- 5f4ce1b: `migrate()` is safe when several instances start together on one store (#309). A run that loses the race for a migration now sees the peer's `_migrations` row and moves on, instead of throwing `StorageError: migration "…" failed` from the losing instance's first request. Each migration still applies at most once: its statements and its primary-key row stay in one atomic `batch()`. A migration that is still not applied after its batch fails throws as before. The admin Worker's retry-once wrappers around `migrate()` are gone.
- @cloudhal/core-contracts@0.11.0

## 0.10.1

### Patch Changes

- @cloudhal/core-contracts@0.10.1

## 0.10.0

### Patch Changes

- 74d7098: RFC-0045 rollout step 7b: **reference and repeater fields are now enabled.** Sites can define `reference` fields (entries of one to five collections of the same site, one or several, with optional conditions) and `repeater` fields (ordered lists of items with up to ten flat sub-fields) wherever the renderer serving them reads the two types. See [docs/guides/fields.md](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/guides/fields.md).
  
  - **Where.** On Cloudflare, once the site Worker serving the site answers `GET /__cloudhal/features` with `fields: 2` (0.9.0 and later): the admin Worker asks the Worker each site is routed to (`SITE`, or an attached `SITE_n`), as it asks for time gates, and remembers a yes for that Worker only. Time gates are now confirmed per site Worker too, so a site on an older attached Worker no longer inherits the installation Worker's answer. Deploy the site Worker first; until it reports `fields: 2`, the types stay refused with `fields_unsupported` on every path. On Node (`cloudhal dev`, `studio`, self-host, Docker) and in the playground, always, since the renderer runs in the same process (`openLocalStore` passes `FIELDS_SUPPORTED`).
  - **Every write path follows the capability:** Studio, MCP, the API, field operations and their dry runs, and every bundle: `cloudhal push` (the admin route passes the store's capability), `pull`, `cloudhal import` (dry runs included), `--replace` and `--revert`. A bundle that defines either type is still refused whole where the capability does not hold, and a site's new snapshot cannot point at another site's held site body to bring the types in.
  - **MCP and Studio.** `update_collection` and `change_field_type` list both types, and `/api/instance` answers `features.referenceFields: true`, on servers that have the capability. The store still decides per site.
  - **A one-time `entry_refs` check per site** (`rebuildEntryRefs`, new core-ts export): the admin Worker's new `refs.rebuild` system job (every five minutes, offset from `lists.backfill`, until every site is done; then two reads a run), and `openLocalStore` at start-up. Rows are written per entry, anchored on the hash each entry was read with, so a concurrent edit keeps its own rows; each chunk is anchored on the site node's hash, so no statement grows with the site's settings; it leaves a site alone while a text ↔ reference type change runs there; progress is in the new `entry_refs_state` table (storage migration `0034_entry_refs_state`), so a run stopped anywhere resumes. It is a safety net and should find nothing to change.
- Updated dependencies [61825b8]
  - @cloudhal/core-contracts@0.10.0

## 0.9.0

### Patch Changes

- Updated dependencies [3b8e846]
  - @cloudhal/core-contracts@0.9.0

## 0.8.0

### Minor Changes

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

- Updated dependencies [b6cf70f]
  - @cloudhal/core-contracts@0.8.0

## 0.7.3

### Patch Changes

- @cloudhal/core-contracts@0.7.3

## 0.7.2

### Patch Changes

- @cloudhal/core-contracts@0.7.2

## 0.7.1

### Patch Changes

- @cloudhal/core-contracts@0.7.1

## 0.7.0

### Minor Changes

- 6057871: Remote MCP clients can now authorize with OAuth 2.1 against the deployment itself (RFC-0044 Phase 2, ADR-0045). Better Auth's `mcp()` and `jwt()` plugins run in the Studio's auth instance when the runtime has a stable public origin: the admin Worker uses its origin, `cloudhal studio` needs `--base-url` / `CLOUDHAL_BASE_URL` (it logs why OAuth is off otherwise), and `CLOUDHAL_MCP_OAUTH=off` turns it off. Access tokens are Ed25519 JWTs bound to `/mcp` for one hour, refresh tokens rotate with a 30-second reuse window, and each connection is approved on Studio's new consent screen (`/oauth/consent`), which narrows the requested scopes by the member's role and records an `agent_grants` row (migration `0031_oauth`). A token resolves to the same principal an agent key does; revoking a connection (`DELETE /api/agent-grants/:id`) or removing the member refuses it on its next call. The Better Auth family moves to 1.7.18. Client registration (CIMD, DCR) and the "Connected agents" screen follow in Phase 3.

### Patch Changes

- d363160: Remote MCP clients can now register themselves (RFC-0044 Phase 3a, ADR-0045). Clients that name an HTTPS Client ID Metadata Document as their `client_id` (Claude Code, Codex, VS Code) are accepted through `@better-auth/cimd`, fetched with the media import's SSRF-safe transport (pinned on Node, DoH-checked on Workers; https only, public addresses only, no redirects, 5 KB, 5 s). Clients without one (Cursor) use dynamic client registration at `/api/auth/oauth2/register`: public clients only, rate-limited per address and per day, capped at 5,000, and pruned by the scheduler after 30 unused days. Document clients are fetched at most hourly per client, with budgets in Cloudhal's own counters that never lock out stored clients, a cap of 5,000 that evicts unused clients (the well-known clients' hosts are exempt), pruning after three hours unused, and a failed refetch that refuses the client; migration `0032_oauth_client_kind_index` indexes them. Redirect URIs must be https, loopback http (any port) or a native app's private-use scheme (`cursor`, `vscode`, reverse-domain, `CLOUDHAL_MCP_REDIRECT_SCHEMES`), and the client host list applies at every authorization. With DCR off, the clients it registered earlier cannot start new authorizations. The consent screen shows client names plain and short, a document client's host first, and marks self-registered clients as unverified. `CLOUDHAL_MCP_CIMD=off`, `CLOUDHAL_MCP_DCR=off`, `CLOUDHAL_MCP_CLIENT_HOSTS` and `CLOUDHAL_MCP_REDIRECT_SCHEMES` control it on both runtimes, and the Docker compose file passes them through. The Phase 2 server-side test client (`OauthServer.createClient`) is removed. `set_embargo` through an OAuth connection now files the gate for a person's approval instead of leaving it unapplied, and the request is notified while it waits. `safeFetch` results carry the response headers.
- @cloudhal/core-contracts@0.7.0

## 0.6.5

### Patch Changes

- b0ebd95: Cloudhal's own rate-limit counters move out of Better Auth's `rateLimit` table into `rate_limits` (migration `0030_rate_limits`, #168). This covers the hourly cap of 3 reset mails per address, the per-minute buckets of the public token endpoints and each agent key's window. Better Auth prunes `rateLimit` by its own 60 s window, so the hourly reset-mail cap used to restart about a minute after any sign-in from the same address. Each hit counts in one statement (an upsert with `RETURNING`). Because the keys come from client addresses and submitted email addresses, about one hit in 32 also deletes up to 500 expired counters through an `expires_at` index. The migration deletes the old `cloudhal:` rows from `rateLimit`, so each counter starts over once at upgrade.
- @cloudhal/core-contracts@0.6.5

## 0.6.4

### Patch Changes

- @cloudhal/core-contracts@0.6.4

## 0.6.3

### Patch Changes

- @cloudhal/core-contracts@0.6.3

## 0.6.2

### Patch Changes

- 970c8a1: createMiniflareDoSqlite() sends its Durable Object calls over kept-alive connections instead of opening a new TCP connection per call through Miniflare 4's dispatchFetch, so long suites no longer exhaust local ports on macOS (#116).
- 6cb7945: Migration `0029_entry_list_values` (RFC-0042 §4, #110): `entry_list_values`, the indexed list-field values of entries (field, presence, number, text, collection-sort key, creation time, node, locale and status) with a query index and a per-node index, and `entry_list_state`, each listed collection's readiness (definition fingerprint, ready flag, backfill epoch and cursor). DDL only; existing data is untouched.
- 8a30e30: The `./testing` subpath now ships. The published packages pointed `./testing` at `dist/src/testing.js` and `.d.ts`, but the build left those files out, so importing `@cloudhal/{storage,analytics,comments,schedules}/testing` failed with ERR_MODULE_NOT_FOUND. The suites run on your own vitest, 3 or later, which is an optional peer dependency. `@cloudhal/storage`'s Miniflare helpers also load your own `miniflare`, an optional peer of any version. The ranges are wide on purpose. When a direct dependency's optional peer does not match the copy in your project, npm stops with ERESOLVE, even if nothing imports `./testing`. No semver range matches the prerelease miniflare that wrangler currently brings in, so with a narrower range npm would install a second miniflare beside it.
- @cloudhal/core-contracts@0.6.2

## 0.6.1

### Patch Changes

- @cloudhal/core-contracts@0.6.1

## 0.6.0

### Patch Changes

- Updated dependencies [321e8be]
  - @cloudhal/core-contracts@0.6.0

## 0.5.0

### Patch Changes

- Updated dependencies [672b993]
  - @cloudhal/core-contracts@0.5.0

## 0.4.0

### Patch Changes

- Updated dependencies [c287a09]
  - @cloudhal/core-contracts@0.4.0

## 0.3.13

### Patch Changes

- @cloudhal/core-contracts@0.3.13

## 0.3.12

### Patch Changes

- @cloudhal/core-contracts@0.3.12

## 0.3.11

### Patch Changes

- Updated dependencies [55deb41]
  - @cloudhal/core-contracts@0.3.11

## 0.3.10

### Patch Changes

- @cloudhal/core-contracts@0.3.10

## 0.3.9

### Patch Changes

- @cloudhal/core-contracts@0.3.9

## 0.3.8

### Patch Changes

- @cloudhal/core-contracts@0.3.8

## 0.3.7

### Patch Changes

- @cloudhal/core-contracts@0.3.7

## 0.3.6

### Patch Changes

- @cloudhal/core-contracts@0.3.6

## 0.3.5

### Patch Changes

- @cloudhal/core-contracts@0.3.5

## 0.3.4

### Patch Changes

- @cloudhal/core-contracts@0.3.4

## 0.3.3

### Patch Changes

- @cloudhal/core-contracts@0.3.3

## 0.3.2

### Patch Changes

- @cloudhal/core-contracts@0.3.2

## 0.3.1

### Patch Changes

- 4a46df0: The CLI ships a freshly built Studio: 0.3.0 shipped one built before Studio's playground mode, so a playground opened at the sign-in page. On a playground, Studio's site sidebar also leaves out Analytics, Activity, Approvals, Agents and Schedules, and a `403 playground` answer reads as a feature that is off (no retries, no error states). `FetcherBlobStore` with `keys` never fetches another key: a static-assets binding with SPA fallback answers 200 for missing files.
- @cloudhal/core-contracts@0.3.1

## 0.3.0

### Minor Changes

- c70d3fa: New `@cloudhal/storage/do-sqlite`: `DoSqliteDriver`, a `SqlDriver` over a SQLite-backed Durable Object's storage, with an atomic `batch` (`transactionSync`) and D1's limits (RFC-0036). New blob stores at the root: `SqlBlobStore` keeps blobs in a table of the same database with per-object and total caps, `LayeredBlobStore` reads a writable store over a read-only one, and `FetcherBlobStore` reads static files through a Worker `ASSETS` binding. `@cloudhal/storage/testing` gains `createMiniflareDoSqlite()`, which runs any `SqlDriver` suite on Durable Object SQLite.

### Patch Changes

- @cloudhal/core-contracts@0.3.0

## 0.2.0

### Patch Changes

- @cloudhal/core-contracts@0.2.0

## 0.1.1

### Patch Changes

- @cloudhal/core-contracts@0.1.1

## 0.1.0

Initial public release. See the [README](https://github.com/cloudhal-dev/cloudhal#readme) and the [docs](https://github.com/cloudhal-dev/cloudhal/tree/main/docs).
