---
"@cloudhal/core-ts": patch
---

`copySite` checks the bodies it left out again after a long upload (#787). It leaves out the bodies the target already holds; when the upload ran past the retention sweep's 15-minute quarantine (only with `CLOUDHAL_GC` bodies `on`), a body collected meanwhile was not noticed and a copied snapshot could name a body that was gone. Such a copy now answers `gc_in_progress` before it writes a row, and its rerun sends the body.
