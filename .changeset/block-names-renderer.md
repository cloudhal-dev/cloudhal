---
"@cloudhal/astro-renderer": patch
---

A theme block type that declares a built-in's name no longer breaks rendering (RFC-0051 §2): the built-in's type and component draw it, and one `cloudhal.block_name_conflict` line is logged. `themeComponents` drops the theme's component for such a type; a component that only restyles a built-in, without declaring a type, still applies.
