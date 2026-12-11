---
"@cloudhal/core-ts": patch
"@cloudhal/api": patch
---

RFC-0058 §6 (#626): deciding a page proposal is a compare-and-swap on its status. Accepting writes the page only while the proposal is still `open`, checked in the page's own CAS statement, and the decision follows in the same `batch()`; so of two people accepting at once, or an accept racing a reject, one decision applies and the other applies nothing. The loser, and any decision on a proposal that is no longer open, gets `ProposalError` code `proposal_decided` (409 `proposal_decided` from `/api/sites/:siteId/page-proposals/:id/accept|reject`; before, a decided page proposal answered `not_open`, and an accept that lost to a reject could still have written the page). `NodeWriteOptions.guard` is the new hook: a condition a page or entry write's own CAS also requires. Studio words `proposal_decided` and asks the proposal list again.
