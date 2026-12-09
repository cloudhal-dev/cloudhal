---
"@cloudhal/cli": patch
---

Self-host expires snapshot bundles after 30 days, as `cloudhal deploy` does on R2 (#643). At start the image merges two lifecycle rules into the bucket's configuration (incomplete multipart uploads abort after a day; `bundles/` expires after 30 days) and keeps the bucket's own rules. A store that refuses a rule gets a warning, never a failed start. While it runs, the image also deletes bundle objects older than 30 days once a day, for stores that keep a rule without acting on it (SeaweedFS without its lifecycle worker). `CLOUDHAL_S3_LIFECYCLE=off` skips both.
