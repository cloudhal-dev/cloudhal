---
"@cloudhal/core-ts": patch
---

The retention sweep's writer guard ends with the quarantine (#876; only with `CLOUDHAL_GC` bodies `on`). A snapshot, publish, release or import that brought back a just-collected body answered `gc_in_progress` until the next daily pass; it now goes through 15 minutes after the delete. The sweep records the time of the delete itself, not the start of its run.
