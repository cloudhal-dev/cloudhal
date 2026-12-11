---
"@cloudhal/core-ts": patch
---

Accepting only some operations of a run branch now checks each chosen operation's block unless an earlier chosen operation names the same block, so a block a person changed since the branch was filed marks the proposal stale instead of being overwritten (#717).
