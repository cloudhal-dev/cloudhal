---
"@cloudhal/storage": patch
"@cloudhal/core-ts": patch
"@cloudhal/mcp-server": patch
"@cloudhal/api": patch
---

A busy D1 database that refuses a request no longer looks like an unknown failure (#984). Over REST the answer is `503 overloaded` with a `Retry-After` header; over MCP it is an `overloaded` error that says how many seconds to wait. When an edit was stored and only its snapshot was refused, the answer is a success: it carries the edit's new `rev` and a `snapshot` with `pending: true`, and the site's next snapshot includes the edit. So an agent no longer repeats an edit that is already saved. Cloudhal does not send a refused request again by itself. A live page or article whose first snapshot is refused now waits 30 seconds before it tries again; before, it asked again without a pause.
