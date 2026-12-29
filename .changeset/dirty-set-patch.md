---
"@cloudhal/core-ts": minor
"@cloudhal/cloudflare": minor
"@cloudhal/cli": minor
"@cloudhal/mcp-server": patch
"@cloudhal/api": patch
---

**Experimental, off by default:** with `CLOUDHAL_DIRTY_SET=on`, the snapshot after an agent's save is made from the content that changed, instead of reading every node of the site (RFC-0059 phase D, #944). The snapshots are the same, and on a large site a save reads far fewer rows. Publishes and a person's own snapshots still read everything, and so does any save where the newest snapshot cannot be trusted to be complete, such as the hour after a deploy.

- Set it on the admin Worker, in the self-host image's `.env`, or in the environment of `cloudhal studio`, `dev` and `mcp`. It can be turned on and off at any time. The self-host image refuses to start with a value other than `on` or `off`.
- `GET /api/metrics` has `cloudhal_snapshot_reads_total`, which counts snapshots by how they read the site.
- `SiteGraphStore` has the option `dirtySet`, and `recordOwn`, which makes a snapshot of its own row and answers a header without `nodes`.
