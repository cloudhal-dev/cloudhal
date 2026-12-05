---
"@cloudhal/mcp-server": patch
---

`render_page` finds carousels, slides, dialogs, drawers, popovers, scroll stories and marquees by their `data-slot` (RFC-0052 §5), with the frozen `ch-` classes as the fallback for pages drawn before the slots. A theme's own carousel built with `slotAttrs` is now checked in any language, and a carousel inside a slide owns its slides, so an unnamed nested slide is reported once.
