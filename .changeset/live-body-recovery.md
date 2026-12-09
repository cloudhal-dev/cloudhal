---
"@cloudhal/core-ts": minor
"@cloudhal/mcp-server": minor
"@cloudhal/cloudflare": patch
---

RFC-0058 phase D3b: the recovery revision. When the store has refused a live body's checkpoints for an hour, the room writes the body anyway, so nothing people typed is held only in the room's memory or op log. The same code runs on Node and workerd.
- **When.** The first refused checkpoint (not a conflict) starts the hour, and a stored checkpoint ends it. The first checkpoint tried an hour or more later goes as a recovery revision. Everyone hears `notice {code: "recovery_saved", rev, version}` in place of `saved`, and checkpoints then go on as before. The hour is kept in the op log's meta (`OpLogMeta.recovery`), so a Durable Object evicted meanwhile keeps it.
- **The write.** `@cloudhal/core-ts/live`'s `writeRecoveryRevision` is the entry writer's own write: one CAS in one atomic batch with the room's audit rows. It skips the body's content checks (catalog names, directive props, captions, a Form change without `forms:write`), which the room already ran per batch under each sender. It keeps the contract (1,000,000 characters), the 5,000-block cap (`too_large`), CAS, release holds, fields, terms, references, translation links, gates and paths. Only the live room can ask for one: the grant is a module-private symbol on the write's options.
- **The audit.** Each op's row says `live recovery`. One more row by the room (`sys_liveroom`, tool `live_recovery`) names the actors whose ops it holds, when the refusals began and the last refusal.
- **No loop.** A stored recovery ends the refusals. A recovery the store refuses too starts the hour again, and is not tried again until new steps come.
- **API.** New: `RECOVERY_AFTER_MS`, `OpLogMeta.recovery`, `writeRecoveryRevision`, `RoomBody.recovery`, and `WorkspaceRoom`'s protected `clock()`, the clock of the room's writes.
