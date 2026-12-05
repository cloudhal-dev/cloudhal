---
"@cloudhal/cli": minor
---

`pull`, `import` and `import --revert` check the bundle against the local catalog (RFC-0051 §3): a component the local renderer cannot draw refuses it, and another theme's names are kept and reported as `unknownBlocks`. The self-host image passes `CLOUDHAL_CATALOG_UNKNOWN` through, the rollback flag for the new 422 `unknown_component`.
