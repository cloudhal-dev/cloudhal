---
"@cloudhal/astro-renderer": minor
---

Render packs (RFC-0059 2a, #674). `SnapshotSource` loads a snapshot's bodies from its pack groups through the isolate's pack cache, within the load budget, so a render after an edit fetches only the changed groups. A group whose pack is missing is read node by node, and `persistBundle` then writes only the missing packs. Rows without a tree keep reading their old bundle, else node by node. The loaded kinds moved to `@cloudhal/core-ts`'s `PACK_KINDS`.
