---
"@cloudhal/astro-renderer": minor
---

RFC-0051 §4, phase C: content that no longer fits the catalog is shown, not silently left out. Surface components, component sections, `::` directives, body ```` ```surface ```` fences, markdown field values and the footer region migrate at read time, then each node that still does not draw becomes:
- in a preview (`media.preview`: signed preview links, `preview.ts` documents), a labelled placeholder in its place, `<div class="ch-dropped" data-ch-dropped="<id>" data-reason="<reason>" role="note">`, with the kit's words (new `dropped` strings in every language) and what did not check; styles in `platform.css`;
- on the live site, an inert `<template data-ch-dropped="<id>" data-reason="<reason>"></template>` carrying the reason code only, and one `cloudhal.block_drop` JSON line through `console.warn`, de-duplicated per isolate (at most 256 keys).

`MediaContext.drop` (`{ where?, path? }`) places drops; `Sections` takes `where` (the footer region passes `"footer"`). The old `.ch-surface-problem` box for a broken fence is replaced by these placeholders.
