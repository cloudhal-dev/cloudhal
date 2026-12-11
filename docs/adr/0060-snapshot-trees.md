# ADR-0060: Snapshot trees: 256 content-addressed buckets per snapshot, render packs and lazy entry bodies, mark-and-sweep retention, a history Durable Object per site

- Status: Accepted (2026-12-11, with RFC-0059 and every open question's recommended answer).
- Date: 2026-12-11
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
