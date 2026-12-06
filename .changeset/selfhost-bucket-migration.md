---
"@cloudhal/cli": patch
---

**Self-host installations of 0.13 or older must upgrade with a full stop and `migrate-bucket`, never a rolling update** (#414). The image moves to workerd 1.20261203.1, which keeps each Durable Object's cluster record in the store as `leader.json` instead of `own.json` and reads no old one. Started on a bucket that was not migrated, it would open the database as an empty one.
- `cloudhal selfhost start` now refuses a bucket that holds `own.json` records, and names the way out. A bucket with both records on one object means a newer image already ran on it, and only the backup can fix that. Without static store keys, the check cannot list the bucket and refuses too. `CLOUDHAL_BUCKET_GUARD=off` skips the check, and the log warns about it at every start.
- `cloudhal selfhost migrate-bucket [--dry-run]` (in the image, `docker compose run --rm cloudhal migrate-bucket`) refuses while any instance's lease is live. It then copies each `own.json` to `leader.json` with `If-None-Match: *`, checks the copy and deletes the original. It leaves conflicting objects alone and exits with code 1 for them. Running it again after a success finds nothing to move. `CLOUDHAL_MIGRATE_BUCKET=1` runs the same migration in `start`, for Swarm and Helm.
- Steps: back up the store, stop every instance, run `migrate-bucket` with the new image, then start the new image. Rollback means restoring the backup, never starting the old image (docs/guides/self-host.md#upgrades).
