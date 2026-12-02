---
"@cloudhal/cloudflare": patch
---

Docs: `workerd-prelude` is only for entries that wrangler bundles with esbuild, such as the admin entry from `cloudhal deploy`. An entry that Astro's Vite build bundles, such as a playground, must not import it: with Astro 7.4.13 its top-level await deadlocks the Worker at startup (#392).
