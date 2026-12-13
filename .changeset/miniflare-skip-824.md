---
"@cloudhal/storage": patch
---

`@cloudhal/storage/testing` adds `onMiniflare`, `miniflareSkipped` and `MINIFLARE_SKIP_ENV`. With `CLOUDHAL_TEST_SKIP_MINIFLARE=1`, a suite's Miniflare half is registered as skipped, with the switch in its title. Only the contributor setup run sets it (#824, #814).
