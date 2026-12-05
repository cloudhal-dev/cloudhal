---
"@cloudhal/mcp-server": minor
---

Two new `render_page` checks (RFC-0052 §5–§6, #413 P3c): `override-slots` reads a preview's `<template data-ch-expects>` marker and names each slot the theme's own component lacks ("the theme's Tabs lacks tabs-tab; its runtime module won't bind"), and `tabs-module` flags a `[data-slot="tabs-list"][data-ch-pending]` left after load, the tabs module never having run (not asked of the static preview, which runs no scripts).
