---
"@cloudhal/core-ts": minor
"@cloudhal/mcp-server": patch
---

One source for Chrome's WebMCP text budgets (#553). `@cloudhal/core-ts/form-tools` is a new, import-free subpath with `TOOL_BUDGETS` and the rest of RFC-0056's Form-tool rules. `render_page`'s `agent-tool-form` check now reads the budgets from it, and the mcp-server's own copy is gone. The budgets are unchanged: name 30, description 500, parameter description 150 characters.
