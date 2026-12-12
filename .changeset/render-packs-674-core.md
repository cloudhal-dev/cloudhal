---
"@cloudhal/core-ts": minor
---

Render packs (RFC-0059 2a, #674): a published snapshot's bodies are stored as one pack per leaf bucket of its ref tree, `packs/<siteId>/<leafHash>.json`, shared by every snapshot that holds the bucket. A publish writes only the packs of the buckets that changed since the published snapshot, and nothing is written under `bundles/` any more. New: `packs.ts` (`PACK_PREFIX`, `PACK_VERSION`, `PACK_KINDS`, `packKey`, `readPacks`, `writePacks`) and `packs-snapshot.ts` (`snapshotLeaves`, `readSnapshotPacks` with a per-bucket `fill`, `writeSnapshotPacks`), and the store's `readSnapshotPacks`/`writeSnapshotPacks`. `readSnapshotBundle` reads complete packs first, then an old bundle; `writeSnapshotBundle` is deprecated and writes packs. Site deletion removes `packs/<siteId>/`.
