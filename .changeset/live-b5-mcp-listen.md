---
"@cloudhal/core-ts": minor
"@cloudhal/mcp-server": minor
"@cloudhal/api": minor
"@cloudhal/cloudflare": minor
"@cloudhal/cli": minor
---

RFC-0058 phase B5: agents follow a document live with MCP `subscriptions/listen`, and `cloudhal mcp` gains a local mode and `--remote`.

- `@cloudhal/core-ts`: `RoomListeners`, `ListenerView`, `listenerBatch` and `listenerWelcome` (a listening agent's scoped frames: presence without carets or avatars, claims and work items in scope, its mailbox notices, a digest at most once a second for the rest), `changedBlocksOf`, `presenceCounts`, `Coordination.takeMail`, and the limits `ROOM_LISTENER_CAP` (500), `DIGEST_MS`, `LISTEN_SCOPES_MAX`, `LISTEN_TTL_MS` (15 min) and `LISTEN_TOUCH_MS`.
- `@cloudhal/mcp-server`: `/mcp` serves `subscriptions/listen` (MCP 2026-07-28) for `cloudhal://sites/{siteId}/activity/{kind}/{nodeId}` with `block`, `field` and `pointer` scopes. `resources.subscribe` is advertised to 2026-07-28 clients only; older clients are served as before. Each listen is authorized like a `get_activity` call (agents only, the site's reach, automation runs, policy, the node on the site, live presence on) and audited (`subscriptions/listen`); the stream ends after 15 minutes so the client listens again. Frames ride in `_meta["dev.cloudhal/live"]` of `notifications/resources/updated`. The same URI is a readable resource. `LiveRooms.listen` (optional) is the runtime's side. New subpath `@cloudhal/mcp-server/proxy`: `runProxy`, a stdio ↔ `/mcp` relay.
- `@cloudhal/api`: `MemoryLiveRooms` takes listeners (at most 500 a room). `McpMountOptions.local` honours `cloudhal mcp`'s local token from loopback addresses (`Cloudhal-Local-Token`, with `Cloudhal-Local-Mode` and `Cloudhal-Local-Scopes`); the header names are exported.
- `@cloudhal/cloudflare`: `WorkspaceRoom` answers `GET /listen` (a hibernatable listener socket per agent and target, its scopes in the attachment, a fresh scoped welcome after a wake, 429 `listen_full` past 500). `durableLiveRooms` takes the session secret and then listens; `liveDeps` passes it.
- `@cloudhal/cli`: `cloudhal studio` writes an owner-only `<dataDir>/mcp-local.json` (a loopback `/mcp` URL and a per-start token) while it runs on this machine, and `cloudhal mcp` relays to it when it is there, else serves in process as before. `cloudhal mcp --remote <origin>` relays stdio to a deployment's `/mcp` with an agent key from `CLOUDHAL_MCP_KEY` or `--key-file <path>`.
