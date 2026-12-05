---
"@cloudhal/cli": minor
---

RFC-0051 §4: after `cloudhal deploy` (built, `--release` and attached), the CLI asks the deployment to check each served site's published blocks against the catalog it just deployed and prints how many no longer draw (`DeployResult.catalogCheck`). A mismatch, an older admin or a timeout is a warning; the deploy never fails on it.
