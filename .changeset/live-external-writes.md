---
"@cloudhal/core-ts": minor
"@cloudhal/mcp-server": minor
"@cloudhal/api": minor
"@cloudhal/cloudflare": minor
"@cloudhal/cli": minor
---

RFC-0058 phase C5: writes that bypass a node's live room are now told to that room. Nothing changes while the site's `live` level is `off` or no room holds the node.
- **The store's observer.** `SiteGraphStoreOptions.live` takes a `LiveObserver` (`@cloudhal/core-ts`). It follows the BuildObserver pattern.
  - Before a page or entry write, `beforeWrite` asks the room. After the batch commits, `nodeChanged` tells it.
  - Each call has a 2 s budget (`LIVE_OBSERVER_BUDGET_MS`), and a room that fails or is slow never fails the write.
  - The room's own checkpoints are never told back to it: rooms open their store through `withoutLiveObserver`.
  - Field operations (rename, retype, localize, remove) tell the rooms of the entries they rewrote. An import (`PUT /api/admin/sites/:siteId/bundle`) tells the rooms of the nodes whose hash changed, at most `LIVE_BATCH_MAX` (200) nodes per import (`tellChangedNodes`).
  - `@cloudhal/mcp-server`'s `liveObserver(rooms, sql)` applies the site's level:
    - `off`: does nothing.
    - `presence`: tells the room after the write.
    - `coordination`: also asks first (`yieldTo`).
  - The admin Worker wires it to the Durable Objects (`liveStoreObserver`; `POST /external` and `POST /yield` on `WorkspaceRoom`). `cloudhal studio` wires it to its memory rooms (`LiveObserverSlot`).
- **The room folds the new version in.**
  - People hear `changed {seq, rev, changed[], actor, via}` first. `changed[]` lists the parts that changed: fields, page components by pointer, and body blocks by id.
  - Live fields go through `mergeExternal`. If only the store changed a field, the store's value is taken. If the room changed it too, the room's value is kept and the writer gets `merged_live`. REST callers get it in the `Cloudhal-Live-Notices` response header, and MCP callers get it in the tool result's live notices.
  - A page change becomes the room draft's next version, as a `pagePatched` from the writer. The room's unsaved patches are kept.
  - If a write touches the same section or block as ops the room has not stored yet, the room checkpoints first and the writer gets the usual 409.
  - Bodies send only `changed`.
- **Listeners.** Listening agents now hear the document's changes as `changed` frames limited to their scope. These come from outside writes, people's `fieldDelta` and `pagePatched` (each summed up as changed locators), and agents' commits. Body blocks outside the scope go to the digest's `changedBlocks`.
- `OpLog.skip()` hands out a version for a change already in the store. `changedParts`, `touchesUnflushed` and `listenedFrames` are new exports of `@cloudhal/core-ts/live`.
