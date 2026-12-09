---
"@cloudhal/core-ts": minor
"@cloudhal/mcp-server": minor
"@cloudhal/api": minor
"@cloudhal/cloudflare": minor
---

RFC-0058 phase D4: agents on a live body. On a site at `bodies` (still not selectable until D7), the same code runs on Node and workerd.
- **`edit_body`.** On an entry whose body people edit live, the call goes through the room as before (claims, fairness, `slow_down`, landings), and the room turns its operations into minimal-range steps on its own document. Each `ifHash` is checked against the room's block hashes. The authority commits the batch whole or not at all, under the agent's per-op checks and `forms:write`, and everyone hears `bodySteps` by the agent. The reply keeps `edit_body`'s fields (`rev` is the last checkpoint's while `pending`). The log keeps the batch (`LoggedOp.body`), so a wake never runs the tool twice. The audit row is `channel: "mcp"`, tool `edit_body`. A write a person is in the way of is filed as a proposal against a checkpoint of the room's text.
- **Reads.** `get_body` (an entry's) and `get_entry` show a live body as the room holds it, with the ids and hashes `edit_body` is checked against; a block people made since the last checkpoint has a virtual id. Not live, or no answer within 2 s: the store's read. Descriptions updated.
- **Outside writes.** A REST save, import or push over unsaved steps gets a 409 after the room checkpoints; a stored body the room did not write comes in as steps by its writer. Now tested on both runtimes.
- **API.** New: `BatchFrom.whole`, `BodyAuthority.preview`, `agentBlocks`, `agentNameSteps`, `bodyOpSteps`' `newId`, `LoggedOp.body`, `LiveRooms.readBody`, `@cloudhal/mcp-server/live-room`'s `LiveBodyRead` and `parseLiveBodyRead`, and the room path `GET /body` (`readBodyRoom`).
