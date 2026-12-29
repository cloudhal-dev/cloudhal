---
"@cloudhal/core-ts": patch
---

The first squash of a long history (`Site.history.squash`) reads rows in line with its length, no longer with its square (#969). Each fold looked through every snapshot of the site; it now finds its own by id. On D1, a site of 1,000 nodes with 4,000 snapshots reads 2.1 million rows instead of 5.0 million, and one with 1,000 snapshots 515,000 instead of 696,000. What is folded does not change.
