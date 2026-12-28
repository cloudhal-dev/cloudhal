---
"@cloudhal/cli": patch
---

`cloudhal deploy --dry-run` empties `.cloudhal/deploy/out/site` and `out/admin` before it writes them. Modules of an earlier build used to stay there (#936).
