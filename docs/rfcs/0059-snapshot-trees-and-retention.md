# RFC-0059: Snapshot trees, lazy bodies and retention

- Status: Draft (2026-12-11). Issue: #646, part of #638 (phases 1–3; phase 0 is #640–#645, merged).
- Author: Halil (Madraka), drafted with Claude · Date: 2026-12-11
- Amends: RFC-0001 (the snapshot's ref list), RFC-0010 / ADR-0024 (render bundles), RFC-0039 (archive format). Closes RFC-0004 §4.5 and open question 9 (retention, deferred there).
- Related:
  - #638, a user's report with benchmarks on the 0.13.0 packages; its §4 constraints and §5 questions are answered in §1–§6 and §"Open questions" here.
  - RFC-0045 (purge budgets), RFC-0058 / ADR-0059 (snapshots per session segment), RFC-0047 (self-host on workerd), RFC-0042 (list values).
- Code read (`origin/main` at `190f4d9d`, 2026-12-11):
  - `packages/core-contracts/schemas/snapshot.schema.json`;
  - `packages/core-ts/src/store/snapshots.ts`, `store/snapshot-rows.ts`, `store.ts:929-1140`, `holds.ts`, `node-history.ts`, `release-apply.ts`, `releases.ts:407-511`, `bundles.ts`, `assets.ts:863-956`, `search.ts:196-312`, `store/search.ts`, `cache-purge.ts`, `references/purge.ts`, `sync.ts`, `sync-bundle.ts`, `sync-checks.ts`, `sync-plan.ts`, `site-delete.ts`;
  - `packages/astro-renderer/src/source.ts`, `resolver.ts`, `runtime-workerd.ts`, `load-budget.ts`, `feeds.ts`, `locales.ts`, `entry-query.ts`;
  - `packages/mcp-server/src/common.ts:430-456`, `content-shared.ts`, `publish-tools.ts`, `live-room-segment.ts`;
  - `packages/api/src/routes/snapshots.ts`, `own.ts`;
  - `packages/cli/src/archive/manifest.ts`, `commands/archive-bundle.ts`, `selfhost/bundle-expiry.ts`;
  - `packages/storage/migrations/0001_init.ts`, `0013_media.ts`, `0021_search.ts`, `0041_node_history.ts`.

## Summary

A snapshot stores the ref list of the whole site (`{id, kind, rev, hash}` for every node) inline in one row. Every agent write copies all N refs, the Site Worker parses every body of the published snapshot before it can answer, and nothing is ever deleted. This RFC keeps what snapshots promise (immutable, content-addressed, pointer-flip publish, instant rollback) and changes their physical form:
1. **Ref trees:** a snapshot points at a manifest of 256 content-addressed buckets keyed by `sha256(nodeId)`; one edit writes one bucket.
2. **Lazy bodies:** the Site Worker loads a per-bucket metadata index and reads bodies by hash when a route needs them; small sites keep today's full load.
3. **Retention:** mark and sweep of unreachable buckets, packs, bodies and media, and an opt-in squash of old agent snapshots that keeps every snapshot's header.

## Motivation

#638 measured the cost on the real 0.13.0 packages. Phase 0 removed most of the per-write CPU (refs-only reads, SQL ancestry, slim MCP outputs, `node_history`, load budgets, self-host bundle expiry). What phase 0 cannot fix:

- **Storage grows with N per write.** A snapshot row is `293 + 140 × N` bytes. Building a site of N nodes with w writes per node writes ≈ `140 × w × N² / 2` bytes. A production site of 161 nodes had 588 snapshots in 10 days, 45% of its D1 database. At 3,000 nodes, building the site passes the 500 MB free D1 database.
- **Hard ceilings.** D1 refuses a row over 2 MB, which is ≈14,200 nodes. Self-host refuses ≈8.4 MB, ≈60,000 nodes.
- **The cold Site Worker reads every body.** At 1,000 long three-locale posts (≈51 MB of bodies) a cold isolate is near the 128 MB limit. Phase 0's budget (64 MB / 50k nodes, #642) turns that into a clear status instead of an OOM, but the site still cannot be served.
  - Every request on a cold isolate starts the full load, not only page renders: health, media and `search.json` reach it through `persistBundle`, `publicSite()` and `nextGate()` (`resolver.ts:211`, `runtime-workerd.ts:187-194,392`).
  - Render bundles are cut by position in the id-sorted list (`bundles.ts:35-36`), so one new node shifts every later shard. No shard is reused across snapshots, and each publish rewrites them all.
- **Nothing is collected.** Snapshots are deleted only with the whole site; `nodes/<hash>.json` is never deleted (`site-delete.ts:9-10`); every blob any snapshot captured stays a media GC root forever (`snapshot_blobs`, one row per snapshot × asset).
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

#### 4.2 Media roots from buckets

`bucket_blobs` holds the media SHA-256s of a bucket's asset refs, written once per new bucket. It replaces `snapshot_blobs` (one row per snapshot × asset): media referenced by any reachable bucket is a root, and media referenced only by squashed history becomes collectable.

#### 4.3 Bodies per site

New bodies are written under `nodes/<siteId>/<hash>.json` so the sweep can delete them without a cross-site reference count; reads try the site key, then the old global key. Old global bodies are never deleted by the sweep; a one-off `cloudhal gc --move-bodies` (budgeted, resumable) copies the reachable ones under the site key.

#### 4.4 Squash (opt-in)

`Site.history.squash` (off by default; `{ after: "P30D" }` when on) folds runs of `agentMutation` snapshots older than `after` within one session segment or run into the last of them:

- The squashed snapshots **keep their header row** with `squashedInto: <id>` and lose their tree. Audit rows (`audit.snapshot_id`), `node_history` and diffs still name them; a rollback to one goes to the snapshot it was folded into, after a confirmation that says so.
- Never squashed: published, labelled, `manual`, `import`, `rollback`, `scheduled` and release snapshots, and any snapshot a pending approval or a release names.
- A squash is a person-only site setting (`site:settings`), never an agent's.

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
- `cloudhal push`/`pull` negotiate the format through the admin API's features answer.

### 6. Migration of stored rows

Phase 1b ships a migration that adds the tables and columns, and a **backfill job** (admin Worker cron, `cloudhal studio` start, self-host job; budgeted at `BACKFILL_ROWS` per run, resumable by `root IS NULL`):

1. For each snapshot without a `root`, oldest first: parse `nodes`, build the tree (reusing the previous snapshot's buckets, so the backfill writes O(changed buckets) per row), fill the promoted metadata columns, write the header back without `nodes`.
2. Readers handle both shapes during the backfill (`root IS NULL` → inline `nodes`).
3. When a site has no row left without `root`, its `features` answer says `snapshots: "tree/1"`.

`bytes` for old refs comes from the body length; the backfill reads each distinct hash once per site (bounded by the store's existing body reads), and caches lengths in a temporary table.

### 7. Limits

| Constant | Value | Why |
|---|---|---|
| `BUCKET_COUNT` | 256 | one byte of `sha256(nodeId)` |
| `BUCKET_MAX_REFS` | 4,096 | ≈600 KB, well under D1's 2 MB; split to the second level above it |
| `LAZY_BODY_BYTES` | 8 MB of loaded bodies | today's full load stays where it costs ≤ ≈20 ms |
| `BODY_CACHE_BYTES` | 16 MB per isolate | an eighth of the 128 MB isolate |
| `GC_GRACE` | 24 h | as for media |
| `BACKFILL_ROWS`, `GC_MAX_OBJECTS` | 500, 5,000 per run (starting values) | sized for the free plan's per-invocation query and CPU limits; measured and tuned in 1b and 3a |

### 8. Rollout

| Phase | What | Contract change |
|---|---|---|
| 1a | `SnapshotRefs` over today's inline lists; every caller moved to the cheapest method; metadata columns | none |
| 1b | `snapshot_buckets`, tree writes for every writer, `node_history` for release apply and import, backfill | none (storage only; reads materialise v1) |
| 1c | Snapshot v2, `/refs`, archives `@2`, `revert_node` | Snapshot `schemaVersion` 2; site-bundle/archive `@2` |
| 2a | Render packs per bucket | none |
| 2b | Index packs, lazy bodies, hash-keyed body cache, no load for health/media/`search.json` | none |
| 3a | Mark and sweep, `bucket_blobs`, site-keyed bodies | none |
| 3b | Opt-in squash | `Site.history` (additive, optional) |

- 1a and 1b can ship in one minor; 1c starts the one-minor window for v1 responses and `@1` export.
- 2 and 3 are independent once 1b lands.
- Each phase has its own issue under #646 and an ADR for the decisions it carries (bucketing and storage in 1b, the contract in 1c, lazy bodies in 2b, retention in 3a).

**Success criteria** (#638 §6, measured with #638's harness on the same machine and on workerd):

| Metric | 0.13.0 | Target |
|---|---|---|
| Bytes written per agent write at N = 30k | 4.1 MB (refused) | ≤ 64 KB |
| D1 rows read with bodies per agent write | N (0.13) / changed only (phase 0) | changed only |
| Cold Site Worker heap at 10k posts | refused | ≤ 32 MB |
| Snapshot storage after 10k writes at N = 3k | ≈4 GB | ≤ 200 MB |
| Free-plan admin Worker in a 500-write import | 1102s seen at 158 writes | none |

## Alternatives considered

| Option | Pros | Cons | Why not |
|---|---|---|---|
| Parent-relative deltas (store only changes) | smallest writes | scheduled, publish-with-holds and rollback snapshots are not based on their parent; reads replay chains; one bad delta corrupts every later state | invariant 2 |
| Compress the inline list (gzip `nodes`) | no contract change | still O(N) per write; the 2 MB ceiling moves ≈5×; still parsed whole | defers the wall |
| Prolly tree / HAMT with content-defined boundaries | balanced at any size | more code, harder to reason about and to debug by hand; no gain below a million nodes | fixed 256 with a second level covers the range |
| Buckets in R2 | cheaper storage | not in the snapshot's batch (orphans or dangling roots), an extra GET on every read | D1 keeps the batch atomic and buckets are small |
| Keep position bundles, add an index | smaller change | shards still shift on every insert and are rewritten on every publish | packs per bucket are reused |
| Snapshot only on publish | far fewer rows | loses per-write undo and agent provenance (RFC-0001) | not the product |
| Delete old snapshots by age | simple | breaks audit links and rollback targets silently | squash keeps headers |

## Compatibility & migration

- **Schemas:** Snapshot `schemaVersion` 2 (§5.1) with both versions' fixtures; `Site.history` additive in 3b. Site bundle and archive `@2`, readers keep `@1`.
- **Storage:** new tables and columns in 1b and 3a; the backfill (§6) is resumable and budgeted; readers accept both row shapes until it is done. `snapshot_blobs` stays readable until 3a's backfill has written `bucket_blobs`, then is dropped in the next minor.
- **API:** v1 snapshot responses for one minor behind `?include=nodes` and `export --format @1`; MCP outputs already omit nodes.
- **Self-host:** the same migrations and jobs; the bundle sweep (#643) is replaced by the object sweep in 3a.
- **Rollback of the rollout:** 1a and 2 are pure refactors behind interfaces. In 1b, the header keeps every field but `nodes`, and `nodes(id)` rebuilds the list from the tree, so a release that still expects inline lists can be served by a one-off "materialise" job (kept in the CLI until 1c ships).

## Security & policy impact

- No new scopes. `revert_node` needs the same scope as editing the node; squash and GC settings are person-only `site:settings`.
- Tree objects, packs and bodies stay site-scoped; the Site Worker still reads only published objects and one pointer (invariant 1).
- GC is the new risk: it deletes bytes. It only deletes what no root reaches after a 24 h grace, with a two-step `deleting` state and leases, and takedowns (`purgeBlob`) keep their own path. The sweep's roots include pending approvals and pinned releases, so nothing a person is about to approve disappears.
- Squash never touches snapshots named by approvals, releases or labels, and keeps every header, so the audit trail stays complete.

## Open questions

1. **Bucket fan-out:** fixed 256 with a second level on overflow, or a content-defined tree? *Recommend:* fixed 256 (§1.1).
2. **Where buckets live:** D1 or R2? *Recommend:* D1, in the snapshot's batch (§1.2).
3. **Contract shape:** Snapshot v2 with `refs` and a one-minor window, or keep v1 and add `refs` as optional beside a required `nodes`? *Recommend:* v2. Keeping `nodes` required keeps every list response O(N).
4. **Index contents:** the field list in §3, list-field values from RFC-0042, and refusing a `where`/`orderBy` on a field the index lacks? *Recommend:* §3's list; a query on a field outside it reads bodies within `BODY_CACHE_BYTES` and reports `needsPerson: index_field_missing` past it.
5. **Lazy threshold:** bytes, nodes or plan-aware? *Recommend:* bytes from the manifest (8 MB), one constant on every plan.
6. **Retention default:** keep everything, or squash agent snapshots after 30 days? *Recommend:* keep everything; squash is opt-in per site.
7. **Old global bodies:** move them under site keys, or leave them forever? *Recommend:* leave them; offer `cloudhal gc --move-bodies`.
8. **`stateHash` as a working-tree root:** now or later? *Recommend:* later, in its own RFC; approvals do not depend on snapshots today.

## Checks

**Done (2026-12-11, on `190f4d9d`, not committed):** the §5.1 schema was written and run through the toolchain.
- `pnpm gen` in `packages/core-contracts` succeeded: 28 TypeScript modules, the validators and 28 Rust modules.
- TypeScript: `export type Snapshot = SnapshotV1 | SnapshotV2`, with `schemaVersion: 1` and `nodes: NodeRef[]`, and `schemaVersion: 2` and `refs: RefTree`.
- Rust: `#[serde(untagged, deny_unknown_fields)] pub enum Snapshot` with the two struct variants. `cargo test -p cloudhal-schema` passed (27 fixture tests).
- The precompiled validator accepted the 5 valid v1 fixtures and refused the 3 invalid ones. It accepted a v2 document, and refused a v2 document that also had `nodes` and a v1 document that also had `refs`.
- Without the `$defs` move in §5.1, typify duplicates `Reason` and `Label` per variant.

**Before phase 1b:** #638's harness extended with a tree writer, to confirm the §1.3 and §3 tables on Node and on workerd.
