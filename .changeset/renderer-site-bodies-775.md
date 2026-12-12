---
"@cloudhal/core-ts": minor
"@cloudhal/astro-renderer": minor
---

The renderer reads node bodies by the site key as well as the global key (RFC-0059 3a-B1b, #775). Lazy entry bodies, query upgrades and the site node now read through `readNodeBody` in `BODY_KEY_ORDER`, the same as every other reader since #774. `readBodies` and `fullEntries` take a required `siteId`. Bodies are still written to the global key, and reads still try it first, so a read costs one blob call as before.
