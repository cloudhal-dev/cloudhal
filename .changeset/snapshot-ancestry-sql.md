---
"@cloudhal/core-ts": patch
---

Rollback's ancestry check walks `snapshots.parent_id` in one recursive SQL query and no longer reads and parses a full snapshot per step of the chain (#641). The answers are the same: strict ancestors only, a missing snapshot ends the chain, and a cycle ends the walk.
