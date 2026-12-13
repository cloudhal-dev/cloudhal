---
"@cloudhal/storage": patch
"@cloudhal/core-ts": patch
---

Test helpers (#821, part of #814):
- **`createSeededReset` (`@cloudhal/storage/testing`).** New. It seeds a shared test database once, then gives every later test the same rows, blobs and seed answer in one batch. When that cheap reset fails, it falls back to a full seed.
- **core-ts store sub-suites.** Gates, releases, translations, corrections, search and search kinds now use it, so on Miniflare D1 and Durable Object SQLite they no longer run `seedStarterSite` once per test.
