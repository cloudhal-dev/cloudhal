---
"@cloudhal/core-ts": minor
"@cloudhal/mcp-server": minor
"@cloudhal/api": minor
"@cloudhal/cloudflare": minor
---

RFC-0058 phase C4a: live fields in the room, at `coordination` (nothing changes below it).
- **People's `fieldSet`.** The Durable Object (`WorkspaceRoom`) and Node's rooms (`MemoryLiveRooms`) take a `fieldSet` from an edit connection at `coordination`; viewers' frames are ignored. A set is limited per connection (30 ops/s, bursts of 100, then `slow_down`), refused under another actor's exclusive claim (`claimed`), checked by the node's `FieldRegister` (typed fields and contract limits; an invalid value answers `rejected` with the issues), and applied in the room's one log, in people's lane, with agents' writes. Only the sender hears `field_moved` (a stale `baseHash` while someone else's change is under 5 s old) or a refusal.
- **Durability.** A set goes out as `fieldDelta` only once its op is durable. On a Durable Object that means written to room storage (`flushFields`, behind the output gate). On Node it means committed. A crash before the flush loses no set anyone saw. Field sets join the op log and the checkpoint: one CAS, one audit row per op with the person and `channel: "studio"`. A segment opened by a field set gets its opening snapshot then. After a checkpoint holding a field, a `notice` `saved` (with `fields`) follows. A joining tab gets the room's unsaved values as a `fieldDelta` right after its `welcome`.
- **Agents' field writes.** A room's `update_entry` goes through the same register. A changed field the agent did not see (it is unsaved in the room, or the call's `rev` is older) answers `conflict` with `field_moved` while the other change is fresh, and is last writer wins after. B4b's held-back rule now targets live fields by path (`fields.price`), so a person at one typed field holds back only writes to it.
- `FieldRegister.setAll` sets several fields all or none. `PresenceRoom.receive` hands a `fieldSet` to the runtime (`field`). The op log's tool may be `field_set` (`FIELD_SET_OP`).
