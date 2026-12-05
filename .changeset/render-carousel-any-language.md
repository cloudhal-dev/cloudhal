---
"@cloudhal/mcp-server": patch
---

`render_page`'s carousel checks find carousels and slides by their `ch-carousel` classes, so they run on sites in every language now that the role descriptions are translated; a name that repeats the role description in the page's language is flagged too.
