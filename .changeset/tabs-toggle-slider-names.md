---
"@cloudhal/astro-renderer": patch
---

Tabs, Toggle and Slider fixes for accessibility and no-JavaScript use (#413 P0):

- Tabs switch between up to 24 panels without JavaScript. Before, the CSS stopped at 8 panels, and previews stopped at 4. Past 24, every panel shows, so no content is lost.
- A Toggle without a `label` no longer renders an unnamed `role="radiogroup"`. ARIA requires a name for that role.
- A Slider's shown value is hidden from assistive technology, so the slider's accessible name stays its label. The range input already announces its value.
