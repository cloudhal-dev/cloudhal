---
"@cloudhal/core-ts": minor
---

RFC-0058 phase A3: `@cloudhal/core-ts/live`, the live room core without a runtime. `PresenceRoom` keeps a document's presence: people per connection with the 45 s stall and 120 s removal, reconnects restored in place, ten presence updates a second coalesced; agents derived from their tool calls with `touch`. `groupByRun` nests runs; `LobbyRollup` keeps a site's lobby. Client frames are read with the precompiled `live-frame` validator.
