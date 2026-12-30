---
"@cloudhal/storage": minor
"@cloudhal/core-ts": minor
"@cloudhal/api": minor
"@cloudhal/cli": minor
---

`cloudhal push` writes a large site to a deployment in pages (RFC-0063 phase 4, #986). Until now the whole site went in one request, which failed for a large one. The deployed site changes in the last step or not at all. A push that breaks off is run again and sends only what has not arrived yet. An edit made on the deployment meanwhile is never overwritten, with `--replace` too: the push stops and names the pages or entries. One push may change at most 10,000 of them. `--cancel-schedules` now cancels open releases just before the new content lands, so a push that breaks off earlier cancels nothing. This needs both the CLI and the deployment at this version: deploy first, then push. To an older deployment the CLI still sends one bundle, and an older CLI can still push to a newer deployment. The database gets three new tables, which are empty except while a push runs.

`cloudhal push` also says more clearly why a deployment refused it. It no longer calls every refusal a diverged copy, and it stops when the deployment does not answer how it takes a site.
