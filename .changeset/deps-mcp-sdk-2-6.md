---
"@cloudhal/mcp-server": patch
---

Dependencies: `@modelcontextprotocol/server` 2.6. A protocol request whose parameters do not fit its schema is now answered with `-32602` (invalid params) instead of `-32603` (internal error).
