---
"@cloudhal/astro-renderer": minor
---

Render packs (RFC-0059 2a, #674): `SnapshotSource` loads a snapshot's bodies from its render packs, one read per leaf bucket within the load budget, and reads a bucket whose pack is missing node by node. `persistBundle` then writes only the missing packs. Rows without a tree keep reading their old bundle, else node by node. The loaded kinds moved to `@cloudhal/core-ts`'s `PACK_KINDS`.
