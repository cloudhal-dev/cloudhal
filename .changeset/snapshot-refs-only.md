---
"@cloudhal/core-ts": patch
---

A snapshot after an agent edit no longer reads every node body of the site (#640). It reads the refs, plus the bodies of new hashes and assets; a publish still reads every body for its bundle. A write between the two reads falls back to the single consistent read. At 2,000 long entries, a snapshot after one edit takes about 5 ms locally, where the old read alone took 240 ms.
