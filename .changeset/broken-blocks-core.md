---
"@cloudhal/core-ts": minor
---

RFC-0051 §4: `listBrokenBlocks` (the blocks a site no longer draws, in the draft or the published snapshot, paged by node), `repairBrokenBlocks` (the catalog's migrations and the deterministic repairs written to drafts, CAS per node, one snapshot, never a publish), `checkPublishedBlocks` (the deploy audit's counts) and `droppingEntries` (entries a publish would take live with drops). `CatalogSupport.catalog` takes `{ fresh }` to ask the site Worker again.
