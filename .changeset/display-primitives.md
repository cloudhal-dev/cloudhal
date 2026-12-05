---
"@cloudhal/core-ts": minor
"@cloudhal/astro-renderer": minor
"@cloudhal/cli": patch
---

Five display primitives in catalog 1.2 (RFC-0055 P5d), all `experimental`, all complete with scripts off and none writing structured data.
- `Timeline`: 1–24 dated events (`date` as 2024, 2024-05 or 2024-05-17 by a fixed catalog pattern), or a binding to an entry list or data list where an entry's `published` and `summary` fill in; dates formatted on the server in the page's language (UTC) by their own precision or `dateStyle`; titles become headings with `level`.
- `Progress` and `Meter`: `role=progressbar` / `role=meter` with `aria-valuemin`, `aria-valuemax`, the clamped `aria-valuenow` and an `aria-valuetext` (`valueText`, a percent, a number with its unit, or the kit's "3 of 5") in the server's HTML; Meter's low, high and optimum regions computed there. Checks refuse ranges that can't be read; repair clamps a written value.
- `Rating`: a read-only star score drawn to the nearest half, named "Rated 4.5 out of 5" and counted "128 reviews" with plural forms in every language; repair rounds to a half. Never `AggregateRating`.
- `Avatar`: a photo cropped square around its focal point, or initials chosen on the server (`Intl.Segmenter`, never `onerror`), the `user` icon when the name has no letters; decorative when `showName` shows the name beside it.
- Kit strings `valueOf`, `ratingLabel`, `ratingCount` in every language. Live redraw of a bound Progress or Meter value comes later; today it is the server's value.
