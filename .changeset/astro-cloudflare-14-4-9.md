---
"@cloudhal/astro-renderer": patch
"@cloudhal/cli": patch
---

`@astrojs/cloudflare` 14.4.9 with wrangler 4.168. The integration's `@cloudflare/vite-plugin` 1.70 refuses an older wrangler at build time, so the starter's wrangler range is now `^4.168.0`. The tree's Vite is one 8.3.8, so Astro and the integration's plugin run the same Vite.
