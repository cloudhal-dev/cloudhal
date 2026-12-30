---
"@cloudhal/core-ts": minor
"@cloudhal/api": minor
"@cloudhal/cloudflare": minor
"@cloudhal/cli": minor
---

`cloudhal pull` reads a deployment in pages, so a large site can be copied (RFC-0063 phase 2, #979). Until now the admin Worker built the whole site as one answer, which ran out of memory or calls at a few hundred nodes with some history. The copy is the site at one moment even while people and agents edit it, and a pull that breaks off changes nothing locally: run it again and it goes on. This needs both the CLI and the deployment at this version; every older pair still uses the one answer. On Cloudflare, a site that cannot fit one answer now gets `413 site_too_large` with the CLI version to install, instead of a Worker that dies. An import that only changes nodes now also waits for a running retention sweep (`gc_in_progress`), and keeps the next one off for an hour, as an import with new snapshots already did.
