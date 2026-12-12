---
"@cloudhal/core-ts": minor
"@cloudhal/mcp-server": minor
"@cloudhal/api": patch
---

Node bodies are read by site key, then by the global key (RFC-0059 §4.3, 3a-B1, #765). The new `node-bodies.ts` names the keys and reads them. `nodeBodyKey(siteId, hash)` is `nodes/<siteId>/<hash>.json`, `globalBodyKey(hash)` is `nodes/<hash>.json` and `nodeBodyPrefix(siteId)` is `nodes/<siteId>/`; each checks its inputs and throws on a bad hash or site id. `readNodeBody`, `headNodeBody` and `readNodeJson` try the site key first. They fall back to the global key only when the site key holds nothing, and an optional `onRead` counts each blob call.

`SiteGraphStore.readSnapshotNode(ref, siteId)` now requires the site id. `SnapshotReader.readSnapshotNode` and `snapshotFormChanges(store, siteId, diff)` take it as well. Every body reader in core-ts, the API and the MCP server moved to the helpers: snapshot reads and diffs, exports, restores and imports, bundle and pack reads, release apply, automations, the tree backfill and cache purges. `readBodies` takes an optional `siteId`. Without it, `readBodies` reads only the global key; the renderer passes `siteId` in a later release.

The MCP server's `nodeVersion(graph, siteId, ref)` takes the site id; the helper now lives in `release-nodes.ts` and `schedules.ts` re-exports it. These functions take the release's site with its items as `{ release, items }`, where they used to take only `items`:

- `approvalProblem`;
- `notOwnRelease`;
- `autoReleaseVerdict`.

`releaseRiskFor` and the `release*` facts take `siteId`.

**Bodies are still written to the global key only.** Writers, and the `head` checks that skip bodies already stored, are unchanged. Site-keyed writes come in a later minor (#766), after every reader can find them. Until then, a read costs two blob calls: one that misses the site key, then one to the global key.
