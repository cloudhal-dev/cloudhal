---
"@cloudhal/cloudflare": patch
---

The hourly comments job no longer loads the body of every entry (#923), on the admin Worker and in `cloudhal studio`, `dev` and `mcp`. It asks the database which commented entries are gone, and reads the collection and publication date of the published entries, 2,000 at a time. On a generated site of 3,600 entries with 10 KB bodies its answers went from 40 MB to 0.3 MB. What it deletes and purges does not change.
