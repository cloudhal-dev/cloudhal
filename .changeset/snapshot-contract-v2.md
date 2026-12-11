---
"@cloudhal/core-contracts": minor
"@cloudhal/core-ts": minor
"@cloudhal/ui": patch
---

The Snapshot contract now has two versions, phase 1c-1 of RFC-0059 (#688).

`snapshot.schema.json` is a `oneOf` on `schemaVersion`:
- `1` is today's shape, with `nodes` inline.
- `2` names the node refs by a tree, `refs: { format: "tree/1", root, count, bytes }`, and can carry `squashedInto`.

`reason` and `label` are now the shared `SnapshotReason` and `SnapshotLabel`. The generated type `Snapshot` is `SnapshotV1 | SnapshotV2`. Code that reads `nodes` narrows on `schemaVersion` or uses `SnapshotV1`. Rust gets an untagged `Snapshot` enum.

`snapshotV1ToV2` (core-ts) is the first forward migration. It builds the tree with the format the store writes, and refuses a ref whose body size it was not given.

**Nothing writes or serves version 2 yet.** The store, the REST API, MCP and archives still produce version 1. So this release changes no stored data, and rolling back past it is safe (RFC-0046 §8).

Version 2 starts in 1c-2 (REST and MCP headers) and 1c-3 (archives `@2`). That opens RFC-0059's one-minor window for version 1 responses.
