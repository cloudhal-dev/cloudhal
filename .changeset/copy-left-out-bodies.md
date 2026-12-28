---
"@cloudhal/core-ts": patch
---

`copySite` no longer lands a snapshot whose body the retention sweep took meanwhile (#876; only with `CLOUDHAL_GC` bodies `on`). It leaves out the bodies the target already holds, and now checks them again after a long upload, before it writes a row. A body swept during the copy, or between its export and its plan (until now a plain "references a missing blob" error), answers `gc_in_progress`; the rerun sends the body.
