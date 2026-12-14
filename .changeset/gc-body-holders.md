---
"@cloudhal/core-ts": patch
---

The body sweep (`CLOUDHAL_GC` bodies, still `report` by default) keeps every release item's target and base body until the release is pruned, so a canceled, failed or published release's diff still reads them (#840). An import that runs longer than five minutes checks the bodies it found on the target again before its first write, and answers `gc_in_progress` (409) when the sweep took one meanwhile; running it again writes the body.
