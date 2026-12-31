---
"@cloudhal/astro-renderer": patch
---

A surface's entry cards show the same day as the article. In a surface's `$source: "entries"` data, `published` is now the day in the site's time zone (`2026-11-25`) instead of the full UTC time, so `formatDate`, Table and Timeline print the site's day on the server and in the browser. A surface that printed the time of day from `published` no longer can.
