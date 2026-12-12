---
"@cloudhal/core-ts": minor
---

`SnapshotRefs.leaves(id)` answers a snapshot tree's leaf buckets (key, hash, count, bytes) in key order without reading their refs, with sub-manifests resolved; `leafEntries` is the same read over a manifest (RFC-0059 2a prep, #755). Render packs (#674) key on these.
