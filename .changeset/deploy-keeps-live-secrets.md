---
"@cloudhal/cli": patch
---

`cloudhal deploy` no longer replaces the secrets of a running deployment when the project has no matching `.cloudhal/deploy/secrets.json`, for example a clone into which the site was imported. It now stops before it changes anything and says how to go on. New: `cloudhal deploy --keep-secrets`, for when that file is lost, leaves the secrets on the Workers and makes only a new deployment token.
