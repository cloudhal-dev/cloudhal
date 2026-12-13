---
"@cloudhal/core-ts": patch
"@cloudhal/schedules": patch
---

Release pinning carries the retention sweep's writer guard (RFC-0059 3a, #815). The `release_items` insert of a new or re-pinned release now runs the guard over its pinned bodies in the same batch. When the sweep is deleting one of them, or holds it in quarantine, the whole insert rolls back and the call answers 409 `gc_in_progress` (retry in a few minutes), so a release never names a deleted body. `SqlScheduleStore.createRelease` and `repinRelease` take an optional `guard` (statements appended to their batch).
