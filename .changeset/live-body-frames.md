---
"@cloudhal/core-contracts": minor
"@cloudhal/core-ts": patch
"@cloudhal/api": patch
---

RFC-0058 phase D1: the contracts live bodies travel in. Nothing acts on them yet.
- **Shared definitions.** `BodyBlock.via` gains `live` (a live room's checkpoint). `LiveBodyVersion` is a body's step version, prosemirror-collab's: dense, unlike a room's `LiveVersion`, so clients count from it. `LiveNotice` gains `recovery_saved {rev, version}` (the store refused a body's checkpoints for an hour, so the room wrote a recovery revision without validation). `LiveWriteVia` stays without `live`: it names writes outside the room.
- **Client frames.** `steps {version, steps, clientId, batchId}` with 1–1,000 `LiveBodyStep`s, one variant per ProseMirror `stepType` (`replace`, `replaceAround`, `addMark`, `removeMark`, `addNodeMark`, `removeNodeMark`, `attr`, `docAttr`) over closed node, mark and slice shapes. `presence` gains `viewport {from, to}`: the visible top-level blocks, by block id. `hello` gains `bodyVersion`.
- **Room frames.** `accepted {seq, version, clientId, batchId, steps, refused?, code?}` (the batch as committed, to its sender; `refused` is the refused suffix's length) and `bodySteps {seq, version, steps, actor, clientId?, batchId?}` (steps others committed). `welcome` gains `body {version, doc?}` (`LiveBodyDoc`, at most 5,000 top-level blocks). `rejected` gains `batchId`; `code: "resync"` with an issue `ahead`, `too_old` or `invalid` is a body's resync. The `notice` frame gains `version` and `rev`, for a body room's `saved`, `save_refused` and `recovery_saved`.
- **`@cloudhal/core-ts`.** `LIVE_LEVELS` gains `bodies` at the end, so a site a later release put there reads as `bodies` (which includes `coordination`). `LIVE_SELECTABLE` and `isSelectableLevel` say which levels a save may ask for; `bodies` is not among them until phase D7, and `LiveSettingsStore.update` refuses it with `unavailable` (a site already at it may keep it). `parseClientFrame` reads `steps`, and `PresenceRoom.receive` answers it `not_yet`.
- **`@cloudhal/api`.** `PUT /api/sites/:siteId/live/settings` answers 409 `level_unavailable` for `bodies`; `GET` lists the selectable levels.
