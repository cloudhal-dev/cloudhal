---
"@cloudhal/astro-renderer": patch
---

The Site Worker bounds a snapshot's first load (#642).
- Without a bundle, bodies are read a few at a time instead of all at once. Before, a large site could hit the file or connection limit, as in EMFILE at 30k nodes.
- The Worker no longer keeps a text copy of every body to write the bundle. The bundle writer reads the bodies again, shard by shard.
- A snapshot over the Worker's budget (`SITE_WORKER_LOAD_BUDGET`: 64 MB of bodies, 50,000 nodes) fails with `SnapshotTooLargeError`, which names the snapshot and the budget. The visitor gets the error page and its reference. Before, the isolate ran out of memory without explanation.
- `SnapshotSource.open` and `SiteResolver` take the budget as an option.
