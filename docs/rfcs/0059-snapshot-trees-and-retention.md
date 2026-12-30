# RFC-0059: Snapshot trees, lazy bodies and retention

- Status: Accepted (2026-12-11, by Halil), with every open question's recommended answer (§"Decisions"). Issue: #646, part of #638 (phase 0 is #640–#645, merged). [ADR-0060](../adr/0060-snapshot-trees.md) records the decisions.
- Amendment accepted 2026-12-28 (by Halil, with the recommended answers, #905): snapshots from a dirty set in D1, ahead of phase 4. See its section below.
- Amendment proposed 2026-12-29 (#967, for #906), not accepted: smaller snapshot manifests. It recommends to wait. See the last section.
- Known limit (#762): one locale past about 25k entries exceeds the isolate's 16 MiB cache, so its view is never kept and every render reads the whole locale again (40.3 MB after an edit at 30k × 1); see ADR-0060's #762 amendment.
- Author: Halil (Madraka), drafted with Claude · Date: 2026-12-11
- Amends: RFC-0001 (the snapshot's ref list), RFC-0010 / ADR-0024 (render bundles), RFC-0039 (archive format). Closes RFC-0004 §4.5 and open question 9 (retention, deferred there).
- Related:
  - #638, a user's report with benchmarks on the 0.13.0 packages; its §4 constraints and §5 questions are answered in §1–§6 and §"Open questions" here.
  - Cloudflare docs read on 2026-12-11: [Durable Objects limits](https://developers.cloudflare.com/durable-objects/platform/limits/), [SQLite storage API and PITR](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/), [Durable Object facets](https://developers.cloudflare.com/dynamic-workers/usage/durable-object-facets/).
  - RFC-0045 (purge budgets), RFC-0058 / ADR-0059 (snapshots per session segment), RFC-0047 (self-host on workerd), RFC-0042 (list values).
- Code read (`origin/main` at `190f4d9d`, 2026-12-11):
  - `packages/core-contracts/schemas/snapshot.schema.json`;
  - `packages/core-ts/src/store/snapshots.ts`, `store/snapshot-rows.ts`, `store.ts:929-1140`, `holds.ts`, `node-history.ts`, `release-apply.ts`, `releases.ts:407-511`, `bundles.ts`, `assets.ts:863-956`, `search.ts:196-312`, `store/search.ts`, `cache-purge.ts`, `references/purge.ts`, `sync.ts`, `sync-bundle.ts`, `sync-checks.ts`, `sync-plan.ts`, `site-delete.ts`;
  - `packages/astro-renderer/src/source.ts`, `resolver.ts`, `runtime-workerd.ts`, `load-budget.ts`, `feeds.ts`, `locales.ts`, `entry-query.ts`;
  - `packages/mcp-server/src/common.ts:430-456`, `content-shared.ts`, `publish-tools.ts`, `live-room-segment.ts`;
  - `packages/api/src/routes/snapshots.ts`, `own.ts`;
  - `packages/cli/src/archive/manifest.ts`, `commands/archive-bundle.ts`, `selfhost/bundle-expiry.ts`;
  - `packages/storage/src/sql/do-sqlite.ts`, `packages/cloudflare/src/playground-site.ts`, `site-lobby.ts`, `packages/cli/src/selfhost/workerd-config.ts` (phase 4);
  - `packages/storage/migrations/0001_init.ts`, `0013_media.ts`, `0021_search.ts`, `0041_node_history.ts`.

## Summary

A snapshot stores the ref list of the whole site (`{id, kind, rev, hash}` for every node) inline in one row. Every agent write copies all N refs, the Site Worker parses every body of the published snapshot before it can answer, and nothing is ever deleted. This RFC keeps what snapshots promise (immutable, content-addressed, pointer-flip publish, instant rollback) and changes their physical form:
1. **Ref trees:** a snapshot points at a manifest of 256 content-addressed buckets keyed by `sha256(nodeId)`; one edit writes one bucket.
2. **Lazy bodies:** the Site Worker loads a per-bucket metadata index and reads bodies by hash when a route needs them; small sites keep today's full load.
3. **Retention:** mark and sweep of unreachable buckets, packs, bodies and media, and an opt-in squash of old agent snapshots that keeps every snapshot's header.
4. **A history object per site:** on Cloudflare and self-host, each site's history moves out of the shared D1 database into its own Durable Object. The object orders the site's snapshots, records only what changed and runs the site's jobs. The Site Worker never calls it.

## Motivation

#638 measured the cost on the real 0.13.0 packages. Phase 0 removed most of the per-write CPU (refs-only reads, SQL ancestry, slim MCP outputs, `node_history`, load budgets, self-host bundle expiry). What phase 0 cannot fix:

- **Storage grows with N per write.** A snapshot row is `293 + 140 × N` bytes. Building a site of N nodes with w writes per node writes ≈ `140 × w × N² / 2` bytes. A production site of 161 nodes had 588 snapshots in 10 days, 45% of its D1 database. At 3,000 nodes, building the site passes the 500 MB free D1 database.
- **Hard ceilings.** D1 refuses a row over 2 MB, which is ≈14,200 nodes. Self-host refuses ≈8.4 MB, ≈60,000 nodes.
- **The cold Site Worker reads every body.** At 1,000 long three-locale posts (≈51 MB of bodies) a cold isolate is near the 128 MB limit. Phase 0's budget (64 MB / 50k nodes, #642) turns that into a clear status instead of an OOM, but the site still cannot be served.
  - Every request on a cold isolate starts the full load, not only page renders: health, media and `search.json` reach it through `persistBundle`, `publicSite()` and `nextGate()` (`resolver.ts:211`, `runtime-workerd.ts:187-194,392`).
  - Render bundles are cut by position in the id-sorted list (`bundles.ts:35-36`), so one new node shifts every later shard. No shard is reused across snapshots, and each publish rewrites them all.
- **Nothing is collected.** Snapshots are deleted only with the whole site; `nodes/<hash>.json` is never deleted (`site-delete.ts:9-10`); every blob any snapshot captured stays a media GC root forever (`snapshot_blobs`, one row per snapshot × asset).
- **One database for every site.** On Cloudflare, every site of a deployment keeps its history in one D1 database. That database runs one query at a time, stops at 10 GB (500 MB on Free), and its Time Travel restores every site at once. On self-host, D1 is itself a single Durable Object (`selfhost/workerd-config.ts:86`).
- **History is coarse.** Diffs and rollback targets parse whole snapshots; three migrations parse up to 1,000 full snapshots to filter on one metadata key (`tags-migration.ts:82`, `media-import.ts:263`, `fields-operations/state.ts:56`); release recovery runs `json_extract` over every snapshot body (`release-apply.ts:170`). There is no way to revert one entry.

Who is affected: every site past a few hundred long posts on Cloudflare, every self-host past a few thousand, and every agent-heavy workflow (RFC-0058's target of tens to hundreds of agents multiplies writes, and RFC-0058's per-segment snapshots reduce their count but not their size).

## Proposal

### 0. Invariants

1. The Site Worker reads only published, immutable, content-addressed objects plus one pointer. It never reads working-copy tables. A Studio or admin outage does not affect the site.
2. A snapshot is complete on its own: its tree lists every node it holds. There are no parent-relative deltas, because `parentId` is history, not the content base (scheduled, publish-with-holds and rollback snapshots are composed from other states, §1.4).
3. Every object a snapshot reaches is content-addressed and immutable: the root hash identifies the ref set exactly, and equal roots mean equal sets.
4. A write never reads bodies it does not change, except asset bodies it adds (for media roots) and, on publish, the bodies a render pack needs (§3).
5. Publish and rollback stay pointer flips. Rollback to any retained snapshot is instant.
6. Nothing a retained snapshot, a pinned release, a pending approval, the working copy or an upload lease can reach is ever collected (§4).
7. Every bound is explicit: bucket size, manifest size, index size, load and GC budgets have named constants and fail loud, never with an OOM.

### 1. Ref trees (phase 1)

#### 1.1 Shape

```text
snapshot row ── tree (manifest, inline) ── bucket "07" ── refs sorted by id: [id, kind, rev, hash, bytes]
                                        ├─ bucket "3a"
                                        └─ bucket "c1" (split) ── sub-manifest ── bucket "c100" …
```

- **Bucket key:** the first byte of `sha256(nodeId)` as two hex characters, so 256 fixed buckets. A node's bucket depends only on its id, so boundaries never shift on insert or delete (this answers RFC-0010's objection to content-addressed shards, RFC-0010:77).
- **Bucket record:** canonical JSON `{"v":1,"refs":[[id,kind,rev,hash,bytes],…]}`, refs sorted by id. `bytes` is the length of the node's canonical JSON, carried so budgets and thresholds need no body read. The bucket's hash is the SHA-256 of that text.
- **Split:** a bucket over `BUCKET_MAX_REFS` (4,096 refs, ≈600 KB) is stored as a sub-manifest of up to 256 buckets keyed by the second byte. With uniform ids, one level holds about a million nodes before any split; the format has the second level from the start so no migration is needed later.
- **Manifest:** `{"v":"tree/1","buckets":[[key, hash, count, bytes, depth],…]}`, non-empty buckets only, sorted by key. At most 256 entries, ≈23 KB. The manifest is stored inline in the snapshot row (manifests are never shared between different states), and the snapshot's **root** is the SHA-256 of the manifest text.

#### 1.2 Storage (D1 on Cloudflare, SQLite on Node and self-host)

| Table | Change |
|---|---|
| `snapshot_buckets` (new) | `site_id`, `hash`, `body`, `refs`, `bytes`, `created_at`; PK `(site_id, hash)`; written with `INSERT OR IGNORE` |
| `snapshots` | new columns `root`, `tree`, `node_count`, `body_bytes`; the `body` column keeps the header JSON (everything but `nodes`) |
| `snapshots` | promoted metadata columns, each indexed with `site_id`: `run_id` (`cloudhal.run`), `release_id` (`cloudhal.release`), `base_id` (`cloudhal.base`), `migration_id` (`cloudhal.migration.id`); and an index `(site_id, reason, created_at)` |
| `bucket_blobs` (new, phase 3, §4.2) | `site_id`, `bucket_hash`, `sha256`; replaces `snapshot_blobs` |

- Buckets live in D1, not R2: they are written in the same `batch()` as the snapshot row, so a snapshot never points at a missing bucket, and they are below D1's 2 MB value limit by construction. A bucket write that lands without its snapshot (a failed batch on a driver without atomic batches) is an orphan the sweep collects (§4).
- Buckets are keyed per site so site deletion and GC stay site-local. Node ids are global, so cross-site sharing would save nothing.

#### 1.3 Write path

`SnapshotEngine.create`, release apply, bundle import and live-room segments all go through one function, `writeTree(siteId, refs, parentTree)`:

1. Read the refs it needs (the working copy's `id, kind, rev, hash` today, ≈9 ms at 10k nodes per #640), or edit the parent's tree directly (release apply and publish holds, §1.4).
2. Group refs by bucket key, encode each bucket, hash it, and compare with the parent manifest's entry. Only changed buckets are written.
3. Carry `bytes` for unchanged refs from the parent bucket; take it from the body for new hashes (the body is already read to write `nodes/<hash>.json`).
4. In one `batch()`: `INSERT OR IGNORE` the changed buckets, the guarded snapshot `INSERT` (rule 4: later statements guard on the new row), the `node_history` rows (from the bucket diff, now also for release apply and bundle import, which write none today), and in phase 3 the new `bucket_blobs` rows.

| N | Bytes written per edit today | With trees |
|---|---|---|
| 161 | 22 KB | ≈11 KB (manifest) + 0.2 KB |
| 3,000 | 414 KB | ≈23 KB + 2 KB |
| 30,000 | 4.1 MB, refused by D1 | ≈23 KB + 17 KB |
| 300,000 | 41 MB, refused | ≈23 KB + 170 KB (one level) |

Storage to build a site becomes O(N × bucket size) instead of O(N²), and no row-size ceiling remains below a million nodes.

**Concurrency.** Two creates can still record the same parent (nothing guards on "parent is still latest", today and after). That is harmless with trees, because each snapshot is complete (invariant 2); `parentId` stays a history link and is documented as "latest at write time".

#### 1.4 Snapshots that are not the working copy

| Kind | Today | With trees |
|---|---|---|
| Publish with holds | working copy minus held ids, plus held ids at their live ref (`snapshots.ts:44-67`) | working tree, with the held ids' buckets patched from the live tree: O(held buckets) |
| Scheduled (release apply) | `planRelease(live.nodes, items)` by raw SQL, summary against live | live tree with the items' buckets patched: O(item buckets); writes `node_history` |
| Rollback | pointer to the target; a `rollback` snapshot records the working copy | unchanged; the recorded snapshot reuses the working tree's buckets |
| Release pinning | target bodies written before any snapshot references them | unchanged; pinned hashes become GC roots (§4.1) |
| Import / push | bundle rows inserted as they are | trees built on import (§5.3) |

#### 1.5 Reading trees

One interface in `@cloudhal/core-ts`, `SnapshotRefs`, replaces direct use of `snapshot.nodes`:

| Method | Cost | Used by |
|---|---|---|
| `header(id)` | one row, no tree | lists, metadata filters, approvals, preview links, live-room segments |
| `ref(id, nodeId)` | manifest + one bucket | `diff_node`, REST `/:id/nodes/:nodeId`, `#liveEntry`, `assertHoldsKept`, schedule and expiry checks |
| `diff(a, b)` | manifests + differing buckets only | `diffSnapshots`, `pendingChanges`, cache purge, search planning, form publish, `own.ts`, migrations' before/after |
| `refs(id, {kinds, budget})` | streamed by bucket, budgeted | renderer load, pin closure, export, sync checks, broken blocks, automations, menu prompts |
| `nodes(id, budget)` | the materialised `NodeRef[]` | the v1 contract during the deprecation window (§5.1) |

- About 35 code paths read whole ref lists today; most need one ref, a diff or metadata. #638's evidence and this RFC's code read list them; phase 1a moves each to the cheapest method before the storage changes.
- Metadata filters move to the promoted columns: release recovery (`release-apply.ts:170`) and the three migrations that scan 1,000 snapshots become indexed queries.
- `stateHash` (approvals) hashes the working copy, not a snapshot, and snapshot-publish approvals bind to `live:<id>>snapshotId` (`own.ts:52-54`). Neither changes. A later RFC may make `stateHash` the working tree's root.

#### 1.6 Per-entry history and selective revert

- `node_history` (#644) becomes complete (every writer, §1.3), so "history of one entry" is one indexed query.
- New tool and route **`revert_node`** (MCP and `POST /api/sites/:siteId/nodes/:nodeId/revert`): writes the node's body at a hash from `node_history` back to the working copy through the normal writer (CAS, policy, catalog checks, an `agentMutation` snapshot). It is `git checkout <sha> -- <file>`, not a history rewrite. Scope: the same as editing that node.

### 2. Render packs (phase 2a)

Render bundles become **packs keyed by bucket**: `packs/<siteId>/<bucketHash>.json` holds the bodies of that bucket's refs of the kinds the renderer loads (`LOADED_KINDS`). A pack is content-addressed by its bucket, so it is reused by every snapshot holding that bucket.

- Publish writes packs only for changed buckets (today it rewrites every shard). Rollback, releases and pushes reuse existing packs; read-through fills any missing one.
- The Site Worker reads the manifest and one pack per non-empty bucket (≤ 256 reads, in parallel with `BLOB_CONCURRENCY`).
- Expiry: packs are reachable objects, so the 30-day lifecycle on `bundles/` is replaced by the sweep (§4). Old `bundles/` keep expiring by their rule and are no longer written.

### 3. Metadata index and lazy bodies (phase 2b)

For a snapshot over `LAZY_BODY_BYTES` (8 MB of loaded bodies, from the manifest's `bytes`), the Site Worker stops loading every entry body.

- **Index packs:** next to each render pack, `index/<siteId>/<bucketHash>.json` holds slim records of that bucket's content entries: `id`, `collection`, `slug`, `locale`, `status`, `availability`, `publishedAt`, `updatedAt`, `title`, `summary`, `coverImage`, `author`, `terms`, `tags`, `translation`, `seo.noindex`, `seo.canonical`, `readingMinutes`, the list-field values (RFC-0042) and the expiry-gate instants. Roughly 0.4 KB per entry.
- **Full bodies for small kinds:** the site node, pages, taxonomies, terms, redirects, menus and assets stay fully loaded; entries dominate body bytes on every real site.
- **Bodies on demand:** an entry page, the RSS feed's latest 50 items and a form's entry read bodies by hash from `nodes/<hash>.json`, through a per-isolate LRU keyed by hash (shared across snapshots, bounded by bytes) and the Cache API on Cloudflare.
- **What uses the index:** routing, archives, lists and paging, menus, hreflang and `linkLocalizer`, `nextGate`, sitemap, `llms.txt`, related posts, references. Published search already reads D1 FTS.
- **Requests that need nothing:** health, media, `search.json` and the features/catalog endpoints stop triggering any load; `persistBundle` runs once per snapshot per isolate, not per request.
- **The starter's `EntryList`** computes reading time from every card's body (`starters/blog/src/components/EntryList.astro:48`); it reads `readingMinutes` from the record instead.
- **Below the threshold** nothing changes: the full load stays, now from packs.

| Posts (3 locales) | Cold load today | With index |
|---|---|---|
| 54 | ≈2 MB, ≈5 ms | unchanged (below the threshold) |
| ≈1,000 | ≈51 MB, ≈117 ms | ≈1.2 MB, ≈3 ms, plus one body |
| ≈10,000 | refused by the budget | ≈12 MB, ≈28 ms, plus one body |

### 4. Retention (phase 3)

#### 4.1 Mark and sweep

A site-local collector, run by the admin Worker's cron and `cloudhal studio`/self-host jobs, budgeted per run (`GC_MAX_OBJECTS`, `GC_MAX_MS`), with the grace, lease and two-step delete of `collectMediaGarbage` (`assets.ts:926-956`):

- **Roots:** the tree of every retained snapshot; pinned release targets (bodies written before any snapshot references them, `releases.ts:463-482`); the working copy; pending approvals and scheduled releases; upload leases.
- **Collected when unreachable for longer than the grace (24 h):** `snapshot_buckets` rows, render and index packs, `nodes/<siteId>/<hash>.json` bodies (§4.3) and media blobs.
- **Site deletion** drops all of a site's objects at once, which today leaves every body behind.

#### 4.1a Implementation notes (phase 3a-C, #767)

- **Bucket watermark.** The bucket step verifies each `snapshot_buckets` record once: it reads records with `buckets_checked ≤ created_at < now − grace` that no manifest reaches, then moves `gc_state.buckets_checked` to the grace line. That is sound only while no tree is ever dropped, which holds through 3a. **3b's obligation** (met by #677, §4.4a)**:** whatever drops a tree (squash, a retention policy) must insert that tree's buckets into `gc_objects` as `kind = 'bucket'`, `state = 'marked'` in the same batch; the step settles marked records whatever their age relative to the watermark. A writer that reuses a record refreshes its `created_at` (an upsert), so the step's delete, conditional on `created_at < grace`, never takes a record just written again. A run with no record in that window and no standing mark reads no manifest: it only moves the watermark (#904).
- **`node_history.hash` is not a root.** Every hash a `node_history` row names is in a bucket of the snapshot that wrote the row, and 3a never drops a tree, so the body step's live set (working copy, every bucket's refs, the target and base hashes of releases that can still publish) covers it. **3b's obligation** (met by #677, which made it a root, §4.4a)**:** before a tree is dropped, either `node_history.hash` becomes a body root or the rows naming only that tree's hashes go with it.
- **Pack roots** are the trees of the published snapshot, of `publish`/`scheduled` snapshots of the last 30 days, of the latest snapshot and of every snapshot a pending approval or an open release names. The mark is computed in memory per run; when the roots exceed the run's budget the pack and index steps delete nothing and say `roots_over_budget` in the report.
- **Quarantine and guard.** A body row stays `deleting` for 15 minutes (`GC_QUARANTINE_MS`) after its object is deleted: a writer bounded by a request (at most 5 minutes) that read the body as present before the delete cannot land after the window. The writers that add bodies to a tree (snapshot create, release apply, sync import) carry a guard statement that fails the whole batch while one of their fresh bodies is `deleting` without `deleted_at`, or was deleted less than the quarantine before the writer began, answered as `ConflictError` `gc_in_progress` (409). The same write succeeds once the quarantine is over, with no pass in between (#876); `deleted_at` is the time after the delete, not the run's start.
- **Body live set.** A run reads the bodies' live set once and judges its pages against it in memory (#910). The set only picks the candidates: the UPDATE that makes them `deleting` reads the whole live set again, on each page that has one, so a body named since the first read keeps its object. Past 200,000 live hashes (`MAX_LIVE_IN_MEMORY`) the pages are judged in SQL, one read each.
- **Sync import.** An import commits in batches of 500, not atomically. Its first batch carries the guard and takes the site's gc lease as an import hold for `GC_IMPORT_HOLD_MS` (1 h), so no sweep runs on the site between its batches; a live sweep lease refuses the import (`gc_in_progress`). The hold expires on its own. Since RFC-0063 phase 2 (#979) the batch with the nodes renews it, also when an import brings no snapshot: its token tells an export in pages that the site was imported into. *Amended by RFC-0063 phase 4 (#986):* an import in pages takes the hold when it starts and renews it with every request; if the hour runs out, the next request answers `import_expired` and the push starts again. Its nodes land in one batch at the end. The sweep drops the rows of an import that was abandoned before it deletes anything.
- **Modes.** `CLOUDHAL_GC` sets each phase to `on`, `report` (mark and re-check, delete nothing) or `off`: `on|report|off`, or items such as `packs:on,bodies:report`. Unset: `report` for buckets, bodies and media, `on` for packs and bundles. An unknown phase or value is refused at start (`cloudhal studio`, `mcp`, self-host) and fails every `gc.sweep` run on the admin Worker.

#### 4.2 Media roots from buckets

`bucket_blobs` holds the media SHA-256s of a bucket's asset refs, written once per new bucket. It replaces `snapshot_blobs` (one row per snapshot × asset): media referenced by any reachable bucket is a root, and media referenced only by squashed history becomes collectable.

#### 4.3 Bodies per site

New bodies are written under `nodes/<siteId>/<hash>.json` so the sweep can delete them without a cross-site reference count; reads try the site key, then the old global key. Old global bodies are never deleted by the sweep; a one-off `cloudhal gc --move-bodies` (budgeted, resumable) copies the reachable ones under the site key.

#### 4.3a Implementation notes (phase 3a-B2, #766)

- **Two minors.** B1 (0.17, #765) taught every reader both keys, global first, so a Worker that knows only the global key never meets a site-keyed body. B2 moves the writers and flips `BODY_KEY_ORDER` to site first.
- **Writers.** Snapshot create, release apply, release pinning and sync import (`importSite`, and `copySite`'s skip check) write `nodeBodyKey(siteId, hash)` and check only that key, so a body held only under the global key is written again for the site. Release pinning keeps its `head`-gated cap (`release-pin-bodies.ts`): a body the site key holds costs a `head`; every write counts against `maxNewBodies`.
- **Guard and grace.** The writer guard of §4.1a needs no change: it already names the site keys a write adds. A refused writer may leave the body it just put; nothing names it, and the sweep's 24 h grace keeps it until a retry names it. An import writes its bodies before the first batch's guard and hold for the same reason; a test pins that a sweep in between keeps them.
- **`cloudhal gc --move-bodies [--remote] [--site <id>] [--dry-run]`** (`gc/move-bodies.ts`): walks the body step's live set (working copy, every bucket's refs, the target and base hashes of every release until it is pruned, #840) in hash order in SQL, a page at a time, and copies each body whose site key is missing from the global key. Per run it stops at its budget (900 blob calls on Paid, 40 on Free; 120 on Free since 2026-12-28, #907: R2 calls count toward 1,000 an invocation, not 50) and saves its cursor and counts in `gc_moves` (migration `0052_gc_moves`, a CAS on the cursor); the next run resumes, and a finished pass starts over. It prints copied, already there and missing. A dry run writes nothing and passes its cursor back. `--remote` calls `POST /api/admin/gc/move-bodies` (deployment token). It never deletes a global body.

#### 4.4 Squash (opt-in)

`Site.history.squash` (off by default; `{ after: "P30D" }` when on) folds runs of `agentMutation` snapshots older than `after` within one session segment or run into the last of them:

- The squashed snapshots **keep their header row** with `squashedInto: <id>` and lose their tree. Audit rows (`audit.snapshot_id`), `node_history` and diffs still name them; a rollback to one goes to the snapshot it was folded into, after a confirmation that says so.
- Never squashed: published, labelled, `manual`, `import`, `rollback`, `scheduled` and release snapshots, any snapshot a pending approval or a release names, and (the amendment's A3) one with changes of several authors or named by several runs.
- A squash is a person-only site setting (`site:settings`), never an agent's.

#### 4.4a Implementation notes (2026-12-28, #677)

What §4.4 left open, and what §4.1a asked of whoever drops a tree. [ADR-0060](../adr/0060-snapshot-trees.md) has the reasons.

- **The setting.** `Site.history.squash.after` is a whole number of days, `P1D` to `P999D`. `SiteGraphStore.updateSite` refuses a change of `history` (403 `missing_scope`) unless its caller passes `history: "set"`, which only `PUT /api/sites/:siteId` does for a person. Imports and pushes keep the target's setting.
- **Labelled** means named by someone: the label a tool writes by itself (`<tool> by <actor>`, or a live room's closing label) does not count. Any other label, and any metadata that is not the tool's own, keeps the snapshot.
- **A segment** is one actor's snapshots at most 10 minutes apart; **a run** is one `audit.run_id`. The last snapshot of the group is the target. A snapshot that cannot fold ends every open group, a group is split at 100 snapshots, and a target is never folded itself, so `squashedInto` is never a chain.
- **Never published** is a column: `snapshots.published` (migration `0053_snapshot_squash`) is 0 for a snapshot this version wrote and 1 from the batch that points production at it. It is NULL for older rows and imported ones, which are therefore **never folded**: nothing recorded whether they had been live.
- **A fold** is one batch: the marks, then `UPDATE snapshots SET tree = NULL` with `squashedInto` in the header. The UPDATE checks everything that can change again: the setting, the published pointer and column, and the ids named by `approvals`, `releases`, `schedule_runs`, `search_state`, a migration's snapshot or an earlier fold. Every pointer move has the mirror guard, so whichever batch lands first, the other changes nothing.
- **The job** `snapshots.squash` runs every five minutes, one site per run, under the site's `gc_state` lease, so never beside a sweep or an import. A pass a day starts at `gc_state.squash_cursor`, which never goes back, so one pass judges a snapshot. One that something named on that day keeps its tree for good. A run that ends inside a page leaves the cursor before the first group it did not judge (#973).
- **§4.1a, the bucket watermark:** the fold's batch marks every bucket its trees reach. The sweep drops the marks another tree still needs.
- **§4.1a, `node_history.hash`:** it is now a body root. History rows stay, and `diff_node` and `revert_node` still open every version they list. So a squash frees tree records, and the packs and media only folded snapshots needed, but **not the node bodies**.
- **Release bases** are a root that is now needed: a base is normally also held by the snapshot that was live and by a history row, but a database an older version wrote may have neither.
- **Readers.** Whatever needs the content of a folded snapshot answers `snapshot_squashed` (409) with `squashedInto`; headers and lists still serve it. Listing with `?include=nodes` leaves folded ones out. A rollback to one is refused until the call repeats the id it named: `confirmSquashedInto`, over REST, MCP and the store. The same field is refused for a snapshot that was not folded, because Approvals shows it as the target.
- **Copies.** `cloudhal.site-bundle@1` and `@2` and archives leave folded snapshots out and point their children at the nearest parent that travels, so older versions can read them. The copy has no header for them. An import never folds or unfolds the target's own, with one exception: a snapshot the import makes live again comes back whole.
- **Downgrade.** A version from before 0053 reads a folded snapshot as one with no nodes. Do not run one on a database that has folded snapshots.

### 5. Contracts, API and archives

#### 5.1 The Snapshot contract

`snapshot.schema.json` gets `schemaVersion` 2, the first version 2 in the repo (RFC-0001 §versioning; the contract-change skill). The root becomes a discriminated union on `schemaVersion`, the shape `analytics-beacon.schema.json` already uses at its root (rule 2: inline variants, a one-value enum discriminator; here an integer, because the domain is the version):

```diff
-  "type": "object", "additionalProperties": false, "required": [ …, "nodes", … ], "properties": { … },
+  "oneOf": [
+    { "type": "object", "title": "SnapshotV1", "additionalProperties": false,
+      "required": ["schemaVersion", "id", "siteId", "siteRev", "reason", "actor", "nodes", "summary", "createdAt"],
+      "properties": { "schemaVersion": { "type": "integer", "enum": [1] }, …today's properties… } },
+    { "type": "object", "title": "SnapshotV2", "additionalProperties": false,
+      "required": ["schemaVersion", "id", "siteId", "siteRev", "reason", "actor", "refs", "summary", "createdAt"],
+      "properties": { "schemaVersion": { "type": "integer", "enum": [2] }, …today's properties without "nodes"…,
+        "refs": { "$ref": "#/$defs/RefTree" },
+        "squashedInto": { "$ref": "common.schema.json#/$defs/Id" } } }
+  ],
   "$defs": {
+    "RefTree": {
+      "type": "object", "additionalProperties": false,
+      "required": ["format", "root", "count", "bytes"],
+      "properties": {
+        "format": { "type": "string", "enum": ["tree/1"] },
+        "root": { "type": "string", "pattern": "^[0-9a-f]{64}$" },
+        "count": { "type": "integer", "minimum": 0 },
+        "bytes": { "type": "integer", "minimum": 0 }
+      }
+    },
+    "SnapshotReason": { …today's reason enum… },
+    "SnapshotLabel": { …today's label… },
```

- `common.schema.json#/$defs/SchemaVersion` stays `[1]` for every other root. `reason` and `label` move to `$defs` so both variants share one type (without that, typify emits `SnapshotV1Reason` and `SnapshotV2Reason`).
- Version 1 keeps `nodes` and its fixtures; version 2 gets its own. The forward migration `snapshotV1ToV2` (build the tree, drop `nodes`) is the repo's first migration function and runs on archive import and on the stored rows (§6).
- `NodeRef` stays in the contract: `ref`, `diff`, `refs` and the per-node route return it.
- Generated code: TypeScript gets `type Snapshot = SnapshotV1 | SnapshotV2`, narrowed by `schemaVersion`; Rust gets an `#[serde(untagged)]` enum whose variants are told apart by the required `nodes`/`refs` and `deny_unknown_fields` (§"Checks").

#### 5.2 REST and MCP

| Surface | Before | After phase 1c |
|---|---|---|
| `GET /snapshots` | v1 with every `nodes` list (up to 500 snapshots) | v2 headers |
| `GET /snapshots/:id` | v1 | v2; `?include=nodes` returns v1 for one minor, then a 410 pointing at `/refs` |
| `GET /snapshots/:id/refs` (new) | n/a | `NodeRef[]` paged by bucket with an opaque cursor, `?kind=` |
| `GET /snapshots/:id/nodes/:nodeId`, `/:a/diff/:b` | full lists parsed | `ref`, `diff`; responses unchanged |
| Write routes returning `snapshot` (menus, taxonomies, terms, redirects, snapshots, rollback) | v1 | v2 header |
| MCP outputs | already without nodes (#645) | `SNAPSHOT_SUMMARY` gains `refs`; `diff_snapshots` unchanged |

Studio reads no `snapshot.nodes` today (its list, publish and diff screens use the routes above), so it needs only the types.

#### 5.3 Archives and sync

- `cloudhal.site-bundle@2` carries snapshot headers, a `buckets` part and node bodies; `cloudhal.site-archive@2` adds `buckets/NNNN.ndjson` to the layout (RFC-0039).
- Readers accept `@1` and `@2`; an `@1` archive is migrated with `snapshotV1ToV2` on import, and the starter demo archive stays `@1` as the migration's fixture (RFC-0039:12). Writers write `@2` from phase 1c; `cloudhal export --format @1` stays for one minor for older importers.
- `cloudhal push`/`pull` negotiate the format through the admin API's features answer. *Amended by RFC-0063 (#979, #986):* where the answer lists `sync` and `sync.imports`, they read and write the site in pages instead of one bundle.

### 6. Migration of stored rows

Phase 1b ships a migration that adds the tables and columns, and a **backfill job** (admin Worker cron, `cloudhal studio` start, self-host job; budgeted at `BACKFILL_ROWS` per run, resumable by `root IS NULL`):

1. For each snapshot without a `root`, oldest first: parse `nodes`, build the tree (reusing the previous snapshot's buckets, so the backfill writes O(changed buckets) per row), fill the promoted metadata columns, write the header back without `nodes`.
2. Readers handle both shapes during the backfill (`root IS NULL` → inline `nodes`).
3. When a site has no row left without `root`, its `features` answer says `snapshots: "tree/1"`.

`bytes` for old refs comes from the body length; the backfill reads each distinct hash once per site (bounded by the store's existing body reads), and caches lengths in a temporary table.

### 7. A history object per site (phase 4)

Phases 1–3 keep a site's history in the deployment's D1 database, beside every other site's. Phase 4 moves each site's history into its own SQLite-backed Durable Object:
- **The class:** `SiteHistory`, created with `idFromName(siteId)`, on Cloudflare and on self-host (workerd).
- **Node:** `cloudhal studio` and local runs keep history in their SQLite file.
- **The code is the same:** the history tables run on `SqlDriver`. `DoSqliteDriver` already runs a whole `SiteGraphStore` inside the playground's `PlaygroundSite` object (RFC-0036), with batches in `transactionSync` and the batch-only rule kept (ADR-0002).

| Moves into the object | Stays where it is |
|---|---|
| snapshot headers, `snapshot_buckets`, `node_history`, `bucket_blobs`, the sweep's marks | in D1: the site row with the published pointer (`published_snapshot_id`, `published_root`), the working copy, search, comments, auth, audit |
| | in R2: node bodies, render and index packs |

**What the object adds:**
1. **Order.** Snapshot writes of one site are serialized, so a snapshot's parent is always the latest snapshot and `parentId` becomes a true chain. Today two creates can record the same parent (§1.3).
2. **Writes proportional to the change.** Snapshot creation no longer reads all N refs (≈9 ms at 10k nodes today, growing with N). It works from a dirty set instead:
   - Node writers add `(node_id, hash)` to `site_dirty` in their own D1 batch; a deletion is recorded with a null hash.
   - `SiteHistory.record(input)` receives only the dirty refs and patches the latest tree.
   - The caller then deletes the rows it sent, each guarded on its hash, so a node written again in between stays dirty.
   - A failed call leaves the rows for the next snapshot. A repeated call records an identical tree, which the object skips.
   - A weekly reconcile on the object's alarm compares the working copy with the latest tree, bucket by bucket, and heals any drift.
   - Publish with holds and release apply compose from trees the object already holds (§1.4).
3. **Its own jobs.** The backfill (§6), the sweep (§4.1) and squash (§4.4) run on the object's alarm, one site at a time, instead of a cron that walks every site inside one invocation's budget.
4. **Recovery per site.** SQLite-backed objects keep 30 days of point-in-time recovery (`getBookmarkForTime`, `onNextSessionRestoreBookmark`). One site's history can be restored without touching other sites, which D1's Time Travel cannot do. This is the safety net under the sweep and squash: a step in the operations runbook, not a Studio feature.
5. **Room.**
   - Storage: 10 GB per site on Workers Paid; 1 GB per object and 5 GB per account on Free.
   - Value size: up to 8 MB, against D1's 2 MB.
   - Throughput: a soft limit of 1,000 requests a second per site, instead of one queue for the whole deployment.

**What the object does not do.** The Site Worker has no binding to it and never calls it (invariant 1). An object lives in one place: global readers would pay a round trip to it, and the site would depend on it. At publish, the admin Worker writes the manifest and packs to R2 and the pointer to D1, as in phases 2–3.

**Costs and risks.**
- **Latency:** each snapshot write becomes a D1 batch plus one call to the object. The object is created near its first caller, so an admin Worker in another region pays a round trip.
- **Billing:** requests, duration and storage of Durable Objects have their own price list. They are measured beside D1 with #638's harness before phase 4 ships.
- **The move:** each site's object copies its rows from D1 on its alarm. The rows are content-addressed, so the copy can be repeated safely. When the copy is done, a flag on the site row (`history: "object"`) switches reads and writes to the object; until then the D1 tables stay authoritative.

**Facets.** Durable Object facets are child objects with their own SQLite database, loaded through the Worker Loader. They do not fit here, for three reasons:
- They exist to give dynamically loaded code its own database. History is Cloudhal's own code, and a plain class per site is simpler.
- A facet's database is stored as part of its parent object, so facets add no room.
- They need the Worker Loader binding of Dynamic Workers, which Cloudhal cannot assume on every plan or on self-host today.

A later fit is agent-written site code that needs its own storage. That needs its own RFC.

### 8. Limits

| Constant | Value | Why |
|---|---|---|
| `BUCKET_COUNT` | 256 | one byte of `sha256(nodeId)` |
| `BUCKET_MAX_REFS` | 4,096 | ≈600 KB, well under D1's 2 MB; split to the second level above it |
| `LAZY_BODY_BYTES` | 8 MB of loaded bodies | today's full load stays where it costs ≤ ≈20 ms |
| `BODY_CACHE_BYTES` | 16 MB per isolate | an eighth of the 128 MB isolate |
| `GC_GRACE` | 24 h | as for media |
| `GC_QUARANTINE_MS` | 15 min | how long after its delete a body refuses writers, and the least its `deleting` row outlives it: three times the 5-minute bound on a request-bounded writer (3a-C, §4.1a; #876) |
| `BACKFILL_ROWS`, `GC_MAX_OBJECTS` | 500, 5,000 per run (starting values) | sized for the free plan's per-invocation query and CPU limits; measured and tuned in 1b and 3a (3a-C: 5,000 objects, 20 s, 150 statements, 200 pack roots on Paid; 500, 4 s, 24, 24 on Free) |
| `HISTORY_OBJECT_WARN` | 80% of the object's storage limit | `databaseSize` past it raises a site warning and suggests squash; a write past the limit fails with `SQLITE_FULL` and is answered `history_full` (507) |

### 9. Rollout

| Phase | What | Contract change |
|---|---|---|
| 1a | `SnapshotRefs` over today's inline lists; every caller moved to the cheapest method; metadata columns | none |
| 1b | `snapshot_buckets`, tree writes for every writer, `node_history` for release apply and import, backfill | none (storage only; reads materialise v1) |
| 1c | Snapshot v2, `/refs`, archives `@2`, `revert_node` | Snapshot `schemaVersion` 2; site-bundle/archive `@2` |
| 2a | Render packs per bucket | none |
| 2b | Index packs, lazy bodies, hash-keyed body cache, no load for health/media/`search.json` | none |
| 3a | Mark and sweep, `bucket_blobs`, site-keyed bodies | none |
| 3b | Opt-in squash | `Site.history` (additive, optional) |
| 4 | `SiteHistory` per site on Cloudflare and self-host: the dirty set, the move, jobs on the object's alarm | none |

- 1a and 1b can ship in one minor; 1c starts the one-minor window for v1 responses and `@1` export.
- 2 and 3 are independent once 1b lands. Phase 4 needs 1b (trees) and is best after 3a, so the sweep moves with the data.
- Each phase has its own issue under #646. ADR-0060 records the decisions; a phase that changes one amends it.

**Success criteria** (#638 §6, measured with #638's harness on the same machine and on workerd):

| Metric | 0.13.0 | Target |
|---|---|---|
| Bytes written per agent write at N = 30k | 4.1 MB (refused) | ≤ 64 KB |
| D1 rows read with bodies per agent write | N (0.13) / changed only (phase 0) | changed only |
| Cold Site Worker heap at 10k posts | refused | ≤ 32 MB |
| Snapshot storage after 10k writes at N = 3k | ≈4 GB | ≤ 200 MB |
| Refs read per snapshot write at N = 30k | 30k (refs-only, phase 0) | changed only (phase 4) |
| Free-plan admin Worker in a 500-write import | 1102s seen at 158 writes | none |

## Alternatives considered

| Option | Pros | Cons | Why not |
|---|---|---|---|
| Parent-relative deltas (store only changes) | smallest writes | scheduled, publish-with-holds and rollback snapshots are not based on their parent; reads replay chains; one bad delta corrupts every later state | invariant 2 |
| Compress the inline list (gzip `nodes`) | no contract change | still O(N) per write; the 2 MB ceiling moves ≈5×; still parsed whole | defers the wall |
| Prolly tree / HAMT with content-defined boundaries | balanced at any size | more code, harder to reason about and to debug by hand; no gain below a million nodes | fixed 256 with a second level covers the range |
| Buckets in R2 | cheaper storage | not in the snapshot's batch (orphans or dangling roots), an extra GET on every read | D1 keeps the batch atomic and buckets are small |
| Keep position bundles, add an index | smaller change | shards still shift on every insert and are rewritten on every publish | packs per bucket are reused |
| The whole site store in a Durable Object per site now (working copy, search, comments) | one object per site for everything | moves auth, search (FTS5), comments and cross-site lists; a far larger change than this RFC | history first (§7); the rest only with its own RFC |
| History objects built on facets | one supervisor per site, one database per epoch | needs the Worker Loader; facets share the parent's storage; buckets are shared across epochs, so deleting an epoch is not safe | §7, "Facets" |
| Snapshot only on publish | far fewer rows | loses per-write undo and agent provenance (RFC-0001) | not the product |
| Delete old snapshots by age | simple | breaks audit links and rollback targets silently | squash keeps headers |

## Compatibility & migration

- **Schemas:** Snapshot `schemaVersion` 2 (§5.1) with both versions' fixtures; `Site.history` additive in 3b. Site bundle and archive `@2`, readers keep `@1`.
- **Storage:** new tables and columns in 1b and 3a; the backfill (§6) is resumable and budgeted; readers accept both row shapes until it is done. `snapshot_blobs` stays readable until 3a's backfill has written `bucket_blobs`, then is dropped in the next minor.
- **API:** v1 snapshot responses for one minor behind `?include=nodes` and `export --format @1`; MCP outputs already omit nodes.
- **Self-host:** the same migrations and jobs; the bundle sweep (#643) is replaced by the object sweep in 3a. Phase 4's `SiteHistory` objects get constant `uniqueKey`s like every other self-host object (RFC-0047 §2), and their SQLite files live on the same volume.
- **History object (phase 4):**
  - Each site moves on its own, behind the site row's `history` flag, and the D1 tables stay authoritative until that flag flips.
  - Flipping the flag back returns a site to D1; snapshots written in the object meanwhile are copied back the same way.
- **Rollback of the rollout:** 1a and 2 are pure refactors behind interfaces. In 1b, the header keeps every field but `nodes`, and `nodes(id)` rebuilds the list from the tree, so a release that still expects inline lists can be served by a one-off "materialise" job (kept in the CLI until 1c ships).

## Security & policy impact

- No new scopes. `revert_node` needs the same scope as editing the node; squash and GC settings are person-only `site:settings`.
- Tree objects, packs and bodies stay site-scoped; the Site Worker still reads only published objects and one pointer (invariant 1).
- GC is the new risk: it deletes bytes. It only deletes what no root reaches after a 24 h grace, with a two-step `deleting` state and leases, and takedowns (`purgeBlob`) keep their own path. The sweep's roots include pending approvals and pinned releases, so nothing a person is about to approve disappears.
- Squash never touches snapshots named by approvals, releases or labels, and keeps every header, so the audit trail stays complete.
- `SiteHistory` is bound only to the admin Worker (and `cloudhal studio`/self-host's admin), never to the Site Worker. Its id comes from the site id the caller is already authorised for, so one site's history cannot be reached from another.

## Open questions

1. **Bucket fan-out:** fixed 256 with a second level on overflow, or a content-defined tree? *Recommend:* fixed 256 (§1.1).
2. **Where buckets live:** D1 or R2? *Recommend:* D1, in the snapshot's batch (§1.2).
3. **Contract shape:** Snapshot v2 with `refs` and a one-minor window, or keep v1 and add `refs` as optional beside a required `nodes`? *Recommend:* v2. Keeping `nodes` required keeps every list response O(N).
4. **Index contents:** the field list in §3, list-field values from RFC-0042, and refusing a `where`/`orderBy` on a field the index lacks? *Recommend:* §3's list; a query on a field outside it reads bodies within `BODY_CACHE_BYTES` and reports `needsPerson: index_field_missing` past it.
5. **Lazy threshold:** bytes, nodes or plan-aware? *Recommend:* bytes from the manifest (8 MB), one constant on every plan.
6. **Retention default:** keep everything, or squash agent snapshots after 30 days? *Recommend:* keep everything; squash is opt-in per site.
7. **Old global bodies:** move them under site keys, or leave them forever? *Recommend:* leave them; offer `cloudhal gc --move-bodies`.
8. **`stateHash` as a working-tree root:** now or later? *Recommend:* later, in its own RFC; approvals do not depend on snapshots today.
9. **The history object:** in phase 1b straight away, or as phase 4? *Recommend:* phase 4. Phase 1b ships everywhere, Node included, and fixes the storage growth on its own. Phase 4 is then a repeatable per-site copy of content-addressed rows, behind a flag.
10. **Facets:** use them for history? *Recommend:* no (§7). Revisit them for agent-written site code in its own RFC.

## Decisions (2026-12-11)

The owner (Halil) accepted the RFC, phase 4 included, with the recommended answers ("Kabul et"). So:

1. **Buckets:** fixed 256 by the first byte of `sha256(nodeId)`, with a second level above 4,096 refs.
2. **Placement in phases 1–3:** buckets live in D1, written in the snapshot's batch.
3. **Contract:** Snapshot `schemaVersion` 2 with `refs`. v1 stays readable, and v1 responses are served for one minor behind `?include=nodes`.
4. **Index:** §3's field list. A query on a field outside it reads bodies within `BODY_CACHE_BYTES` and answers `needsPerson: index_field_missing` past that.
5. **Lazy threshold:** 8 MB of loaded bodies, taken from the manifest, one constant on every plan.
6. **Retention:** keep everything by default; squash is opt-in per site.
7. **Old global bodies:** stay where they are; `cloudhal gc --move-bodies` is offered.
8. **`stateHash`:** unchanged here; a working-tree root waits for its own RFC.
9. **History object:** phase 4, after 1b (best after 3a), behind the site row's `history` flag.
10. **Facets:** not used for history; revisited for agent-written site code in its own RFC.

## Checks

**Done (2026-12-11, on `190f4d9d`, not committed):** the §5.1 schema was written and run through the toolchain.
- `pnpm gen` in `packages/core-contracts` succeeded: 28 TypeScript modules, the validators and 28 Rust modules.
- TypeScript: `export type Snapshot = SnapshotV1 | SnapshotV2`, with `schemaVersion: 1` and `nodes: NodeRef[]`, and `schemaVersion: 2` and `refs: RefTree`.
- Rust: `#[serde(untagged, deny_unknown_fields)] pub enum Snapshot` with the two struct variants. `cargo test -p cloudhal-schema` passed (27 fixture tests).
- The precompiled validator accepted the 5 valid v1 fixtures and refused the 3 invalid ones. It accepted a v2 document, and refused a v2 document that also had `nodes` and a v1 document that also had `refs`.
- Without the `$defs` move in §5.1, typify duplicates `Reason` and `Label` per variant.

**Before phase 1b:** #638's harness extended with a tree writer, to confirm the §1.3 and §3 tables on Node and on workerd.

**Before phase 4:** the same harness with `SiteHistory` on workerd. It measures four things against D1: the added call per snapshot write, the dirty set under concurrent writers, a move of 10k snapshots, and the Durable Object bill.

## Amendment (2026-12-28, #905): snapshots from a dirty set in D1

Accepted 2026-12-28 by Halil, with the recommended answer to each question of A11. It takes the dirty set out of phase 4 (§7) and puts it in D1 now.

**Numbers.** *Measured* means #678's bench: local workerd, no network, no real D1, two runs shown as "run 1 / run 2". Everything else is marked *assumed*.

### A0. Why, and the result

| Per save | Today | This design's prototype |
|---|---|---|
| D1 rows read at 100 / 1,000 / 5,000 nodes (measured) | 390 / 2,532 / 10,537 | 37 / 39 / 39 |
| D1 rows written (measured) | 11 | 13 |
| Snapshots that share a parent, 5 / 20 writers (measured) | 60% / 87% (80% / 95% with 10 ms added per call) | none |

The prototype has no authors, deletions, assets, drift check or mixed deploys. A1–A8 add them, which costs a few more rows per save (assumed; phase D measures it).

Today a snapshot also carries changes its caller did not make. Studio's saves, a publish's pointer move and a room's checkpoints take no snapshot; the next one, whoever takes it, records them under its own actor.

**Invariants**

1. For every node, one of these holds: the newest working tree has its current ref, a mark names it, its row is unstamped, or the site has a whole-site mark. (One known exception: A7.)
2. A mark is dropped only in the batch that records it, or when the newest tree already holds that version. It is dropped by hash, so a node written again stays marked.
3. A tree is patched only from the newest snapshot, and lands only while that one is still the newest.
4. A snapshot's parent is the snapshot that was newest when it landed. Its `created_at` is later than its parent's.
5. A change is credited to whoever wrote it, not to whoever took the snapshot.
6. When any precondition is in doubt, the snapshot reads the whole site, as today. Doubt costs rows, never correctness.
7. No new lease, and no change to what the public site reads.

### A1. The tables and the marks

```sql
-- migration 0054_site_dirty
CREATE TABLE site_dirty (            -- a rowid table: site-delete pages by rowid
  site_id TEXT NOT NULL,
  node_id TEXT NOT NULL,             -- or '*': read the whole site
  hash    TEXT NOT NULL,             -- the version written; '' = deleted; a random token for '*'
  actor   TEXT,                      -- Actor JSON; NULL = the writer did not say
  at      TEXT NOT NULL,             -- for '*': may not be dropped before this instant
  PRIMARY KEY (site_id, node_id)
);
-- the hash whose writer also left a mark
ALTER TABLE nodes ADD COLUMN marked TEXT;
CREATE INDEX nodes_unmarked ON nodes (site_id, id) WHERE marked IS NOT hash;
-- 1: a copy of the whole working copy, landed under the head guard; else NULL
ALTER TABLE snapshots ADD COLUMN working INTEGER;
ALTER TABLE gc_state ADD COLUMN tree_checked TEXT;
INSERT INTO site_dirty (site_id, node_id, hash, at)
SELECT id, '*', lower(hex(randomblob(16))), strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+1 hour')
FROM nodes WHERE kind = 'site';
```

A writer adds one statement for its whole batch. `?2` is a JSON list of `[id, hash]`, with `''` for a deletion:

```sql
INSERT INTO site_dirty (site_id, node_id, hash, actor, at)
SELECT ?1, json_extract(value, '$[0]'), json_extract(value, '$[1]'), ?3, ?4 FROM json_each(?2)
WHERE ifnull((SELECT hash FROM nodes WHERE id = json_extract(value, '$[0]')), '')
      = json_extract(value, '$[1]')
ON CONFLICT (site_id, node_id) DO UPDATE
SET hash = excluded.hash, actor = excluded.actor, at = excluded.at;
```

It is anchored on the new hash (hard rule 4), so a write that lost its CAS leaves no mark.

- **Where it goes.** After the node statements. Many callers read results by index, so it goes last; in an `OpBatch` it goes before the `op_guards` rows. A lone `casRun` becomes a batch of two.
- **The stamp.** `nodes.marked = hash` is set by the same helper that emits the mark, in the same `INSERT` or `UPDATE`. A writer that bypasses the helper leaves its row unstamped, and the partial index finds that row. This works for older builds too: their statements name their columns, and SQLite keeps the index for them.

| Writer | Marks |
|---|---|
| pages, entries, site, terms, taxonomies, redirects, menus, glossary, assets, agent uploads, field and list operations, block renames and repairs, tag migration, room checkpoints, the pointer moves of publish, rollback and release apply | each node written, through the helpers in `node-sql.ts` |
| the deletes outside `casDeleteStatement`: entries, pages, assets, a redirect in `taxonomy.ts`, two in `tags-migration.ts` | `''` for each node |
| import and `push`/`pull` (the one that replaces all nodes) | one `'*'` with a new token, `at` = now |
| site delete | none; the table joins `SITE_TABLES` |

**Writers that take no snapshot** (Studio's saves, settings, asset edits, publishes, checkpoints, some CLI commands) need nothing more: the mark waits, with its author, for the next snapshot.

**Beats:**
- *A trigger on `nodes`:* D1 counts a trigger's rows in `changes` (checked in Miniflare's source, not on production D1), so every `changes === 1` check, in old builds too, would report a conflict after a write that landed.
- *Only the column, stamped by the snapshot:* every save would rewrite its body row twice, and a deletion or an author would have no place.

### A2. Taking a snapshot

1. Read the newest snapshot (the **head**) with its manifest.
2. Then read the marks and unstamped rows, joined to `nodes` as they are now, with bodies.
3. **Patch** when the head has `working = 1`, there is no `'*'`, and there are at most 500 changed nodes (assumed). Load the touched buckets and replace their refs. **Otherwise read in full:** every ref of the site, as today.
4. Put the new bodies under the site's key.
5. Send one `batch()`:

```sql
INSERT INTO snapshots (…, working) SELECT …, 1
WHERE (SELECT id FROM snapshots WHERE site_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1) IS ?;  -- the head
-- each statement below carries: AND EXISTS (SELECT 1 FROM snapshots WHERE id = ?), the new one
--   bucket_blobs, snapshot_buckets, node_history, gcGuard
DELETE FROM site_dirty WHERE site_id = ? AND (node_id, hash) IN (…recorded…)
  AND (node_id <> '*' OR at <= ?) …;  -- now
UPDATE nodes SET marked = hash WHERE site_id = ? AND marked IS NOT hash AND (id, hash) IN (…recorded…) …;
```

Zero changes in the first statement is a miss: nothing was written, so start again at 1.

- **Which snapshots read in full on purpose:** `publish`, since it reads every body anyway, and a snapshot a person asks for. An agent's save, a room's snapshots and `snapshotAfter` patch. `snapshotAfter` uses reason `manual` today, so it needs a flag of its own.
- **`created_at`** is the later of now and the head's plus 1 ms. Without that, a clock running behind drops the marks for a snapshot that never becomes the head. It also keeps `node_history`, which sorts by time, in chain order.
- **Assets:** a patched leaf copies its `bucket_blobs` rows from the base leaf by asset id, as release apply does. A leaf left to the backfill would make the sweep skip the site.
- **The return value** is a header without `nodes`. `createSnapshot` returns every ref, so a flat cost needs a second method (`recordSave`) for callers that do not read them.
- **First use:** existing rows are unstamped. Each snapshot stamps at most 500 of the rows it recorded, so a site of 5,000 nodes reads in full about ten times and then patches. That is about two rows written per node, once (assumed).

**A crash loses nothing.** Before the batch, the marks still stand and the worst leftover is an unreferenced body, which the sweep collects. The batch lands whole or not at all. After a transient error, `casBatch` settles it by the snapshot's id. After the batch, only the reply is lost.

**A late write cannot undo a newer one.** Take a snapshot S that lands on head H. S read its nodes after it read H, so after H had landed. Every version in S is therefore at least as new as the one in H. If another snapshot landed in between, H is no longer the head and S misses. The order of the reads is the proof, and the prototype reads both in parallel. A `rev` below the tree's ref stays as a check: it leads to a full read, not to a refusal, because an import may lower `rev`.

**Beats:** refusing an older `rev` alone (#905's wording). It cannot order deletions or imports, and it does not stop forks.

### A3. Authorship

**Recommended: an author per change; a snapshot may carry other writers' changes.** `node_history` already has an `actor` on each row. It now comes from the mark.

- The store learns the writer from a view, `store.as(actor)`, made once per call where `withoutFormWrites` is applied today, and in rooms, jobs and the CLI. A mark without an actor falls back to the snapshot's.
- A full read can find a change without a mark, such as a draft that is back after a release's tree. It takes the author of the newest `node_history` row with the same hash, else a system actor.
- An automatic save may find its marks gone. It writes no snapshot and returns the one that holds its version, found in `node_history` (or the newest, when a later write replaced that version before any snapshot).
- **Always a row of their own:** labelled snapshots, `publish`, `rollback`, a person's snapshots, a room's opening and closing ones, and the before and after pairs of operations.

| | Author per change (recommended) | One snapshot per author |
|---|---|---|
| Activity (audit rows) | one row per action, as now; several may link to one snapshot, whose diff names the author of each node | one row, one snapshot |
| Audit trail | unchanged: the action, its actor and run | unchanged |
| Squash | a snapshot with changes of several authors, or named by several runs, is not folded | as now |
| `node_history` | right, and it survives a fold | right |
| Cost under load | merging lowers it | one snapshot row (about 23 KB, measured at 1,000 nodes) and one more place in the queue per author |

One snapshot per author would still need a rule for Studio's saves. Squash loses little: where many agents save at once, merging has already removed most snapshots (116 for 1,089 saves in the object; measured).

**What changes for users:** "each save has its own snapshot" becomes "each save is in a snapshot, under its author's name". Undoing one save is a revert of its nodes (§1.6), not a rollback to a snapshot. That was already the only exact way.

### A4. Retries under load

Merging alone does not fix this. The prototype merged too, and with 20 writers and 10 ms added per call it still made 5 to 7 retries a save, with a p95 of 2,047 / 2,745 ms (measured). Today's is 643 / 476 ms.

**Target:** with 20 writers and 10 ms, a p95 no worse than today's in the same run, at most one retry per save on average, and no unguarded snapshot.

**Mechanism:**
1. After a miss, wait a random time that grows: up to 50, 100, 200, then 400 ms (assumed).
2. Then ask whether the save's nodes still have marks (one indexed read). If not, another snapshot took them, and the save is done. If so, try again.
3. After 2 s (assumed), read in full and insert **without** the head guard, with `working` NULL. The statement itself reads the parent and `created_at`, so the chain stays true. Such a snapshot may lack a change its parent has. The marks stay, and the next snapshot reads in full and puts it right. It is counted and logged.

**If the bench misses the target,** add one recorder per site: a short lease row that a missed save takes before it retries, while the others wait for their marks to go. It is not the first choice, because it adds a write to every contended save and a wait when its holder dies.

**Unproven:** all of it. No run has tried a random wait or a recorder. The bench's concurrent-writer scenario (5 and 20 agents, 0 and 10 ms) must show it, and a new variant with a publish in the middle must show that the publish finishes. Real D1 latency is unknown.

**Beats:** a fork above N tries. It has the same cost, but it leaves a side branch that cannot be rolled back to (A5).

### A5. The chain, and forks already stored

Stored forks stay as they are; `parentId` is history and nothing rewrites it. From this change on, new builds add no fork.

- **Rollback.** `isAncestor` walks `parentId`, and today refuses a snapshot on a side branch even though it was taken before the live one. Snapshots taken after the switch no longer have this. Old side branches stay refused.
- **Release apply** keeps its tree, built on the live snapshot. Its parent becomes the newest snapshot when it lands, read in the statement. A head guard could starve a release on a busy site.
- **`parentId` means order, not origin.** After a release, or an unguarded snapshot, the parent's tree is not the base. Readers that diff against the parent already see this after every release.

### A6. Drift

Wrong trees should not happen (invariant 1), so the check exists to find a bug or an old build.

- **How:** read the head, all its refs, the site's refs and its marks. A difference with neither mark nor unstamped row is drift, if the head is still the newest afterwards.
- **Repair:** a full-read snapshot by a system actor, with a label, and one log line with counts per kind. The stored wrong tree is not changed.
- **When:** once a day per site, as a system job, only for sites with a new snapshot since `tree_checked`.
- **Cost:** about two rows per node (assumed, from today's measured 10,537 rows at 5,000 nodes). That is 0.2% of the Free plan's 5 million rows a day.

**Beats:** §7's weekly check. A daily one is cheap, and it bounds the hole in A7 to a day.

### A7. Mixed deploys

An older build writes nodes without marks. "Compare the site's `rev` with the marks" does not catch it: page, entry and term writes never touch the site row.

**The rule: patch only when the head was recorded by a build that marks (`working = 1`), no `'*'` stands, and every unstamped row is treated as a mark. Otherwise read in full.**

| An older build… | leaves | so the next snapshot |
|---|---|---|
| updates or inserts a node | `marked` unlike `hash`, found by the index | records it, with no author |
| takes a snapshot | `working` NULL on the head | reads in full |
| imports | rows without a stamp, usually new snapshots | reads in full |
| **deletes a node and takes no snapshot** | **nothing** | reads in full while `'*'` stands; after that, **misses it** |

- **The `'*'` mark** covers the last row while old and new builds overlap. It is written by the migration and by each `cloudhal deploy` (in the call it already makes per site), and holds for one hour (assumed to outlast an old isolate). A Node process writes one without a hold when Studio or `mcp` starts.
- **What is left:** a rollback from the Cloudflare dashboard, a page deleted in Studio by the old build, no snapshot by that build, and then the newer version back without a deploy. The history keeps the deleted node until the next full read or the daily check. A publish reads in full, so it is not affected. Publishing or rolling back to one of those stored snapshots would bring the node back.

| Runtime | Why the rule holds |
|---|---|
| D1 | One primary orders all batches. Marks, stamps and guards are rows in that database, not state in an isolate, so any mix of isolates sees the same. |
| SQLite, with `cloudhal studio` and `cloudhal mcp` of different versions on one file | The same rows. A batch is one transaction, and SQLite allows one writer at a time. |
| Self-host, several instances | They share one D1 object, so it is the D1 case. A rolling restart is the overlap; a restarted instance ran the migration first. |

**Rollback to an older version** needs no step. The old build ignores the table and columns, takes full snapshots, and forks again. Its snapshots have `working` NULL, so the newer build starts with a full read when it returns.

**Beats:** *an hour of full reads after each deploy and nothing else.* It relies on a clock for every kind of write. With the stamp, only a deletion does. *Counting nodes on each save* finds deletions but reads N rows, which is the cost this removes.

### A8. Sweep, squash, imports, releases

- **Sweep and squash leases:** a snapshot takes none. The head is always live, and as the last of its group it is a squash target, never a member. Its buckets therefore cannot go while they are patched. New buckets are in the sweep's delta, and `gcGuard` covers bodies, as now.
- **Imports** hold the sweep as now. An import that makes a snapshot live moves the pointer with the nodes in one batch and leaves `'*'`. A save that read the old nodes may still land just after it; it did not read the new token, so `'*'` stands and the next snapshot reads in full.
- **Releases and publishes with holds** are not the working copy, so they leave `working` NULL and the next snapshot reads in full. *Patching the newest tree regardless*, as #905 and §7 say, would drop every unpublished draft from the history after a release.

### A9. What this means for phase 4

**Carries over:** the table, the marks and stamps, authors, whole-site marks, the check, `recordSave` and its callers. The object replaces only step 5 of A2 and all of A4.

**§7 must now say:**
1. A deletion is `''`, not null: a null never matches in the `DELETE`, so its mark could never be dropped.
2. `record` receives the head the caller read, and refuses a call whose head is no longer the newest. Refusing an older `rev` is not enough.
3. `record` queues its own calls, because an `await` between reading and writing the tree lets a second one in.
4. It patches only from a working tree, and reads in full otherwise.
5. Marks have authors, and one record may hold several.
6. The check is daily.

### A10. Phases

One PR each. The model is #787's (`gc-body-model.test.ts`). It gains an oracle for invariants 1–5 that runs after every batch, and one mutant per protection.

| Phase | What | Tests |
|---|---|---|
| A | Migration; marks, stamps and authors in every writer. Snapshots still read in full, and nothing drops a mark yet (at most one row per node). | Oracle for invariant 1; mutants "a writer without its mark" (caught by the stamp) and "a delete without its mark"; authors on SQLite and D1 |
| B | The head guard, `created_at`, `working`, dropping marks, waits and the unguarded end; the parent of a release | Invariants 2–4 with two racing stores; mutants "no head guard" and "head read last"; the bench's concurrent and `late` scenarios |
| C | The daily check | A tree broken by hand is repaired once; a save during the check is not drift; its rows |
| D | Patching and `recordSave`, behind `CLOUDHAL_DIRTY_SET`, off | Patched tree equals the full read after every step; assets, releases, imports, squash and sweep between; an old build played by raw statements without marks |
| E | Squash rule, authors in the snapshot diff, docs | Squash suite; Studio suite |
| F | On by default, one release after D ships | below |

**Before F, all of these:**
1. *Saves:* rows read per save flat from 100 to 5,000 nodes and at most 60 (assumed limit; the prototype's was 39).
2. *Concurrent writers:* A4's target in two runs, with no shared parent and no repeated `node_history` row.
3. *`late`:* no old version comes back, with the guard doing the work.
4. *New, mixed:* an old and a new build write, delete and snapshot at once; no drift outside A7's named case.
5. One release in which the daily check, running on marking builds, found no drift.
6. One run on real D1, since no number here is from it.

**Point 6, run on 2026-12-30:** a temporary D1 (Western Europe, Workers Paid) with nothing else on it; "old" is the save before #942 (a full read, no guard: the bench's `before`), "patched" has `CLOUDHAL_DIRTY_SET` on. Today's default, the full read with the guard, was not run. Times are seen from outside Cloudflare, the network included. Bodies stay in the Worker's memory, so R2 is not in them.

| Nodes, one agent | Save p50 / p95, old | patched | Rows a snapshot reads, old | patched |
|---|---|---|---|---|
| 100 | 381 / 552 ms | 334 / 407 ms | 374 | 22 |
| 1,000 | 367 / 492 ms | 347 / 569 ms | 2,513 | 23 |
| 5,000 | 472 / 526 ms | 350 / 430 ms | 10,521 | 23 |

| 20 agents, 1,000 nodes, saves sent a second | Old: refused, p50 / p95 | Patched: refused, p50 / p95, retries |
|---|---|---|
| 10 | 0 of 150, 403 / 772 ms | 0 of 150, 317 / 620 ms, 28 |
| 20 | 0 of 300, 467 / 880 ms | 0 of 300, 324 / 609 ms, 137 |
| 40 | 383 of 600, 1,817 / 2,841 ms | 103 of 600, 437 / 1,075 ms, 309 |

- **D1 refuses work above a rate, which Miniflare never does:** "D1 DB is overloaded. Too many resources consumed within a 10 second window". One database took 20 saves a second either way; at 40 the patched snapshot saved 497 of 600 and the old one 217.
- **Agents that save again at once, as fast as they can,** went over it in both arms: 847 and 659 saved in 30 s patched, 483 and 501 old, with more refusals than saves everywhere. Of what was saved, p95 was 739 ms in both runs, against 967 and 884. Patched had 0.7 retries a save, no unguarded snapshot, no shared parent and no repeated `node_history` row; the old one guards none, and 367 and 379 snapshots shared a parent.
- **One agent's p95 at 1,000 nodes was worse patched** (569 against 492 ms), of 30 saves each. The half that differs, the snapshot, had a better p50 at every size (126–134 against 166–257 ms).

### A11. Questions for the owner, answered

All three were answered on 2026-12-28 as recommended.

1. **May one snapshot carry several people's or agents' changes, each credited to its author?** *Recommend:* yes (A3). It is already so for Studio's saves, only credited wrongly.
2. **After 2 s of contention, may a save take an unguarded snapshot that the next one puts right?** *Recommend:* yes, counted, with zero expected at 20 writers. The alternative is a save that answers without a snapshot.
3. **Is A7's remaining case acceptable:** a deletion by a rolled-back build that the history may miss for up to a day? *Recommend:* yes, with a line in the rollback docs: run `cloudhal deploy` when moving forward again.

#### Implementation notes (phase A, #941)

- **A write cannot be run without its mark.** The builders in `node-sql.ts` answer a `NodeWrite`, which is no statement; `node-marks.ts` turns it into the statement and its mark. `test/node-writers.test.ts` refuses other SQL that writes `nodes`. The stamp finds only rows written past the builders, so it does not catch a marking writer that loses its mark; the oracle and the type do.
- **A deletion's mark goes just before the `DELETE`**, taken from the row the same condition matches. A1's statement would also mark a node that was already gone, under the name of whoever tried last.
- **A version already marked keeps its mark**, so a repeat never takes over the author. The unconditional `DO UPDATE` of A1 did.
- **An import's `*` never moves `at` back:** a hold written by the migration or a deploy stays until its time.
- **Who is named:** the store's own actor (`store.as`) before the `writer` a caller passes. An accepted proposal is therefore marked with the person who accepted it, as its snapshot is today.
- **Left to phase B:** the `*` of `cloudhal deploy` and of a starting `studio` or `mcp`, and one for a site created after the migration; a mark left with an older hash by an import or an older build, which dropping by hash never matches.
- **Cost on D1 (Miniflare):** one statement more per write; two rows written more for a node's first mark, one more after that. `site_dirty` takes about 1.5 MB for 5,000 marks. It keeps a row for each deleted node too.

#### Implementation notes (phase B, #942)

**The guard.** The head is read first and awaited, then the nodes with their marks in one statement. The condition is in the `INSERT` of the snapshot's row; every other statement of the batch asks whether that row is there. Each try has a new id: with one id for all tries, a batch that lands late would let the next one drop marks for refs the first one does not hold.

**Which marks go, and why none goes early.** Only a guarded copy of the whole working copy (`working = 1`) drops marks, by node and hash, and only those it read in the same statement as its refs.

| Mark | Goes because |
|---|---|
| names the version in the refs | the snapshot holds it |
| older hash (an import or an older build wrote past it) | the refs of the same instant hold what came after it |
| `''` | the node is not in the refs of the same instant |
| `'*'` | by its token, and only when its `at` is not later than the start of the read |
| replaced since the read | does not go: it has another hash |

- **A2's `at <= now` for `'*'` was wrong.** It compares with the time of the batch. A hold that ends between the read and the batch would go, although an older build may have deleted a node in between. It is compared with the time before the read.
- **A7's stamp had a hole.** Version A is stamped; an older build writes B; a snapshot records B; the older build brings A back. The row looks stamped, and the newest tree holds B. So the snapshot stamps such a row (`marked` set and unlike `hash`) in the batch that records it. The oracle found it. Rows never stamped wait for phase D.

**Retries: A4's fallback is in use.** Random waits alone met two of the three targets and missed p95 by 13% and 8%. So a save that lost takes the row `snapshot_recorder` (migration 0055) and tries again at once, while the others wait and find their marks gone. The row lapses after one second by the database's clock. It decides nothing: without it the history is as right. Invariant 7 therefore has this one exception, as A4 said.

20 agents, one site of 1,000 nodes, 10 ms added per call; each row is one run, with today's snapshot and the new one side by side:

| | Today, p50 / p95 ms | New, p50 / p95 ms | Retries per save | Unguarded | Shared parents (today) |
|---|---|---|---|---|---|
| Waits only, run 1 | 327 / 389 | 279 / 439 | 0.95 | 0 | 0 |
| Waits only, run 2 | 323 / 386 | 277 / 417 | 0.93 | 0 | 0 |
| Recorder, run 1 | 322 / 374 | 337 / 415 | 0.94 | 0 | 0 |
| Recorder, run 2 | 333 / 400 | 347 / 375 | 0.95 | 0 | 0 |
| Recorder, three times as long | 344 / 429 | 308 / 434 | 0.94 | 0 | 0 (2,508) |

**The p95 target is not clearly met:** +11%, −6% and +1%. Retries and unguarded snapshots are. The same code differs by as much between two runs, so three runs do not decide it. A snapshot's cost does fall: about 7 calls instead of 9, 1,650 rows read instead of 2,630, and 6 written instead of 84.

**With a publish in the middle** every publish finished, in four runs. The saves' p95 is inconclusive (new against today's: 1,238 / 1,693, 3,435 / 1,814, 992 / 1,051 ms, and 10,700 / 14,163 ms on an overloaded machine). Only that last run had unguarded snapshots, two of 169 saves and one of four publishes: when a call takes a second, 2 s are soon over. After a publish the newest snapshot always has one node behind, the site: the pointer to that snapshot is written after it. Its mark waits, under the publisher's name.

**Who uses what:**

| Writer | When another snapshot lands first |
|---|---|
| an agent's save over MCP, a schedule's gates (`recordSave`) | tries again, or answers the snapshot that took its change |
| a snapshot of its own row (`createSnapshot`): a person's, publish, rollback, proposals, field and block operations, imports of media, a room's segments | waits once at most, then tries again beside the recorder; always its own row |
| both, after 2 s | lands on the newest without the guard, `working` NULL; marks stay |
| release apply | no guard (its own is the site's row); parent and `created_at` are read in its statement; drops nothing |
| a publish with held nodes | guarded, but `working` NULL; drops nothing |
| import | no guard: it brings snapshots as they were. `'*'` has a new token, so a save under way cannot drop it |
| squash, sweep | unchanged; the newest snapshot is never a squash member |
| site delete | a snapshot under way misses, and then does not find the site |

**The leftovers of phase A.** `cloudhal deploy` marks each site it serves in `catalog/check`, with the hour's hold, whatever the check says. `studio` and `mcp` mark every local site when they start, without a hold. A new site gets `'*'` with a hold in the batch that makes it. `actor` of a `'*'` that names an importer stays.

**Authors.** `node_history` names the mark's actor; without a mark, whoever last wrote that version; else `sys_unknownwriter`. An accepted proposal keeps naming the person who accepted it. A room's checkpoint with several writers is one version of one node, so it has one author, the last writer; who wrote each op is in the audit rows of the same batch.

**Left open:** a self-host image upgrade writes `'*'` only through migration 0054, not on later upgrades. During one, an older instance that deletes a node and takes no snapshot is A7's exception. Phase C's check finds it (below).

#### Implementation notes (phase C, #943)

`packages/core-ts/src/drift/`: `compare.ts` compares, `run.ts` repairs within a budget, `job.ts` is the system job `snapshots.check`. It runs in the admin Worker, which is also self-host's, and in `localSystemJobs` (`cloudhal studio`, `dev`, `mcp`, `schedules run-due`).

**One statement, where A6 has several reads and a second look at the head.** The newest snapshot, its refs, the nodes and the marks are read in one SQL statement, so at one instant. A save puts its node and its mark in one batch, so the statement sees both or neither. Nothing has to be read again, and a drift that another snapshot overtakes is still reported. The database compares; the Worker gets counts per kind and one example of each.

**Not judged:** a newest snapshot that is not a copy of the working copy (`working` NULL), or a site with `'*'`. The next snapshot reads those in full anyway. If records of the tree are missing, the job fails with the snapshot's id: that is a lost record and not drift, and it is not repaired.

**The repair, in this order:**

1. One batch writes `'*'` and `tree_checked`. From then on the next snapshot repairs the tree, whoever takes it, also when this run dies here.
2. A snapshot by "Daily check" (`sys_driftcheck`), labelled `Daily check: 3 nodes put right`, only while the drifted snapshot is still the newest (`SnapshotInput.onto`). If another one landed first, that one or the next is the repair.

A site with `'*'` is not judged, so one drift is reported once. Changes nobody marked get the author of that version, else `sys_unknownwriter`.

**When:** the job runs every hour at :53, and checks a site at most once a day, only when it has a new snapshot since. Hourly, because one run a day would not get through a deployment with many sites on Free. The site that waited longest is first, and one that failed is asked again the next hour. A snapshot dated up to 15 minutes before the last check counts as new, for a machine whose clock is behind.

**What it costs.** Rows are D1's own `rows_read` in Miniflare, which counts about three per node and not A6's two, because SQLite counts each ref it takes out of a record as well:

| Nodes | Check: rows read | With a drift and its repair | Share of Free's 5 million a day, one check |
|---|---|---|---|
| 100 | 1,145 | 1,751 | 0.02% |
| 1,000 | 5,303 | 9,097 | 0.11% |
| 5,000 | 17,357 | 33,169 | 0.35% |
| 20,000 | 62,357 | 123,169 | 1.25% |

A check writes 3 rows, a repair 11 to 13. A run with no site due reads 4 rows.

| | Free | Paid, and Node |
|---|---|---|
| Statements a run may take (the tick has 40 and 900) | 32 | 150 |
| Time | 4 s | 20 s |
| Sites compared in a run, without drift | 4 | about 33 |
| Largest site it repairs itself | 500 nodes, 20 unrecorded edits | 20,000 nodes, 500 unrecorded edits |

- A check takes 4 statements at any size, a repair 10 or 11 more (16 are set aside).
- **Comparing is never too large for a run.** 50,000 nodes take about 0.14 s in SQLite on a Mac, of the 30 s D1 gives a query, and no CPU of the Worker.
- **The repair can be,** because a snapshot reads every ref in the Worker: about 5 ms of CPU for 500 nodes, of the 10 ms a cron invocation has on Free. A larger site gets `'*'` and a log line, and its next snapshot is the repair.
- When a run ends with sites still waiting, it logs `(more next run)`.

**Self-host upgrades: the check covers them, and a start sets no `'*'`** (the question phase B left open). A start cannot tell an upgrade from any other restart, so each restart would cost every site an hour of full reads. The hour is also a guess: in a rolling upgrade the older instance can outlive it. The check needs no guess. It finds a node an older instance deleted, at the latest a day after the first snapshot that missed it, which is the bound A11.3 accepts for a rolled-back build. Until phase D every snapshot reads in full, so none misses it.

**What it shows:** one log line per finding, and `cloudhal_snapshot_checks_total` on `/api/metrics` by outcome (`same`, `drift`, `skipped`, `unreadable`, `failed`). Point 5 of "Before F" is that `drift` stays 0 for a release.

**Tests.** `drift-check.test.ts` puts five kinds of writers before every storage call of the check, with and without a real drift, on SQLite and D1, and takes each condition away in turn. #787's model asks the check after its operations too.

#### Implementation notes (phase D, #944)

`CLOUDHAL_DIRTY_SET=on` makes `recordSave` and the new `recordOwn` patch the newest tree (`packages/core-ts/src/store/snapshot-patch.ts`). It is off by default. With it off, a scripted run of 30 writes with their snapshots sent the same 1,084 statements, with the same parameters, as before this phase.

**Why the base is right.** The newest snapshot H is read first. Then one statement reads the marks, the rows without a stamp, the nodes both name (with bodies) and the site's `rev`, so all at one instant T. The batch lands only while H is still the newest, so no snapshot dropped a mark between H and T. Every node that is not as in H's tree is therefore named at T. H's root and each record that is read are checked against their hashes, and each touched bucket against the count in its entry.

**What reads in full instead** (the names are those of `cloudhal_snapshot_reads_total` on `/api/metrics`):

| Name | When |
|---|---|
| `asked` | `createSnapshot`: a person's snapshot, a rollback, operations, the daily check's repair; and a publish through any method, because held nodes stay out of it |
| `head` | no snapshot yet, or `working` is not 1: a release, a publish with held nodes, an unguarded save, an older build's snapshot |
| `whole_site` | a `'*'` stands |
| `too_many` | more than 500 marks and unstamped rows together; their bodies are then not read |
| `older_rev` | a node's `rev` is below the one in H's tree |
| `records` | the root, a record's hash or a bucket's count is wrong |
| `media` | a file that did not change has no media rows in its bucket (an import or an older build, until the backfill) |
| `contended` | the 2 s of A4 are over |

**A missing record is not healed by a full read.** The full read needs H's whole tree for the diff, so the save fails, as it does today, and the marks stay. A missing record that a patch does not touch is copied by name; only the daily check reports it (`unreadable`). With the switch on, such a loss can therefore stay unseen for up to a day, where a full read fails at once.

**Different from the design:**

- `media`, the hash checks and the count are not in A2.
- An operation's snapshots (rename a field, merge terms) read in full, because their callers use the refs.
- The switch does not reach the playground, or the stores that the scheduler and the daily check open for themselves. They take no automatic saves.
- An unknown value counts as off on Cloudflare and Node, and stops the start of the self-host image, as `CLOUDHAL_GC` does.

**Turning it on and off.** Marks, stamps and `working` are written either way, so nothing has to be prepared or cleaned up. Only rows from before migration 0054 differ: with the switch on, each snapshot stamps up to 500 of them. A site of 5,000 such nodes reads in full about ten times, and then patches.

**Cost per save.** One agent, one article, medians of 30 saves, D1's own counts in Miniflare; the write and the snapshot are separate:

| Nodes | Rows read, off | Rows read, on | Rows written, off and on | Statements, off | Statements, on |
|---|---|---|---|---|---|
| 100 | 22 + 281 | 20 + 22 | 4 + 10 | 11 + 8 | 11 + 8 |
| 1,000 | 22 + 1,523 | 20 + 22 | 4 + 10 | 11 + 10 | 11 + 8 |
| 5,000 | 20 + 5,530 | 22 + 22 | 4 + 10 | 11 + 10 | 11 + 8 |

A save reads 42 to 44 rows at every size. That meets point 1 of "Before F" (flat, at most 60; the prototype's was 39). It writes 14 rows, one more than the prototype.

With 20 agents on one site of 1,000 nodes and 10 ms added per call (one run of three rounds), a snapshot read 156 rows on average instead of 1,650, because one snapshot carries several agents' marks. There were no unguarded snapshots, forked parents or repeated history rows. The times in that run (p95 485 ms against 971) come from a busy machine and decide nothing.

**Tests.**

- `dirty-set-model.test.ts` runs #787's model with the switch on, and with it changing at random. After every step each snapshot's tree must equal the tree built from all its refs, and the site at the instant its marks were read. Releases, imports, squash, the sweep, files, deletions and an older build happen in between. CI runs 8 seeds of each; 300 of each passed once, with 10,979 patched snapshots. The same steps with the switch on, off and changing give the same rows.
- Nine deliberate breaks of the patching are each noticed there.
- `dirty-set-mixed.test.ts` interleaves an older build with two marking writers, call by call. The history keeps at most nodes that the older build deleted, and the daily check finds and repairs each. 600 seeds passed once; CI runs 60.
- `snapshot-patch.test.ts` covers every row of the table above.
- With the default turned to on for one local run, 27 existing suites of `core-ts`, `mcp-server` and `api` passed unchanged (SQLite only).

**Left open:** A7's case, an older build that deletes a node and takes no snapshot, is as A7 describes it. No number of this phase is from real D1; A10 has the later run (point 6 of "Before F").

#### Implementation notes (phase E, #945)

**The squash rule** (`squash/rules.ts`, `squash/run.ts`). A snapshot folds only if its `node_history` rows name at most one author and its audit rows at most one run. The rest of the rule follows from §4.4a:

- A snapshot that is kept for this reason ends every open group, as any other kept one does. So a rollback to a folded snapshot never jumps over a shared one.
- A snapshot may hold the changes of one author who is not its taker. It then folds only with other snapshots of that author, within the run if there is one. A3 does not name this case; this choice keeps more history.
- `sys_unknownwriter` counts as an author.
- Snapshots from before 0054 name their taker on every row, so they fold as before.
- The first automatic snapshot after a publish usually also carries the publisher's change of the live pointer. It has two authors, so it stays: about one fold less per publish.
- A8 says nothing about authors, and the code had no rule. Neither contradicts A3.

**A call may name a snapshot late.** A save that finds its change recorded answers with the newest snapshot (A3), however old that is. So the runs of a page are looked for until the snapshot after it, plus 10 minutes, not only 10 minutes after the page.

**What it costs.** No statement more. Reading a page reads the history rows of each snapshot that may fold, once in the snapshot's life. In Miniflare D1, for 499 snapshots, the page's query read:

| Changes in each snapshot | Rows read before | Rows read now |
|---|---|---|
| 1 | 500 | 1,497 |
| 3 | 500 | 2,495 |
| 20 | 500 | 10,978 |

**Authors in a diff** (`diff-authors.ts`, `diffWithAuthors`). `GET …/snapshots/:a/diff/:b` and MCP's `diff_snapshots` answer with `authors`: one `{ id, author, others? }` per node in the diff. It is no contract type, so no schema changed. When a node changed several times between the two snapshots:

- `author` is the last one who changed it: whoever wrote the version `:b` holds, or removed the node.
- `others` is how many other recorded authors changed it in between. It is left out when there were none. It can be too low, never too high: a snapshot keeps one row per node, so of two writers before one snapshot only the last is known.
- `author: null` means not recorded. That is `sys_unknownwriter`. It is also a row that names the snapshot's own taker, where nothing shows that the taker wrote it: in a snapshot with `working` NULL that was live or whose `published` is NULL (an older build, an import, a release).
- When such a snapshot brings an earlier version back, the recorded author of that same version is named.
- A publish with held nodes and an unguarded save write `working = 0` ([#963](https://github.com/cloudhal-dev/cloudhal/issues/963)): no copy of the working copy, but their rows name authors from the marks, so the diff believes them. Older builds ask only for 1. The ones written before that stay NULL.
- `authors` is left out as a whole when `:a` is not an ancestor of `:b`, as before a rollback: nobody made those changes in that direction. It is also left out above 2,000 snapshots between the two.

It reads about two rows for each snapshot in between, plus their history rows, in two statements more than the diff alone.

**Studio.** Compare shows "Last changed by" (or "Removed by") with the author on each row, how many others there were, or "Who changed it was not recorded". Without `authors` one line says that names appear only against an earlier snapshot.

**Tests.** `change-authors.test.ts` runs the squash and diff rules on SQLite and D1. #787's model now has people saving during an agent's session and snapshots named by several runs, and its oracle refuses a fold of either. In both, removing either half of the rule makes a test fail.

**Left open:**

- Snapshots from before 0054, and copies from an import, say "not recorded".

## Amendment (2026-12-29, #967): smaller snapshot manifests

- Status: Proposed. Nothing here is accepted or built.
- For: #906. First numbers: #678.

### M0. Verdict

**Later, not now.** The form below works and is small to build. But it saves cents a month, the site we know best would fill a Free database in about a year without it, and squash, which exists, frees the same bytes for old snapshots. In return, an older build cannot open the new rows, so a rollback can take the public site down.

**Do now instead:** let the daily sweep read only the snapshots since its last pass (M3). It removes the first limit #678 found, changes no stored byte, and is a small PR. That is #968.

**Build it when** one database holds more than **2 GB** of manifests on Paid, or **200 MB** on Free, with squash on wherever it can be. That is a fifth of the size limit on Paid and two fifths on Free:

```sql
SELECT count(tree), sum(length(tree)) FROM snapshots;
```

With squash at `P30D`, that takes about 3,200 snapshots a day on Paid or 320 on Free (computed). A site with many agents gets there sooner than its size suggests, because squash never folds a snapshot with several authors (A3).

**Waiting loses nothing.** The recommended form keeps every snapshot's root, so rows written meanwhile could be converted later without changing any snapshot.

### M1. The problem in numbers

*Measured* means the product's code on workerd's D1 through Miniflare, with D1's own `rows_read` and `rows_written`. **Nothing ran on real D1.** *Computed* means arithmetic on measured values, or trees built in memory without a database. The history has one author, one article per save and four saves in a row per article (assumed).

**Bytes per save.** "Groups" is the recommended form.

| Nodes | Manifest now (computed over 10,000 saves; 1,000 at 100 nodes) | Top list + one group | Database growth per snapshot, now → groups (measured) | For 10,000 saves (computed) |
|---|---|---|---|---|
| 100 | 6.9 KB | 1.4 + 0.5 KB | 9.2 → 4.0 KB | 92 → 40 MB |
| 1,000 | 20.7 KB | 1.4 + 1.3 KB | 22.9 → 5.5 KB | 229 → 55 MB (55 measured) |
| 5,000 | 21.9 KB | 1.4 + 1.4 KB | 27.1 → 9.0 KB | 271 → 90 MB |
| 20,000 | 22.0 KB | 1.4 + 1.4 KB | 35.1 → 15.2 KB | 351 → 152 MB |

- #906's "212 MB to 27 MB" is right for the manifests alone. **The database shrinks about 4 times at 1,000 nodes, not 8:** the header, the bucket, the history row and the indexes stay. At 20,000 nodes it is 2.3 times, because each save also writes a bucket of about 9.5 KB.
- **After a squash the two forms take the same space.** With 948 of 1,001 snapshots folded at 5,000 nodes, the database was 20.8 MB now and 20.7 MB with groups. At 1,000 nodes, with 1,896 of 2,001 folded, it was 9.9 and 11.4 MB, so groups were slightly larger (measured).

**The sweep's scan of every manifest** (measured, except where marked):

| Nodes | Snapshots | Rows read, now | Rows read, groups | SQL time, now → groups |
|---|---|---|---|---|
| 100 | 1,000 | 177,264 | 44,498 | 95 → 40 ms |
| 1,000 | 2,000 | 1,002,750 | 108,086 | 530 → 67 ms |
| 1,000 | 10,000 | 5.0 million (computed) | 536,380 | 2.5 to 3.6 s (#678) → 0.44 s |
| 5,000 | 1,000 | 515,771 | 54,594 | 1,138 → 42 ms |
| 20,000 | 400 | 206,771 | 22,194 | 356 → 19 ms |

Times are from a busy machine and only show the order of size. Rows are exact.

**A save and a cold read** (measured; medians of 20 saves; article write + snapshot):

| | Nodes | Now | Groups |
|---|---|---|---|
| Rows read, `CLOUDHAL_DIRTY_SET` off | 100 / 1,000 / 5,000 / 20,000 | 20 + 276 / 1,526 / 5,530 / 20,530 | 20 + 345 / 1,563 / 5,579 / 20,579 |
| Rows read, on | every size | 20 + 22 | 20 + 71 |
| Rows written, off and on | every size | 4 + 10 | 4 + 12 |
| Statements, off | 100 / the others | 11 + 8 / 11 + 10 | the same |
| Statements, on | every size | 11 + 8 | the same |
| Cold open by the Site Worker: rows for the bucket list | every size | 1 | 49 |
| Cold open: statements, with the header | every size | 2 | 2 |
| Daily check, rows read | 1,000 / 20,000 | 5,303 / 62,321 | 4,601 / 61,649 |

**Limits and prices**, read on 2026-12-29 from Cloudflare's [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) and [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/):

| | Free | Paid |
|---|---|---|
| Database size | 500 MB | 10 GB |
| Queries per Worker invocation (a batch counts as one) | 1,000 | 10,000 by default |
| Rows read | 5 million a day | 25 billion a month, then $0.001 per million |
| Rows written | 100,000 a day | 50 million a month, then $1.00 per million |
| Storage | 5 GB in all | 5 GB, then $0.75 per GB-month |
| Row, string | 2 MB | 2 MB |
| One query | 30 s | 30 s |

What that means at 1,000 nodes, squash off (computed):

| | Now | Groups |
|---|---|---|
| Snapshots until a Free database is full | 21,800 | 91,000 |
| … at 60 a day, the busiest site we have numbers for (#638) | 1 year | 4 years |
| Snapshots until a Paid database is full | 437,000 | 1.8 million |
| Snapshots at which one scan takes Free's 5 million rows | 10,000 | 93,000 |
| Saves a day until Free's rows written are gone | 7,100 | 6,250 |
| 10,000 snapshots, list price | $0.17 a month | $0.04 a month, and $0.02 once for the extra rows |

### M2. The form, when it is built

A snapshot of 64 or more buckets stores a list of 16 groups instead of its manifest. A group is what a sub-manifest is today: a record in `snapshot_buckets`, shared by every snapshot that has the same one.

```text
snapshots.tree            {"buckets":[["0",<hash of the group>,count,bytes,2], … at most 16],"v":"tree/2"}
snapshot_buckets.body     {"buckets":[["00",<hash of the bucket>,count,bytes,1], … at most 16],"v":1}
snapshots.root            SHA-256 of the "tree/1" manifest, as today: NOT of the text in `tree`
```

There is no migration, no new column and no contract change. `tree/2` never leaves the database: `refs.format` stays `tree/1` in the API and in bundles.

**Reading.** One expression in SQL puts the `tree/1` text back together, in the statement that reads the row today, so no reader gets a second trip:

```sql
CASE WHEN substr(s.tree, -9) = '"tree/2"}' THEN (
  SELECT CASE WHEN count(b.hash) = count(*)
    THEN '{"buckets":[' || group_concat(substr(b.body, 13, length(b.body) - 20), ',' ORDER BY g.key) || '],"v":"tree/1"}'
    ELSE 'missing' END                       -- no parser takes it: it must not pass for an empty tree
  FROM json_each(s.tree, '$.buckets') AS g
  LEFT JOIN snapshot_buckets AS b ON b.site_id = s.site_id AND b.hash = json_extract(g.value, '$[1]'))
ELSE s.tree END
```

**Invariants**

1. **The root names the refs, not the storage.** Equal refs have equal roots in both forms. Whatever compares roots, exports trees or names packs by bucket hashes needs no change.
2. **Nothing lies deeper than two levels, and it lies in `snapshots.tree` under `$.buckets` with depth 2.** The sweep, the fold and the daily check walk exactly that, in every version that has them. A third level, or a new column, would be invisible to an older sweep, and **it deletes buckets that are in use**. This was run: with a third level, today's sweep deleted all 247 live buckets of a site of 1,000 nodes.
3. The form depends on the refs alone: 64 or more buckets, none of them split. A site with a split bucket (about a million nodes) keeps `tree/1`; that keeps invariant 2. A patched and a full snapshot still store the same text.
4. A reader gets every group or an error, never a shorter site. The count is in the expression, and the rebuilt text must hash to `root`.
5. A group is written in its snapshot's batch, under the same condition, with `blobs = 1`. Written again, it gets a new `created_at`, as a bucket does, so the sweep's watermark holds.
6. No build writes the form until every build that can come back has a reader for it (M5).

**Why 16 of 16.** Top list and group together are smallest there. At 1,000 nodes they take 3.3 KB as 8 groups of 32, 2.7 KB as 16 of 16, and 3.4 KB as 32 of 8 (computed).

**Why 64.** At 20 nodes the manifest is 1.6 KB and the two parts 1.1 KB before the second row's own cost, so nothing is won. At 50 nodes it is 3.8 against 1.7 KB, and at 100 it is 6.9 against 1.8 KB (computed). 64 buckets are about 75 nodes. The exact number is a choice.

**The price of invariant 1.** Checking the root takes all 16 groups, so a patched save reads 71 rows instead of 22. A root of the short list would need one group, about 45 rows fewer. But the same site would then have two roots, and the contract, bundles and every older reader would have to learn the second one. 49 rows cost $0.00000005.

### M3. The sweep, now, without a new form

The bucket step reads every manifest of a site to judge the records written since its last pass. Nearly all of them are held by snapshots of the same days.

**The change:** first read only the snapshots since the watermark, less the hour the re-check allows today. If they hold every record in the window, and no `bucket` mark stands, move the watermark; the step is done. Otherwise go on as today and read everything.

- **It cannot delete more.** It only moves the watermark, as the idle step of #904 does, and only when each record in the window is proven in use. A record is written with its snapshot's time, so the proof is nearly always there. An import, a backfill or a real orphan leads to the full read.
- **It should be one statement under the lease**, as #904's is.
- **Measured** at 1,000 nodes and 4,000 snapshots, with the last day (580 snapshots) as the window: 291,990 rows instead of 2,012,753, and no record left unproven.
- **Computed** for 60 snapshots a day: about 30,000 rows a day, however long the history. Today that site passes Free's 5 million after about 166 days.
- A day with a fold leaves marks and reads everything that still has a tree, as today.

*Tried and dropped:* reading each manifest once instead of twice (`top AS MATERIALIZED`) counted 1.5 times as many rows, because D1 counts the temporary table too.

### M4. Alternatives

| Option | Saves at 1,000 nodes | Why not |
|---|---|---|
| **Do nothing** | nothing | Right for storage today. Not for the scan, which M3 fixes |
| **Squash more** (exists, opt-in) | 1,896 of 2,001 trees dropped; the growth of about 46 MB fell to 6 MB (measured) | It is the first step for old agent snapshots. It loses their content, leaves the last `after` days whole, and never folds shared, published or named snapshots, so it is no answer for many agents |
| **Store the manifest once, by its hash** | nothing: 10,000 saves gave 10,001 different roots (computed) | Two snapshots share a manifest only when nothing changed between them, as in a publish right after a save. It adds a record per save |
| **Compress the manifest** | 20.7 → 11.3 KB, or 10.1 KB in binary (computed) | Hashes do not compress. SQL could no longer walk it, so the sweep, the fold and the check would move into the Worker. An older sweep stops with `malformed JSON` (run) and frees nothing more |
| **Only the changes since the parent** | most | Invariant 2 of §0: a snapshot is complete on its own |
| **A root of the short list** | 45 rows read less per save | Two roots for one site (M2) |
| **A third level** | about 1 KB more (assumed) | An older sweep deletes buckets in use (invariant 2) |
| **Groups only in snapshots that were never published** | the same | Any snapshot can be published later, and an older build's saves need the newest one anyway |
| **The history object (§7)** | no bytes; $0.20 instead of $0.75 per GB | Another decision. Groups would work there unchanged |

### M5. Who handles what

**Which sites, and when.** With the switch on, each new snapshot of 64 or more buckets, on new and old sites alike. The first one after a `tree/1` snapshot writes all 16 groups (42 rows written instead of 12, once; measured). Smaller sites never change. A site may hold both forms for good, and a diff between them compares refs.

| Part | With both forms |
|---|---|
| A save, switch off | Reads the site as today; writes one group more |
| A patch from the marks | Reads the 16 groups with the newest row, checks the root, replaces the touched buckets and their groups. No statement more. **Its rows (91 with the write) pass the limit of 60 in "Before F"**, still the same at every size |
| A release, a publish with held nodes | The same functions build the tree; the base may have either form |
| An import | Builds each tree from its refs, as today, in the target's own form |
| An export, `push`, `pull`, an archive | Carry `tree/1` with the same root. An older CLI or server on the other end sees no difference |
| The sweep | Unchanged SQL. The pack step reads trees through the expression. The body step reads one row more per group |
| The squash | Unchanged SQL. A fold marks the groups too: 18,456 rows written instead of 12,429 for 1,896 folds, and 0.94 million read instead of 1.75 million (measured) |
| The daily check | Unchanged SQL. A missing group is reported as `unreadable` (measured) |
| The Site Worker's cold read | The bucket list costs 49 rows instead of 1, in the same statement |
| Packs and index packs | Unchanged: their ids come from bucket hashes, so none is written again |

**An older build on the same database.** *Run* means today's code against rows the prototype wrote; *read* means concluded from the code.

| Today's build… | on a site whose newest or live snapshot has groups | How known |
|---|---|---|
| opens the live snapshot (Site Worker) | **fails:** `unknown snapshot tree format tree/2`. Pages that no cache holds cannot be served | The open: run. The effect on pages: read |
| saves | the article is written, its snapshot **fails**. The mark waits, and the next new build recorded it | Run |
| exports, or backs up | **fails**, even when only old snapshots have groups | Export of a mixed site: run. The rest: read |
| reads one node of it, compares, rolls back to it | fails, with the same message | One node: run. The rest: read |
| lists snapshots, runs the daily check | works | The check: run. The list: read |
| **sweeps** | works, and deleted nothing in use: every tree opened afterwards | Run |

It fails loudly on purpose. With the label `tree/1`, today's code would look for bucket `c1`, find only `c`, and answer that the node does not exist.

**Three rules follow:**

1. **The reader ships at least one minor before any writer**, as the body keys did (§4.3a).
2. **The switch** `CLOUDHAL_SNAPSHOT_GROUPS` is off in the release that brings the writer. Off, the next snapshot is `tree/1` again.
3. **To go below the reader's version**, switch off and run `cloudhal snapshots flatten` first. It writes the `tree/1` text back into the rows, in pages, and changes no root. The prototype did it in one statement, and today's build then read and saved as before. Flattening the live, the newest and the named snapshots is enough for the site and for saves; exports need all of them. **It gives the space back:** about 19 KB a snapshot, so it must check the room first. Someone who rolls back in the Cloudflare dashboard skips this step, and that is the main risk of the whole change.

**Migration.** None. Old snapshots stay as they are. Converting them in place would be safe, because the root stays, but it is not part of this.

### M6. Phases

One PR each. Phase 0 stands alone. The others start when M0's condition holds, and not while the dirty set is on trial ("Before F"): two changes to the same rows at once would hide each other's faults.

| Phase | What | Tests |
|---|---|---|
| 0 | The sweep's window (M3) | #787's model: the watermark never passes a record that is not in use; mutants "no hour of allowance" and "marks ignored"; an import, a backfill and a fold in the window; rows with 1,000 and 4,000 snapshots |
| 1 | The reader: the expression in the five reads of `tree`, the root check. No writer | Hand-made `tree/2` rows in every suite that opens a tree, SQLite and D1; a missing and an altered group; the sweep, fold and check SQL of the oldest version still supported, kept as text, over new rows |
| 2 | The writer, switch off, and `flatten` | Patched equals full after every step, with the switch changing at random; the switch among #787's operations; mutants "a group outside the batch", "`blobs` left NULL", "a third level"; an old build beside a new one; exports equal byte for byte in both forms |
| 3 | On by default, at least one minor after phase 1 | Rows of M1 again, 20 agents on one site, and one run on real D1 |

### M7. Questions for the owner

1. **Build the groups now?** *Recommend:* no. Later, on M0's condition.
2. **Build phase 0 now, as its own issue?** *Recommend:* yes. It is the part that helps a real site this year.
3. **Suggest squash to large sites**, for example in the output of `cloudhal deploy` past 5,000 snapshots, and leave it off by default? *Recommend:* yes. It keeps the decision of 2026-12-11 (keep everything), and names the tool that already frees this space.
4. **When it is built: may a rollback below the reader's version need a command first?** *Recommend:* yes, with the reader at least one minor ahead. If the answer is no, do not build it.
5. **When it is built: raise the limit of 60 rows a save to 100?** *Recommend:* yes. The limit is there to keep a save flat, and it stays flat.

### M8. How it was measured, and what was not

- The prototype was the product's own code, bundled twice: once as it is, and once with the form of M2 patched in. Saves, patches, publishes, sweeps, folds and the daily check ran unchanged on both. Long histories were written with the product's own tree and history statements, not through the save path. The prototype is not in the repository.
- Every tree opened again had the root its refs build: 251 of 10,001 before a squash, all 520 left after it and the sweep, and all in the runs with two builds on one database.
- "Now" agrees with the notes of phase D (22 and 1,523 rows at 1,000 nodes) and with #678 (507 rows a snapshot for the scan; 501 here).

**Not measured:** the one statement of M3 (only its reads were); an export of groups from a site with a long history (one with 5 snapshots gave `tree/1` texts with the right roots); real D1, including whether it takes `ORDER BY` inside `group_concat`, as Miniflare's does; several writers at once with groups; sites with media, releases or split buckets in the new form; an import into it. The 60 snapshots a day are one site, and the share of snapshots with several authors on a busy site is unknown. That share decides how much squash can do.

**Found on the way:** the first squash of a long history reads rows that grow faster than its length: 1.8 million for 2,000 snapshots, 5.0 million for 4,000, and 19 million for 10,000 (the last one with groups). From the code, the likely cause is that each fold looks through the folds before it. That is almost four days of Free's rows. #969 has it, and comes before question 3 is acted on.
