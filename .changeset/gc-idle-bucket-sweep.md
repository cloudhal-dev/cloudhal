---
"@cloudhal/core-ts": patch
---

The retention sweep's bucket step no longer reads every snapshot's manifest when there is nothing to check (#904). With no record to verify and no mark left by a squash or an earlier run, it moves its watermark in one statement and is done. On D1, an idle run on a site with 200 snapshots of 1,000 nodes reads 457 rows instead of 102,514.
