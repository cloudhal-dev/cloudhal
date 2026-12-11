---
"@cloudhal/core-ts": minor
"@cloudhal/api": minor
"@cloudhal/cloudflare": minor
"@cloudhal/mcp-server": minor
---

RFC-0058 phase D6: others' carets in a live body, filtered by viewport. A room now keeps a view of its presence per person: someone whose presence names a `viewport` gets full carets (`at.range`) only for people in those blocks and the ten nearest (`NEAREST_CARETS`), and everyone else as their block (`at.block`, filled in from the caret's position), which Studio counts per block; a person with no viewport, a viewport naming blocks the body does not have, or a room with no live body gets every caret as before. In a live body each person gets at most one presence batch every 100 ms (ten a second), on Node and on workerd; a room with no live body keeps its 50 ms batch. No contract change: the room reuses `presence.viewport`, `at.block` and `at.range`. `@cloudhal/core-ts/live` exports `PresenceViews`, `BlockPlaces` and `NEAREST_CARETS`, and `PresenceRoom.flush()` returns each connection's own presence frames as `views`; `@cloudhal/core-ts/body-doc` exports `blockPlaces`, and `@cloudhal/mcp-server`'s `RoomBody` its `places()`. Studio's body editor draws others' carets and selections in their colours, an outline on a block an agent works in, a heat strip per block and a gutter of who is in which block.
