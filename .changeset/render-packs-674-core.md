---
"@cloudhal/core-ts": minor
---

Render packs (RFC-0059 2a, #674; ADR-0060 as amended on 2026-12-12). A published snapshot's bodies are stored in pack groups, `packs/<siteId>/<packId>.json`. G groups, a power of two in 1–256, are sized from the site's body bytes so that a group averages about 512 KiB (`PACK_TARGET_BYTES`), with hysteresis. A bucket's group is the top bits of its key, and a pack's id is the hash of its leaves, so snapshots share packs. The site's G is recorded in `packs/<siteId>/groups.json`.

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
