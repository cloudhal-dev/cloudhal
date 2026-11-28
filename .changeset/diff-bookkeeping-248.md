---
"@cloudhal/core-ts": patch
"@cloudhal/mcp-server": patch
---

`diffSnapshots` (MCP `diff_snapshots`) no longer lists the site node when it differs only in what every publish rewrites: its live pointer, `rev` and `updatedAt` (#248). `pendingChanges` already left this out, so agents comparing the live snapshot with a draft no longer see a site change that `diff_node` cannot explain. The `publish` tool description now says it waits for a person except for a low-risk article publish in `auto` mode.
