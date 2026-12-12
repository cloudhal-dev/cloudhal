---
"@cloudhal/core-ts": minor
"@cloudhal/cli": minor
"@cloudhal/api": minor
---

Site bundles and archives @2 (RFC-0059 phase 1c-3, #690). `exportSite(…, { format: "cloudhal.site-bundle@2" })` writes each snapshot as its Snapshot v2 header with its tree (`root`, `tree`, `node_count`, `body_bytes`) and the trees' records once in `buckets`; a snapshot without a tree is converted with `snapshotV1ToV2`, and one that cannot be (`root = 'invalid'`, a missing body) stays a v1 row. `importSite` takes `@1` and `@2`: an `@2` bundle's trees are checked against their records, and either format's snapshots are written with trees built by the target, oldest first on the previous one. `exportSite` still answers `@1` by default. `cloudhal export` writes `cloudhal.site-archive@2` (a `buckets/NNNN.ndjson` part) by default, `--format @1` the older format for one more minor; `cloudhal import` reads both. The admin API serves `GET /api/admin/features` (`bundles`) and `GET …/bundle?format=`; `cloudhal push` and `pull` use `@2` only with a deployment that lists it.
