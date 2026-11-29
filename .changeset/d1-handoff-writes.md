---
"@cloudhal/core-ts": patch
"@cloudhal/storage": patch
---

Graph writes caught while D1 moves (#324) are no longer lost or applied twice. When a write gets D1's transient error (a graceful handoff in a self-host cluster, a deploy or an eviction on Cloudflare), the store reads its aim back:
- the new content hash, or the operation's `op_guards` row, means it applied and is reported as a success;
- the node still at the revision it read means the write was lost, and it runs once more;
- anything else is a `ConflictError`, as for any concurrent change.

This covers single-node CAS writes, every `OpBatch` operation, site updates and publishes, entry and page deletes, snapshots and scheduled release publishes. `@cloudhal/storage` exports `isTransientD1Error`.
