---
"@cloudhal/cloudflare": minor
"@cloudhal/core-ts": minor
"@cloudhal/api": minor
"@cloudhal/cli": minor
---

RFC-0058 phase A4: the live Durable Objects. `WorkspaceRoom` (`ROOMS`, one per document, `idFromName("<siteId>:<kind>:<nodeId>")`) and `SiteLobby` (`LOBBIES`, one per site) wrap `@cloudhal/core-ts/live` with hibernatable WebSockets (tags, a small `{actorId, connId, lastAck}` attachment, the ping answered without waking, stalled sockets found from the auto-response time on the alarm), 50 ms frame batches, the room's roll-up to the lobby at most once a second, and a 500-connection lobby cap (`notice {code: "full"}`). A room or lobby woken from hibernation rebuilds its presence from its own storage and its sockets, and `seq` continues. Build events are now `build` frames of the page's room: `BuildHub.subscribe` takes `{siteId, pageId}`, Studio's Build view stream is unchanged, and `BuildRoom` stays as a forwarder. `cloudhal deploy` declares both classes in Durable Object migration `v3`; the release manifest marks it a lifecycle change (do not roll code back past it), and self-host gives them the constant keys `cloudhal-workspace-room` and `cloudhal-site-lobby`. The core gains `PresenceRoom.save`/`restore`, `LobbyRollup.restore`/`resume` and the shared limits (`FLUSH_MS`, `PING_TEXT`, the caps).
