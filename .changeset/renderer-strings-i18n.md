---
"@cloudhal/astro-renderer": patch
---

Page words the renderer wrote in Turkish or English only (dialog close, lightbox, carousel slides and controls, the chart's data button, the no-JavaScript note, the motion pause button, footnotes and the preview's skip link) now come from the kit catalog in all 20 languages, with a new `kitWord(locale, key, params)` helper. The translations other than English and Turkish are AI drafts awaiting review. The platform CSS uses logical properties throughout (quotes, lists, callouts, comments, tables, the skip link), so pages mirror on right-to-left languages; a test keeps both from regressing.

Projects on an old theme copy (before the thin starter) keep their look in left-to-right languages. In right-to-left languages their copy's left-side rules stay and `platform.css` adds the start side, so quotes, callouts, comment replies and testimonials show a rule on both sides until the theme takes the platform CSS with `cloudhal upgrade --files`.
