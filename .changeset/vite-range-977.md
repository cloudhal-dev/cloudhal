---
"@cloudhal/astro-renderer": patch
---

Updating Cloudhal no longer installs a second Vite beside Astro's. The package now accepts every Vite that Astro 7.4 and later accept, instead of only the version Cloudhal itself is tested with (#977). A project that already has two keeps them until its lockfile is updated, for example with `pnpm update vite --depth 99`.
