---
"@cloudhal/astro-renderer": minor
"@cloudhal/core-ts": patch
---

RFC-0052 P1b: every surface primitive renders through `defineRenderer`, and each part it writes carries `data-slot="<slot>"` or `"<slot>-<part>"` from its spec (302 attributes on the catalog gallery). Nothing else in the HTML changes: classes, tags, attribute order, text and ARIA are byte-identical once the slots are removed. `slotAttrs(spec, part, { state, ids })` gives theme overrides the same attributes. Heading and Text specs gain their split-reveal parts (`split`, `word`, `char`).
