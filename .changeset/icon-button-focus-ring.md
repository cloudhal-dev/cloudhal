---
"@cloudhal/astro-renderer": patch
---

The platform's icon buttons (dialog and drawer close, lightbox navigation, announcement close, carousel arrows) draw a 2 px focus ring in the text colour. Chrome's default ring measured too faint on dark surfaces in the new Chrome accessibility tier (#413 P2d). Older theme copies gain the ring too.
