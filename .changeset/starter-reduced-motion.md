---
"@cloudhal/cli": patch
---

The blog starter's motion styles (`src/styles/features/`) keep `platform.css`'s structure (RFC-0050 §4): the slide page transition, the carousel's smooth scrolling and the search dialog's and overlays' transitions sit inside `@media (prefers-reduced-motion: no-preference)`, the pause control's show rule skips `[hidden]`, and the pause rule matches with an id-level selector. New sites render the same pixels as before; existing projects need no change.
