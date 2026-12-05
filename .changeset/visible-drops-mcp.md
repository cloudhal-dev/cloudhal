---
"@cloudhal/mcp-server": minor
---

RFC-0051 §4–§5, phase C: `render_page` gains the `block-dropped` check, which reports every dropped-content placeholder or live marker (`[data-ch-dropped]`) with its component, id and reason. The section input no longer offers `catalogVersion` (the store stamps it); a stamped section copied back from `get_page` is still accepted. `patch_draft` migrates stored sections before its repairs.
