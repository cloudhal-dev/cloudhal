# ADR-0060: Snapshot trees: 256 content-addressed buckets per snapshot, render packs and lazy entry bodies, mark-and-sweep retention, a history Durable Object per site

- Status: Accepted (2026-12-11, with RFC-0059 and every open question's recommended answer).
- Date: 2026-12-11
- Amendment (2026-12-12, [#674](https://github.com/cloudhal-dev/cloudhal/issues/674)): render packs are pack groups sized by the site, read through a per-isolate cache (below).
- Amendment (2026-12-12, [#763](https://github.com/cloudhal-dev/cloudhal/issues/763)): `bucket_blobs` carries `asset_id`; `snapshot_blobs` stays written until 3a-E (below).
- Amendment (2026-12-12, [#767](https://github.com/cloudhal-dev/cloudhal/issues/767)): the retention sweep's pack roots, bucket watermark, body quarantine and writer guard (below).
- Amendment (2026-12-12, [#769](https://github.com/cloudhal-dev/cloudhal/issues/769)): 3a-E stops writing and reading `snapshot_blobs`, and [#792](https://github.com/cloudhal-dev/cloudhal/issues/792) drops the table a minor later; media GC skips a site whose roots are incomplete; `CLOUDHAL_GC` defaults to `on` for buckets and media, bodies stay `report` until [#787](https://github.com/cloudhal-dev/cloudhal/issues/787) (below).
- Amendment (2026-12-13, [#766](https://github.com/cloudhal-dev/cloudhal/issues/766)): node bodies are written under the site key; `cloudhal gc --move-bodies` (below).
- Amendment (2026-12-14, [#792](https://github.com/cloudhal-dev/cloudhal/issues/792)): migration `0050_drop_snapshot_blobs` drops `snapshot_blobs` in the minor after 0.18.0; rolling back below 0.18.0 is then unsupported.
- Amendment (2026-12-14, [#840](https://github.com/cloudhal-dev/cloudhal/issues/840)): every release item holds its target and base bodies until the release is pruned, and an import that ran past a third of the quarantine checks its held bodies again before its first batch (below).
- Amendment (2026-12-28, [#876](https://github.com/cloudhal-dev/cloudhal/issues/876)): the writer guard ends with the quarantine, measured from the writer's start and the delete's own time (below).
- Amendment (2026-12-28, [#905](https://github.com/cloudhal-dev/cloudhal/issues/905)): a snapshot is patched from the nodes marked in `site_dirty` and lands only on the newest snapshot; design and phases in RFC-0059's last section. One snapshot may carry several authors' changes, each credited to its author; the squash never folds such a snapshot, and a diff names each change's author ([#945](https://github.com/cloudhal-dev/cloudhal/issues/945)). After 2 s of contention a save may take an unguarded snapshot, counted, which the next one corrects. A deletion by a rolled-back build may be missing from the history for up to a day. The patching is behind `CLOUDHAL_DIRTY_SET`, off, until the conditions of A10 are met; landing only on the newest snapshot ([#942](https://github.com/cloudhal-dev/cloudhal/issues/942)) is not behind a switch. Saves that lose take turns through a one-second recorder row (`snapshot_recorder`, A4's fallback); it saves work, and the condition in the batch alone keeps the history right.
- Related:
  - [RFC-0059](../rfcs/0059-snapshot-trees-and-retention.md) (this decision's design); #646, #638 (the report and its phase 0, #640–#645).
  - Amends ADR-0024 (render bundles become packs keyed by bucket) and ADR-0041 (archive format `@2`); closes RFC-0004 §4.5 (retention).
  - ADR-0002 (batch-only storage), ADR-0012 (pointer-flip publishing), ADR-0020 (media GC), ADR-0038 (`do-sqlite`), ADR-0059 (snapshots per session segment).
- Sources:
  - The code at `origin/main` `190f4d9d`, as listed under RFC-0059's "Code read".
  - The Snapshot v2 schema run through `pnpm gen`, the precompiled validators and `cargo test -p cloudhal-schema` on a scratch tree (RFC-0059 §"Checks").
  - Cloudflare (checked 2026-12-11): [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) (one query at a time, 10 GB, 2 MB values, Time Travel per database); [Durable Objects limits](https://developers.cloudflare.com/durable-objects/platform/limits/) (10 GB per object on Paid, 1 GB on Free, 8 MB values, 1,000 requests a second); [SQLite storage API](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/) (30-day point-in-time recovery); [Durable Object facets](https://developers.cloudflare.com/dynamic-workers/usage/durable-object-facets/).

## Context

A snapshot stores every node's ref inline in one row. A site of N nodes therefore:
- writes 140 × N bytes per agent write;
- hits D1's 2 MB row limit at about 14,200 nodes;
- makes the cold Site Worker parse every body;
- never deletes anything.

Phase 0 (#640–#645) removed most of the CPU cost of a write, but not these limits. On top of that, every site of a deployment shares one D1 database.

## Decision

1. **Invariants.**
   - The Site Worker reads only published, immutable, content-addressed objects and one pointer.
   - Every snapshot is complete on its own: there are no deltas, and `parentId` is history, not the content base.
   - Publish and rollback stay pointer flips.
   - Nothing reachable from a retained snapshot, a pinned release, a pending approval, the working copy or an upload lease is collected.
2. **Ref trees.**
   - A snapshot's refs are 256 buckets keyed by the first byte of `sha256(nodeId)`. Each bucket is the canonical JSON of `[id, kind, rev, hash, bytes]` rows sorted by id, and its hash is the SHA-256 of that text.
   - A bucket over 4,096 refs splits into a second level.
   - The manifest of non-empty buckets is stored inline in the snapshot row; the snapshot's root is the manifest's hash.
   - In phases 1–3, buckets live in D1 (`snapshot_buckets`, `INSERT OR IGNORE`), in the snapshot's batch.
   - Every writer, release apply and import included, writes only changed buckets and `node_history`.
   - Readers use `SnapshotRefs` (`header`, `ref`, `diff`, `refs`, `nodes`). Metadata used in queries gets indexed columns.
3. **Contract.**
   - Snapshot `schemaVersion` 2 is a `oneOf` on `schemaVersion`: v1 keeps `nodes`, v2 has `refs: { format: "tree/1", root, count, bytes }` and `squashedInto`.
   - `snapshotV1ToV2` is the first forward migration.
   - The site bundle and archive move to `@2`; readers keep `@1`.
   - v1 responses are served for one minor behind `?include=nodes`.
4. **Rendering.**
   - Render bundles become packs keyed by bucket hash, reused across snapshots.
   - Above 8 MB of loaded bodies, the Site Worker loads per-bucket index packs of slim entry records and reads entry bodies by hash. Those reads go through a 16 MB per-isolate LRU and, on Cloudflare, the Cache API.
   - Health, media and `search.json` trigger no load.
5. **Retention.**
   - A budgeted mark and sweep, with a 24 h grace, leases and two-step deletes, collects buckets, packs, site-keyed bodies and media.
   - `bucket_blobs` replaces `snapshot_blobs`.
   - Squash is opt-in per site (`Site.history.squash`, person-only), only for `agentMutation` snapshots, and keeps every header.
6. **History object (phase 4).** On Cloudflare and self-host, a SQLite-backed Durable Object per site (`SiteHistory`, `idFromName(siteId)`) holds that site's history:
   - **What it holds:** headers, buckets, `node_history`, `bucket_blobs` and the sweep's marks.
   - **What stays outside:** the working copy and the published pointer stay in D1; bodies and packs stay in R2.
   - **Writes:** it serializes the site's snapshot writes and records them from a dirty set (`site_dirty`, written in the node writers' batches; rows are deleted guarded on their hash). A weekly reconcile heals any drift.
   - **Jobs:** the backfill, the sweep and squash run on its alarm.
   - **Binding:** only the admin side is bound to it; the Site Worker is not.
   - **Moving a site:** sites move one at a time behind `history: "object"`, and D1 stays authoritative until that flag flips.
   - **Node:** history stays in the SQLite file.
7. **Facets are not used for history.**

## Alternatives considered

| Alternative | Pros | Cons | Why not |
|---|---|---|---|
| Parent-relative deltas | smallest writes | scheduled, publish-with-holds and rollback snapshots are not based on their parent; replay chains | invariant: complete snapshots |
| Compressed inline list | no contract change | still O(N) per write and parsed whole | moves the wall about 5× |
| Prolly tree / HAMT | balanced at any size | more code, harder to debug; no gain below a million nodes | fixed 256 plus a second level suffices |
| Buckets in R2 | cheaper bytes | outside the snapshot's batch; an extra GET per read | D1 now, the site's object in phase 4 |
| The whole site store in a Durable Object per site now | one object per site | moves auth, FTS5 search, comments, cross-site lists | history first; the rest needs its own RFC |
| Facets for history | a database per child | need the Worker Loader; share the parent's storage; for dynamic code | a plain class per site is simpler |
| Deleting old snapshots by age | simple | breaks audit links and rollback targets | squash keeps headers |

## Consequences

- **Positive:**
  - Bytes per agent write no longer grow with N: about 40 KB at 30k nodes, where today's 4.1 MB is refused.
  - No row ceiling below a million nodes.
  - Large sites render cold on about 1.2 MB of index per 1,000 posts.
  - Storage is collected.
  - Per-entry history and `revert_node` become cheap.
  - With phase 4:
    - snapshot writes cost O(changed);
    - each site has its own order, jobs, 10 GB and 30-day recovery.
- **Negative:**
  - A first `schemaVersion` 2, with a one-minor window for v1 responses and `@1` export.
  - About 35 readers move to `SnapshotRefs`.
  - A backfill on every installation.
  - Phase 4 adds one call to the object per snapshot write and a second price list.
- **Risks:**
  - The sweep deletes bytes. Grace, leases, roots (approvals and releases included) and, in phase 4, point-in-time recovery guard it.
  - The dirty set can drift from the working copy. The reconcile heals it.
  - Phase 4's costs are unmeasured. #638's harness on workerd gates it.

### Amendment (2026-12-12, #674): pack groups sized by the site, a per-isolate pack cache
Phase 2a's gate (#674) measured one pack per leaf bucket on workerd: a cold load went from 1 read to 115 at 161 nodes (1 round of six reads to 20), and from 12 to 256 at 3,000 nodes (2 rounds to 43). A render after an edit read every pack again. The PM decided:

1. **Pack groups replace one pack per bucket.** A pack holds a fixed key range of leaf buckets.
   - G, the number of groups, is a power of two in 1…256: `clamp(nextPow2(ceil(bytes / TARGET)), 1, 256)`, where `bytes` is the tree's total body bytes (the manifest's `bytes`, so no body is read).
   - A bucket's group is the top log2(G) bits of its key's first byte.
   - A pack's id is the SHA-256 of its group's leaf hashes in key order. Packs stay content-addressed: every snapshot holding the same leaves in a group shares the pack.
   - The pack is `packs/<siteId>/<packId>.json`, format `v: 2`: the id, the leaf hashes, the kinds, the refs and the bodies.
   - Code: `packages/core-ts/src/packs-layout.ts`, `packs.ts` and `packs-snapshot.ts`.
2. **TARGET is 512 KiB** (`PACK_TARGET_BYTES`). It was measured against 256 KiB on workerd, with each measurement run once (#674):
   - **Cold rounds.** 512 KiB gives 1 round at 161 nodes (G = 1), 3 at 3,000 (G = 16) and 11 at 10,000 (G = 64). 256 KiB gives 1, 6 and 22. Bundles take 1, 2 and 7.
   - **Write bytes.** A publish after one edit writes 358 KB, 881 KB and 777 KB with 512 KiB, and 357 KB, 374 KB and 383 KB with 256 KiB. Bundles write 342 KB, 6.6 MB and 22 MB.
   - **The choice.** 512 KiB keeps a 3,000-node site within 1.5× of the bundles' rounds. 256 KiB would halve the write but double the reads, and the reads are what a visitor waits for.
3. **Hysteresis.** G changes only when the bytes leave [0.5×, 2×] of the size G was picked at. A new G writes every group, then moves the pointer.
   - G and the size it was picked at live in `packs/<siteId>/groups.json`. A reader fetches it beside its D1 read of the tree, so it costs no round of its own.
   - Without a pointer, G follows the bytes. A rollback reads under the current G, and a group it lacks is read node by node and written back.
4. **A per-isolate LRU of packs keyed by pack id, at most 16 MiB** (`PACK_CACHE_BYTES`, `packs-cache.ts`). It holds the raw bytes, never parsed bodies:
   - each load parses its own copy, so no object is shared between two snapshots' views;
   - the cap is the heap the cache holds, half of RFC-0059's 32 MB cold heap at 10k posts;
   - cached packs count against the load budget like fetched ones.

   With the cache, a render after one edit fetches only the changed groups: 881 KB instead of 6.8 MB at 3,000 nodes. At 10,000 nodes (22 MB of bodies) the cache cannot hold the site and a render reads every pack again; that is phase 2b's case (above 8 MB of loaded bodies).
5. **The site node stays in packs.**
   - The renderer must show the snapshot's own site: a rollback or a scheduled snapshot shows its site settings, not the working copy's. And the Site Worker never reads working-copy tables (RFC-0059 invariant 1).
   - Taking the site node out of a pack's id would need the site bucket's refs on every read.
   - So every publish also writes the site node's group, because the site node's `publishedSnapshotId` moves. #674's criterion reads "a publish after a one-node edit writes only the changed groups (the edited node's and the site node's)": one group when both share it, as at G = 1.

### Amendment (2026-12-12, #675): index packs, entry bodies by hash, one shared cache
Phase 2b (#675) serves a site whose loaded bodies pass 8 MB without loading them. At 10,000 nodes the render packs hold 21 MB, more than the isolate's cache, so 2a read every pack again after an edit (22.7 MB). The PM decided:

1. **The lazy threshold is 8 MB of loaded bodies** (`LAZY_BODY_BYTES`, the tree's leaf bytes of the kinds a load reads; no body is read to decide it). Below it, a source loads the render packs as in 2a. Above it, it loads the index packs and reads entry bodies by hash. `CLOUDHAL_LAZY_BODIES=always` forces lazy mode on the Site Worker and in `cloudhal dev`.
2. **Index packs are grouped like render packs, with their own count Gᵢ.**
   - Pack `index/<siteId>/<packId>.json`, format `v: 1`, the same id rule as a render pack (the SHA-256 of the group's leaf hashes), so a group no edit touched is shared between snapshots.
   - It holds the small kinds (site, pages, menus, assets, taxonomies, terms and the rest a load reads) in full and every entry as a record.
   - Gᵢ is picked by 2a's rule from `indexBytes(leaves)`, Σ min(leaf bytes, count × 512), so it is known without reading a body. Gᵢ and the size it was picked at live in `groups.json` as `index: {g, bytes}` beside G, with the same hysteresis.
   - A publish writes the index groups that changed once the site's bodies pass 6 MB (`INDEX_WRITE_BYTES`, ¾ of the threshold), so a site crossing the threshold already has its index. A missing or corrupt index pack counts as missing: the reader rebuilds it from the render packs under it (node by node only when those are missing too) and writes it back after the load, with the pointer's `index` cut when it has none.
   - Code: `packages/core-ts/src/packs-index.ts`, `packs-index-snapshot.ts`.
3. **The record rule** (`entry-record.ts`). RFC-0059 §3's fields are always kept, whatever their size: `INDEX_FIELDS` is a constant and never depends on site settings. Any other value is kept when its JSON is at most 200 bytes, else named in `omitted` (`fields.<key>` for a field). A record past about 4 KiB drops its largest values outside §3's list first and names them too. The body is `{format, value: ""}`; the record carries the reading minutes (counted from the source at write time) and the body's asset refs, so cards and the asset gates read no body.
4. **Bodies by hash.** An entry page, a feed (at most 50 entries) and a query on a field a record left out read `nodes/<hash>.json`. The order is the isolate's cache, then the edge Cache API (a single body only, at most 2 Cache API calls a request: Workers allow 50), then R2. A query reads at most 200 bodies or 16 MiB a request; past either it answers `needsPerson: "index_field_missing"` (`IndexFieldMissingError`).
5. **One 16 MiB LRU per isolate** holds render packs, index packs and bodies (`packs-cache.ts`). Bodies are evicted before packs, since a body is one read and a pack is many.
6. **Opening a source reads the snapshot's header and its leaves** (`snapshotRefs.header`, `snapshotRefs.leaves`), never the whole snapshot. Resolving a request reads the header only, so health loads nothing, and `search.json` and the locale links read the site node alone (`siteOnly`).

The gate, on workerd with local D1 and R2, each measurement once (`bench/lazy-cold.test.ts`, numbers on #675):
- **Cold heap at 10,000 nodes: 13.1 MB** over health's (limit 32 MB), with 6.7 MB of it in the cache.
- **A render after one edit at 10,000 nodes reads 0.87 MB** (2a: 22.7 MB): two index groups, then the edited entry's body.
- **Endpoints:** health reads no blob; `search.json` one body; media the index only; features nothing.
- **A cold page at 10,000 nodes:** 17 reads in 3 rounds (the pointer and Gᵢ = 16 index packs, 6.9 MB). An entry page adds one body. RSS adds 50 bodies (11 rounds).
- **30,000 nodes over 3 locales (63 MB of bodies), measured past the gate:** the index is 20 MB (about 690 bytes an entry, Gᵢ = 32), more than the cache. A cold page reads it in 6 rounds and leaves a heap of 40.2 MB over health's; a render after one edit reads 17 MB of index again. Sites that size need a smaller record or an index read in parts, a later phase's work.
- **Cost of the split open:** a cold page makes 2 D1 calls in all, in sequence: the header when the request resolves, then the leaves when the source loads, with the pointer read beside them. The bench shows no cost worth a combined read, so `headerWithLeaves` is not added.

### Amendment (2026-12-12, #762): index scopes per locale
2b's index outgrew the isolate's 16 MiB cache at 30,000 nodes over 3 locales: 20 MB of index and a 40.2 MB cold heap (#675). A page renders one locale. The PM approved approach (a) on #762, with three conditions: `routes` is read by group, never whole; the translated site with expiry rules is asserted at ≤ 32 MB cold; and a single-locale site past about 25k entries stays out of scope.

1. **Scopes.** Index packs are cut into `base`, `routes` and one scope per entry locale (`packages/core-ts/src/index-scopes*.ts`).
   - `base` holds the small kinds in full (site, pages, menus, assets, taxonomies, terms, redirects).
   - `routes` holds one row per entry (id, locale, collection, slug, status, translation group, availability, asset refs, gate instants). Rows are grouped by their id's key. Each translation group with two members or more is stored again, with its members' rows, in its group id's group, so alternates are one read.
   - A locale scope holds that locale's records, unchanged (no §3 field touched).
   - Each scope has its own group count in `groups.json` (`index.base`, `index.routes`, `index.locales.<locale>`), beside 2b's `index: {g, bytes}` and with its hysteresis. The writer sizes them.
2. **Ids, and the root instead of sub-hashes.** Every scope pack is `v: 2` under `index/`, and its id is the SHA-256 of `index/2`, its scope and its items, so a group no edit touched keeps its id. The plan's per-leaf sub-hashes in `base` were replaced by a root pack per snapshot. Its id is the SHA-256 of `index/2`, `root` and every leaf hash, so a reader computes it from the leaves and reads it beside `base`. The root names each scope's pack ids by group, the snapshot's next gate instants (at most 4,096, then `more`) and its asset gates. One edit writes `base`, the root and one group of the edited entry's locale. `routes` changes only when a row changes. A pointer without `locales` still reads `v: 1`. No migration: the next publish past 6 MB writes the scopes.
3. **Reads.** A source loads `base` and the root, then the request's locale.
   - Media and `nextGate` read the root, never a locale.
   - `routes` is read by group, for hreflang alternates, entries by id and a menu's links into another locale.
   - The sitemap and reference conversions read every locale.
4. **Derived gates are written, not read (fix B).** The writer computes every entry's derived gate (RFC-0042 §3), a translation's from its original's date. It stores the gate's effective dates beside the record in the entry's locale pack (`gates`), so a record is self-contained for gating: a view takes the gate with no other read, and never needs its original's dates or a `routes` row. In `routes`, each translation group's block (in its group id's group) holds every member's gate itself. A translation's own row stores `0` when its gate is its published original's: "derived, not own", read only by the writer's diff, never by a reader. That row also leaves out the instants its original's row holds (`EntryRoute.shared`), and the root's gate list stays their union. A page never builds its originals' locale.
   - Deviation from the approved B: the approved B had a translation read its gate from its group's `routes` group. A de list needs every de entry's gate, so that read would touch every `routes` group, which condition 1 forbids. The gate travels with the record instead.
5. **A `links` scope (fix C).** It is written only for a site with more than one locale (`index-scopes-links.ts`). It holds one row per published default-locale entry, keyed by its path: the path, id, translation group, gates, and its versions in the other locales with their paths and gates.
   - Rows are grouped by the SHA-256 of the normalized default-locale path, the key the localizer has at lookup time. Groups aim at 16 KB (`LINKS_TARGET_BYTES`, up to 256 groups), not a render pack's 512 KB, because a page looks up about ten paths: at 30k × 3 with 8 large groups, a de page parsed 7 of them and pushed its own view out of the cache. `linkLocalizer` rewrites the hrefs of rendered HTML, so it sees paths, never ids.
   - `linkLocalizer` gains `prepare(paths)`. The locale middleware and the search route await it with the paths a response links to (`localizeLinksAsync`). Only paths that `entryAt` reads as an entry's are looked up, and only their groups are read.
   - Pages, archives and terms still come from `base`.
6. **Memory (fix A).** A locale's parsed view, and each parsed `routes`, `links` and locale pack read alone, is an entry of the isolate's one 16 MiB cache (`view:<snapshot>:<locale>`, `parsed:<pack>`), and nothing else keeps it past the request. The resolver hands each request its own source (`at(now)`), whose per-request memos (`#views`, `#full`) go with it. A heap snapshot of workerd after serving all three locales of a translated site with 5k nodes found every view, slice and record reachable only through the cache, as `packCache.#packs → {value} → LocaleView → slices/entries`. Records share the short values they repeat (site id, author, term ids, collection, locale, status; `record-intern.ts`): parsed, each record had its own copy. Each is counted at its estimated heap size (`heap-size.ts`: V8's compressed-pointer sizes of strings, arrays, objects and maps; a view from a sample of one record in eight, at least 64, scaled up). Raw locale packs are not cached beside it. A new snapshot's view is rebuilt from the previous view's packs, reading only those it does not share (`scoped-slices.ts`).
7. **Sweep roots.** The root pack names the site and every pack of `base`, `routes`, `links` and each locale. RFC-0059 3a's sweep (#767) keeps a scoped snapshot's packs through `packsNamedBy(rootPack)` (core-ts `index-scopes.ts`), which returns their keys, and keeps the root itself by the id it computes from the leaves.

The gate ran on workerd with local D1 and R2, on phase 2's seeds, each measurement once (`bench/lazy-cold.test.ts`). The PM approved two changes to the method:
- **Heap from heap snapshots.** The asserted heap is a heap snapshot's live bytes over health's, taken the same way (`HeapProfiler.takeHeapSnapshot` runs a full collection; `bench/heap-snapshot.ts` reads the totals and the file is deleted). After all three locales, the snapshot is also checked for views, slices, records or parsed `links`/`routes`/locale packs reachable other than through `PackCache`. The inspector's `getHeapUsage` is still asserted, against a loose 64 MB ceiling after all three locales.
- **The publish runs outside the Site Worker's isolate**, in another runtime over the same D1 and R2, as the admin Worker publishes. A publish in the same isolate is reported only.

The numbers are on #762. The cache column is what the cache counted after the same step.

| run | live heap over health (cache) | ≤ cache + 8 MB, all three | `getHeapUsage`, all three (≤ 64 MB) | held outside the cache | warm bytes (same isolate, reported) | reads |
|---|---|---|---|---|---|---|
| 10k × 1 | page 7.06 MB (8.87) | n/a | page 14.60 MB | nothing | 0.44 MB (0.44) | 19 in 3 rounds |
| 30k × 3 | en 7.08, de 7.14, fr 7.08, all three 7.67 (9.48) | pass | 34.26 MB | nothing | 0.45 MB (0.45) | de/fr page: `links` 10 of 64, `routes` 0 |
| 30k × 3, translated, expiry rules | en 7.89, de 9.65, fr 9.60, all three 10.51 (12.53) | pass | 31.52 MB | nothing | 0.48 MB (7.20) | de/fr page: `links` 10 of 256, `routes` 0; de/fr entry: 1 `routes`, 1 `links` |
| 30k × 1 (report only) | page 0.80 MB (0.02) | n/a | page 33.10 MB | nothing | 40.26 MB (40.26) | 35 in 6 rounds |

Every asserted line passes. The live heap stays within what the cache counts, and the cache's estimate is the higher of the two. The inspector's reading also counts garbage that one collection leaves: 34.26 MB on the plain 30k × 3 run, after the cache evicted en's and de's views.

Consequences:
- One locale past about 25k entries exceeds the 16 MiB cache; see #762. At 30k × 1 the view is larger than the cache and is never kept: a cold page holds little after it (0.80 MB live, 33.10 MB by `getHeapUsage`), and every render reads the whole locale again (40.26 MB after an edit).
- A publish served by the Site Worker's own isolate would evict live views. At 30k × 3 with expiry rules it costs the next render 7.20 MB instead of 0.48 MB. Nothing in production does this: the admin Worker publishes, and `cloudhal dev` runs on Node, outside this budget.
- At 30k × 3 with expiry rules, the cold heap is within budget but with little headroom by the inspector's reading: 31.68 MB in the previous run and 31.52 MB by `getHeapUsage` in this one (10.51 MB live). The next record field added to locale packs must be measured against it.
- A scoped snapshot's root pack is a sweep root that names the packs to keep (`packsNamedBy`).
- A cold page makes two more reads than 2b (19 against 17), in the same 3 rounds. Accepted.
- Write fan-out: when an original's dates change, one `routes` group is rewritten (its group id's, which holds its row and its translation group's block), plus each translation's locale group, since their stored gates changed.

### Amendment (2026-12-12, #763): `bucket_blobs` carries `asset_id`
Phase 3a-A (#763) adds `bucket_blobs` (migration `0046_bucket_blobs`) with one column beyond RFC-0059 §1.2's `site_id`, `bucket_hash`, `sha256`: **`asset_id`**, part of the key `(site_id, bucket_hash, asset_id)`.
- **Why.** Release apply and publish holds patch a base tree. A new leaf's unchanged asset refs then take their row from the base leaf by asset id, in SQL, so no asset body is read. Without `asset_id`, a leaf's rows would be a bare set of SHAs, and a writer would have to read every asset body of the leaf to rebuild it.
- **`snapshot_buckets.blobs`.** NULL means the record's rows are not recorded yet, 1 that they are (sub-manifests and leaves without blob assets have none). Writers insert the rows before the records in the same batch and mark only the records they add, so a record is never marked without its rows. Anything a writer cannot know without a body read stays NULL for the budgeted `snapshots.blobs` backfill (`bucket-blobs-backfill.ts`, the admin Worker's job and `cloudhal studio`'s start).
- **Media GC roots** (`media-gc.ts`): upload leases, working-copy asset nodes, `bucket_blobs` and the `blob_sha` of every release that can still publish (all states but `published`, `failed` and `canceled`). The last fixes a draft release losing a pinned blob whose node was deleted.
- **`snapshot_blobs` is no longer written or read** (3a-E, #769), and the per-snapshot asset-body reads are gone: a snapshot takes each blob asset's SHA from its row (`nodes.key`). The backfill's completeness gates each site instead of the whole deployment: `collectMediaGarbage`, from `cloudhal media gc` and the sweep alike, skips a site with a snapshot without a tree, one whose tree could not be built (`root = 'invalid'`) or a bucket whose `bucket_blobs` rows are not recorded (`mediaSkipReason`: `legacy_snapshots`, `invalid_snapshots`, `bucket_blobs_pending`). The table itself is dropped a minor later (#792), so rolling back one release never meets a missing table.

### Amendment (2026-12-12, #767): the retention sweep (phase 3a-C)
Phase 3a-C adds the site-local mark-and-sweep of RFC-0059 §4.1 (`packages/core-ts/src/gc/`, migration `0047_gc`: `gc_state` per site, `gc_objects` per marked object). One run takes one site under a lease and goes on with its pass where the last run stopped: buckets → render packs → index packs → bundles → site-keyed bodies → media. Each step marks, re-checks, then deletes. The job is `gc.sweep` (admin Worker cron, self-host's workerd cron, `cloudhal studio`/`mcp`); `cloudhal gc` and `POST /api/admin/gc` run a pass now, `GET /api/admin/gc` shows the last reports.
- **Pack roots.** The trees of the published snapshot, of `publish`/`scheduled` snapshots of the last 30 days, of the latest snapshot, and of every snapshot a pending approval or an open release names. The mark is in memory, for one run. When the roots exceed the run's budget (200 on Paid, 24 on Free), the pack and index steps delete nothing and report `roots_over_budget` (in `gc_state.report`, the job's log line, `GET /api/admin/gc` and `cloudhal gc`). An index root pack that cannot be read skips the index step (`index_root_unreadable`).
- **Bucket live set.** A run with a standing mark or a record between the watermark and the grace line reads every manifest once (with the snapshots' rowid high-water mark), judges its pages in memory and drops standing marks the set reaches; a run with neither reads no manifest and only moves the watermark (#904). Since #968 a run first asks whether the snapshots of the window's own time, an hour more on each side, hold every record in it, in the statement that moves the watermark; only if not, or with a mark standing, or with a watermark missing or over a week behind, does it read every manifest. The re-check and the delete batch read only the delta, the manifests of snapshots added since (rowid above the mark, or written in the last hour). Trees are immutable in 3a, so the set plus the delta is every manifest at the delete. On SQLite with 3,000 snapshots of about 230 buckets, the step takes about 1 s (it was about 2 s with the full read three times).
- **Bucket watermark.** `gc_state.buckets_checked`: records are verified once, between the watermark and the grace line. That holds because 3a never drops a tree. 3b's obligation (RFC-0059 §4.1a) is to insert a dropped tree's buckets as `marked`. Writers upsert records, refreshing `created_at`, so a reused record is never past the grace when the delete's condition is checked.
- **Quarantine.** A body row stays `deleting` for `GC_QUARANTINE_MS` (15 minutes) after its object is deleted, three times the 5-minute bound on a request-bounded writer. The next pass after the window drops it.
- **Writer guard.** Snapshot create, release apply and sync import end their batch with `UPDATE gc_objects SET state = NULL …` over their fresh body keys. While one is `deleting`, the NOT NULL constraint fails the statement and, the batch being atomic on every driver (a storage conformance case covers it, do-sqlite included), the whole write. The failure is matched by its column and table only (`isGcGuardError`) and answered as `GcInProgressError`, a `ConflictError` with code `gc_in_progress` (409 over REST with `details.code`, a `conflict` tool error over MCP, a retry for a scheduled release). Bodies were still written under the global key until #766 (3a-B2, below), so in 3a-C the guard only fired for site-keyed bodies.
- **Import re-check (#840).** The guard sees a body only while its `deleting` row lasts, 15 minutes after the delete, so an import whose first batch lands later than that after its plan's `head`s could name a body a sweep took meanwhile. A Worker request never runs that long; a large `cloudhal import` can. Once a third of the quarantine has passed since the plan, `importSite` checks the bodies it found held again (`gc/import-recheck.ts`) and answers `GcInProgressError` for one that is gone; the rerun writes it.
- **Sync import hold.** `importSite` commits in batches of 500 statements, so an import is not atomic across them. Its first batch leads with the guard and the **import hold** (`gc/import-hold.ts`): an upsert of `gc_state`'s lease under an `import:` token until now + `GC_IMPORT_HOLD_MS` (1 h). A sweep never takes a site whose lease is live, so no pass marks, re-checks or deletes the import's bodies between its batches. A live sweep lease fails the first batch the guard's way (`gc_in_progress`). The hold is not released (that would need `sync.ts`); it expires, and an expired hold is a free lease, so a crashed import keeps the sweep off the site for an hour at most. The last batch, with the nodes, renews it (RFC-0063 phase 2), so its token also names the site's last import to a paged export.
- **Modes.** `CLOUDHAL_GC`, per phase (`packs:on,bodies:report`) or for all (`on|report|off`), refused at start when unknown. Default since 3a-E (#769): `on` for buckets, packs, bundles and media; `report` for bodies until #787 (site-keyed writes, #766, shipped with a release of reports).
- **Self-host.** The entrypoint's daily bundle sweep (#643) is gone. The lifecycle rule stays, and the admin Worker's bundle step deletes bundles older than 30 days whatever the store does with the rule.

### Amendment (2026-12-13, #766): bodies under the site key (phase 3a-B2)
Phase 3a-B2 moves body writes to `nodes/<siteId>/<hash>.json` (RFC-0059 §4.3), one minor after B1 taught every reader both keys.
- **Writers.** Snapshot create, release apply (a never-published site's node), release pinning and sync import write through `nodeBodyKey`; their existence check looks at the site key only, so a body held only under the global key is written again for the site. Release pinning keeps its `head`-gated cap: a body the site key holds costs one `head`, every write counts against `maxNewBodies`.
- **Reads.** `BODY_KEY_ORDER` is `["site", "global"]`: a new body costs one blob call, an old global one two.
- **Guard.** The 3a-C guard now covers what writers write. A refused writer may leave the body it just put under the site key; nothing names it, and the 24 h grace on `uploaded` keeps it until a retry names it or a later pass takes it. An import's bodies land before its first batch's guard and hold for the same reason (pinned by a test).
- **`cloudhal gc --move-bodies`.** Copies the old global bodies a site still names (the body step's live set: working copy, every bucket's refs, the target and base hashes of every release until it is pruned, #840) under its key. Budgeted per run (900 blob calls on Paid, 40 on Free; 120 on Free since 2026-12-28, #907), resumable from a cursor in `gc_moves` (migration `0052_gc_moves`, a CAS on the cursor), copy only. Locally on the project's store, or `--remote` through `POST /api/admin/gc/move-bodies` (deployment token). Global bodies are never deleted: other sites and older Workers may still read them.

### Amendment (2026-12-28, #876): the writer guard ends with the quarantine
The guard refused a body for as long as its `gc_objects` row was `deleting`, and only the next finished pass drops that row, about a day later. A write that brought back a just-collected body was refused all that time, not for 15 minutes. The model of #787 found it.
- **What is refused.** A row without `deleted_at` (a delete under way, or a run that died), and one whose `deleted_at` is no more than `GC_QUARANTINE_MS` before the writer's operation began. An older row lets the write through and stays until a pass drops it.
- **The writer's instant** is the start of its operation, on its injected clock, before it looks for any body: snapshot create, release pin and re-pin, release apply (the tick's `now`). An import uses its plan's: `recheckHeldBodies` finds what was swept before that, the guard what was swept after. A writer that waits, or a batch sent again, keeps its instant, which only makes the guard stricter: a body deleted after the writer began is refused however late the write commits.
- **The sweep's instant** is taken after the delete, on the wall clock. It was the run's `now` (a cron's scheduled time), so a tick that arrived late, or a run that stalled for longer than the quarantine (a laptop asleep between the `deleting` UPDATE and the delete), wrote a quarantine that was already over. While the row alone refused writers that did no harm; with this guard it would lose a body.
- **An expired row whose body was written again** protects it for one pass: marks skip a key that has a row, and the pass drops the row at its end. The next pass judges the body afresh, with the grace, a mark and the re-check.

### Amendment (2026-12-28, #677): the squash
Phase 3b's opt-in squash (RFC-0059 §4.4; the details are in its §4.4a). The choices the RFC left open, and why:
- **`node_history.hash` becomes a body root**; the rows do not go with the tree. History lists what each snapshot did to a node, and reverting to a listed version is what it is for. Deleting the rows would save more, but would take away versions a person can see today. The price: a squash frees tree records, packs and media, not bodies.
- **"Was it ever live" is a column, and unknown means yes.** Only the pointer's present value was stored. `snapshots.published` is written in the pointer's own batch, and NULL (rows from before `0053_snapshot_squash`, imported rows) never folds. Inferring it from reasons or audit rows would miss a snapshot an agent took and a person published. So a squash saves nothing on history from before the upgrade.
- **An automatic label is not a label.** Every tool labels its snapshot, so "labelled" read literally would fold nothing. The exact texts the tools write are recognised; anything else counts as a name.
- **The guards are in the statement, not before it.** The fold's UPDATE carries the whole list of what names a snapshot. A pointer move carries the opposite condition. There is no moment between a check and a write.
- **The sweep's lease, one more holder.** The sweep builds one live set per run and relies on no tree being dropped meanwhile. Taking the same lease gives that without a new protocol.
- **Judged once.** The cursor never goes back, so a pass costs what is new. A snapshot an approval named on that day stays whole after the approval is gone. Keeping too much is the safe side. The cursor also moves when a run ends inside a page, to just before the first group that run did not judge (#973). Otherwise a run whose groups may all not fold would try the same ones again every five minutes, and never reach the rest.
- **A refusal that names the target, not a redirect.** A rollback that silently landed elsewhere would publish something nobody chose. `confirmSquashedInto` has to repeat the id, so a client that does not know the field can only be refused.
- **Exports leave folded snapshots out.** A header without content is not a valid snapshot for any older reader. The parent chain is closed over the gap.
- **Release bases.** The root of #840 was a third cover while trees were never dropped. The model shows it is the last one when neither the published mark nor a history row is there.
- **The model of #787 now squashes:** folds as an operation of their own and inside other writers, agents' snapshots that go live, rollbacks to folded ones, and at the end a check that no tree record is left that nothing reaches. It loses something when the `node_history` root, the fold's bucket marks, the published mark, or (with the other two covers gone) the release bases are taken away.

### Amendment (2026-12-28, #910): the body step reads its live set once a run
The step read the whole live set (`LIVE_BODIES`: nodes, every record's refs, release items, history) for every page of listed bodies. It now reads it once a run and judges the pages in memory.
- **The set chooses candidates, the UPDATE decides.** The `deleting` UPDATE keeps its condition over all of `LIVE_BODIES`, not a delta like the bucket step's. A tree record has no index by the hashes it names and no order a delta could trust, and this step deletes for good. The argument for each race is in `gc/policies.ts`.
- **Cost.** A run reads the live set 1 + (pages with a candidate) times; it was pages + (pages with a candidate). With one page that is what it was; with a candidate on every page of many it nears half. Rows read on local D1:

  | Bodies (pages) | Nothing to collect | 1 in 20 dead, on every page (`on`) |
  | --- | --- | --- |
  | 900 (1) | 9,953 → 8,153 | 17,884 → 16,084 |
  | 1,500 (2) | 30,159 → 13,581 | 55,692 → 39,790 |
  | 4,500 (5) | 212,518 → 40,706 | 399,738 → 236,038 |

- **Memory.** 100,000 hashes take 11 MB, and 22 MB while the answer is parsed (V8 on Node 24). Past `MAX_LIVE_IN_MEMORY` (200,000; 45 MB at the peak, of a Worker's 128 MB) the run drops the answer and judges each page in SQL, as before, at one read more.
- **Rows a crashed run left `deleting`.** The UPDATE does not ask about them. A resumed pass that lists one again took the page's own fresh read as its check. Now, when a page finds more `deleting` rows than its UPDATE moved, it checks them in SQL before it deletes.
- **The model of #787 lists short pages** (3 to 12 keys), so its runs judge several pages by one set.
