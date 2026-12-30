---
"@cloudhal/cli": patch
---

`cloudhal pull` works where nobody holds the deployment token, such as a site that Workers Builds deploys (RFC-0064). In a terminal it opens Studio, where the site's Owner approves the copy; the command then reads that one site and nothing else, and its access ends with the copy. `--approve` always asks. In a fresh clone the address comes from `domains.studio` in `cloudhal.json`, or from `--admin-url`. The deployment needs 0.21.0 or later.
