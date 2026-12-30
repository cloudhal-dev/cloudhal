---
"@cloudhal/api": minor
"@cloudhal/storage": minor
"@cloudhal/core-ts": patch
---

The Owner can approve a copy of one site (RFC-0064): the server part of a `cloudhal pull` that needs no deployment token. An approval in a signed-in session gives a one-use code, which the command exchanges for a token that only reads that site and ends after an hour. Studio asks the Owner on its own page (`/pull/approve`), and Site settings show a running copy with **Stop**. The command follows. New table `export_grants` (migration 0057).
