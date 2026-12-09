---
"@cloudhal/mcp-server": patch
"@cloudhal/cli": patch
---

RFC-0058 phase C7 (#614): the `live-collaboration` skill explains live pages and fields: change a live page with `patch_draft` (sequenced by the room, rebased by component id), a write a person is in the way of is filed as a page proposal (`proposal` plus `downgraded_to_proposal`) that the agent never retries, fields are last writer wins with `field_moved` protecting a change made in the last 5 s, and `merged_live` after a write that went around the room. The MCP server's instructions say the same in one line.
