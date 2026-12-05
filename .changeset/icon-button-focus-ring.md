---
"@cloudhal/astro-renderer": patch
---

The platform's icon buttons (dialog and drawer close, lightbox navigation, announcement close, carousel arrows) draw a 2 px focus ring in the text colour. Chrome's default ring measured too faint on dark surfaces in the new Chrome accessibility tier (#413 P2d). A carousel arrow at either end is now dimmed by its colour instead of `opacity`, which faded its focus ring too. Older theme copies gain the ring and the dimmed colour.
