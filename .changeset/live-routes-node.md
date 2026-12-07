---
"@cloudhal/core-ts": minor
"@cloudhal/api": minor
"@cloudhal/cloudflare": minor
"@cloudhal/mcp-server": minor
"@cloudhal/cli": minor
---

Live rooms are reachable from Studio (RFC-0058 phase A5, #571).
- `/api/sites/:siteId/live` routes, open to signed-in people with `content:read` on the site's own nodes (entry, page, menu, term, site):
  - `POST …/live/:kind/:nodeId/join` and `POST …/live/join` (lobby) return a join token. It is single use, lasts 60 s, and is bound to the person, their access (edit or view) and the editor schema fingerprint.
  - `GET …/live/:kind/:nodeId?token=` opens the room as a WebSocket, or as server-sent events when the client asks for `text/event-stream`. With server-sent events, frames go up through `POST …/frames?conn=`.
  - `GET …/live` opens the lobby socket, or returns the JSON roll-up for lists that poll every 15 s.
  - When live is off on the site, the join routes answer `live_off` and sockets get a `live_off` notice.
- Every connection rejoins every 15 minutes (`notice rejoin`, then close 1012).
- More than 30 frames a second gets `notice slow_down` with `retryAfterMs`, then close 1008 if it continues. Rooms hold at most 100 people and the lobby 500.
- `@cloudhal/core-ts/live` adds join tokens and signed actor headers (HMAC-SHA-256 under an HKDF key derived from the session secret, WebCrypto only), a replay cache, the frame rate and the rejoin clock.
- The `WorkspaceRoom` and `SiteLobby` Durable Objects now require the signed actor header (401 `actor_unsigned`), take each token once and accept `POST /frames`. `durableLiveHub` wires them to the API on the admin Worker.
- `@cloudhal/api/node` adds `nodeLive()`, in-process rooms over `ws`. `serveNode({ live })` handles upgrades.
- `cloudhal studio` runs these rooms, and its MCP server's touches and `get_activity` read the same rooms.
