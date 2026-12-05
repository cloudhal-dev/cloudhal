---
"@cloudhal/mcp-server": minor
---

RFC-0051 §4: `list_broken_blocks` (`content:read`) and `repair_blocks` (`content:write`, through modes and approvals; one snapshot, never publishes). Auto mode's publish and release checks pass the entries with blocks that do not draw (`drops`).
