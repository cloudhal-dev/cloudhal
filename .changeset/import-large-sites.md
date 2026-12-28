---
"@cloudhal/core-ts": minor
"@cloudhal/api": minor
"@cloudhal/cli": minor
---

`cloudhal push`, `pull`, `import` and the first push of `deploy` take sites of up to 50,000 nodes; above about 1,000 they were refused (#928, RFC-0063 phase 1). The node set is still replaced in one atomic batch, now in chunks of up to 1 MB. `cloudhal export` warns when an archive is over the limit.

An edit made while one of them is being applied is no longer overwritten. When a node was edited, created or deleted since the write was planned, nothing of the site is replaced and the error is `site_changed` with the node ids (409 over REST), with `--replace` and `--revert` too. For `push` and `deploy`, deploy the new version first: the deployment applies them.

`cloudhal deploy` asks the deployment for its list of sites instead of downloading the whole site to see whether it is there. An error from that question stops the push; it is never read as "the site does not exist".
