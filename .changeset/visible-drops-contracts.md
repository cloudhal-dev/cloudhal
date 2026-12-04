---
"@cloudhal/core-contracts": minor
---

RFC-0051 §5: `$defs.CatalogVersion` (`<major>.<minor>`, no leading zeros) and an optional `catalogVersion` on `SurfaceSection` and `ComponentSection`. The store stamps it on sections a write changes; content without it counts as catalog 1.0.
