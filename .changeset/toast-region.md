---
"@cloudhal/core-ts": patch
"@cloudhal/astro-renderer": minor
---

Toasts can now be paused and closed (RFC-0055 P5h-c, §11 toast region).
- **Region.** `KitLayout` draws `section[data-slot=toast-region]`, named by the new kit word `notifications` (20 languages; 19 drafts await review). The region holds an `ol.ch-toasts` and a template of `li[data-slot=toast]` with `button[data-slot=toast-close]`, named by `dismiss`. The `[data-ch-toasts]` live region stays: it is now visually hidden and holds the text only, so a screen reader hears "Copied", not "Copied Dismiss". `.ch-toasts` now styles the region's list.
- **`toast.1.js`** (697 B gzip, cap 0.7 KB):
  - a toast stays 6 s plus 60 ms per character, at most 12 s;
  - every timer pauses while the pointer or focus is in the region (`data-paused`);
  - Escape closes the focused toast, and so does its button;
  - at most three show.
- **`surface.13.js`** (`surface.12.js` stays an alias) imports `toast.1.js` on the first copy or share toast where the page has the region. Theme layouts without the region keep the old four-second toast.
