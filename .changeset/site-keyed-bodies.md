---
"@cloudhal/core-ts": minor
"@cloudhal/storage": minor
"@cloudhal/api": minor
"@cloudhal/cli": minor
---

Node bodies are written under the site key (RFC-0059 3a-B2, #766). Snapshot create, release apply, release pinning and sync import now put `nodes/<siteId>/<hash>.json`, and their existence check looks at that key only, so a body held only under the old global key `nodes/<hash>.json` is written again for the site. Release pinning keeps its `head`-gated cap. Readers try the site key first, then the global key, so bodies written before this release still read.

`cloudhal gc --move-bodies [--remote] [--site <id>] [--dry-run]` copies under the site key the old global bodies the site still names: its working copy, every snapshot bucket and the releases that can still publish. Each run is budgeted, and an unfinished pass resumes from a cursor kept in the new `gc_moves` table (migration `0052_gc_moves`). It prints copied, already there and missing, and never deletes a global body. With `--remote` it calls the deployment's new `POST /api/admin/gc/move-bodies` (deployment token).
