---
"@cloudhal/storage": patch
"@cloudhal/core-ts": patch
---

Test helpers (#819, part of #814):
- **`createTableReset` (`@cloudhal/storage/testing`).** It now empties every table that exists at reset time, including one a store creates on first use. When the cheap reset fails, it falls back to the full drop-and-migrate.
- **`describeSiteGraphStore` (`@cloudhal/core-ts/testing`).** It takes an optional shard (`{ index, count }`), so a slow backend can run its part of the suite in several files. Its suites reset shared databases with `createTableReset`.
