---
"@cloudhal/astro-renderer": patch
---

Every first-party module under `/_cloudhal/` is now listed in one test with a gzip budget and a reason for each place it writes markup, sets a URL or navigates (#413 P0). It adds budgets for `surface`, `chart` and `embed`, which had none. Nothing changes at run time.
