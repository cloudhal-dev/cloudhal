---
"@cloudhal/astro-renderer": patch
---

Overlays are easier to use with a keyboard and on right-to-left pages (#413 P0). The overlay module is now `overlay.2.js`, and `overlay.1.js` serves the same code, so cached pages get the fixes too.

- Tooltips meet WCAG 1.4.13 in browsers without `interestfor`. The pointer can move onto a tooltip, the tooltip stays while its trigger is hovered or focused, and Escape pressed anywhere hides it.
- Escape always closes a dialog. `dismiss: "explicit"` now only turns off closing by a backdrop click, and renders as `closedby="closerequest"`.
- Popovers and site menus are placed with logical `position-area` values, so `start` and `end` follow the reading direction. The fallback placement mirrors on right-to-left pages too.
- A lightbox's arrow keys follow the reading direction, and its thumbnails announce that they open a dialog.
