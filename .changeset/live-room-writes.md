---
"@cloudhal/core-contracts": minor
"@cloudhal/core-ts": minor
"@cloudhal/mcp-server": minor
"@cloudhal/api": minor
"@cloudhal/cloudflare": minor
"@cloudhal/cli": minor
---

RFC-0058 phase B4a: at `coordination`, live rooms sequence agents' node writes and commit them together.

- `@cloudhal/core-contracts`: the live-frame module now declares `LiveNotice`, its seven variants and `LiveNotices` (gen-ts emits listed `$defs` nothing in the root references, `EMIT_DEFS`).
- `@cloudhal/core-ts`: `OpLog` (a room's ordered log: flushed, checkpointed, duplicates by actor and digest), the checkpoint clock (`checkpointDue`/`checkpointWake`: 2 s quiet, 50 ops, 30 s), `seededIds`, `RoomWriteRequest`/`RoomWriteAnswer`/`LoggedOp` and `parseRoomWrite`, `Coordination.noticesFor`. Store writes take `keepIndex` (keep the block index a room sent when it fits the body) and `anchored` (statements in the write's batch, anchored on the new hash); a page write's `dryRun` returns the planned page. `LiveNotice` types come from the contract. `openLocalStore` returns its store `options`.
- `@cloudhal/mcp-server`: `edit_body` (apply), `patch_draft` and `update_entry` (field changes) go through the node's room when the site is at `coordination` and the runtime's rooms take writes (`LiveRooms.write`); the room runs the tool itself on its copy of the node, so the checks and refusals are the tool's. Their replies gain optional `seq`, `pending` and `notices` (`LiveNotices`); a room that does not answer fails the call with the retryable `room_unavailable`. New subpath `@cloudhal/mcp-server/live-room`: `RoomWrites` (op log, durability, checkpoints with one audit row per op in the same batch, replay after a restart or an outside write, session-segment snapshots) and `writeInRoom` (the order of a write's checks, with `landingOf` as phase B4b's seam).
- `@cloudhal/api`: `MemoryLiveRooms` takes the store's options and then sequences writes on Node, committing every 250 ms batch (answers carry `pending: false`).
- `@cloudhal/cloudflare`: `WorkspaceRoom` answers `POST /write`: the op log in its storage every 250 ms, answers once the batch is durable, checkpoints to D1 with the store the admin Worker registers (`setRoomStore`), and applies its log again after an eviction. `durableLiveRooms.write` sends one request per write, retried once with the same `requestId`.
- `@cloudhal/cli`: `cloudhal studio`'s rooms sequence agents' writes on the project's store.
