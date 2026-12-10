---
"@cloudhal/cli": patch
---

New projects and `cloudhal upgrade` now take Astro 7.5.0, `@astrojs/cloudflare` 14.4.11 and wrangler 4.171.1. Astro 7.5 renders pages with many components faster, and its build output no longer holds absolute paths from the build machine. Images are unchanged: Cloudhal serves its own media through Cloudflare image transformations and doesn't use Astro's image service.
