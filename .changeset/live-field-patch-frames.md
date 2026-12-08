---
"@cloudhal/core-contracts": minor
"@cloudhal/core-ts": patch
---

RFC-0058 phase C1: the contracts that live fields, sequenced page patches and external writes travel in. Nothing acts on them yet.
- **Shared definitions.** `LiveFieldPath` (one to three dot-separated field keys, as `LiveLocator.field` names them: `title`, `seo.description`, `fields.price`) and `LiveValueHash` (SHA-256 hex of a value's canonical JSON). `LiveNotice` gains `field_moved {field, value, hash, by}` (a stale `baseHash` on a field someone changed in the last 5 s; `value` is any JSON) and `merged_live {fields}` (an outside write's fields where the room's values won).
- **Client frames.** `fieldSet {field, value, baseHash}`, with `value` any JSON, and `patch {rev, ops, clientId, batchId}`, whose 1–500 `ops` are RFC 6902 operations (`LivePatchOp`, one variant per `op`, on `/title`, `/sections` and `/seo` as `patch_draft` takes them).
- **Room frames.** `fieldDelta {seq, fields[]}` (each `{field, value, hash, actor, at}`), `pagePatched {seq, rev, ops, actor, clientId?, batchId?}` and `changed {seq, rev, changed[], actor, via}`: 1–1,000 `LiveLocator`s and `LiveWriteVia`, the store writer's channels (`BodyBlock.via`'s values, without the room's own `live`). The `notice` frame gains `field`, `value`, `hash` and `fields`, so the two new notices wrapped in a frame's envelope are notice frames. `rejected` issues already name a JSON Pointer (`pointer`).
- **`@cloudhal/core-ts/live`.** `parseClientFrame` reads `fieldSet` and `patch` (`LiveEditClientFrame`, `isEditFrame`); `PresenceRoom.receive` counts them as a heartbeat and answers the new problem `not_yet`.
