---
"@cloudhal/cli": patch
---

RFC-0062 phase 1 (#915): `cloudhal deploy` reads where `astro build` put the site Worker from the files that build wrote, instead of assuming `dist/server/wrangler.json`. Projects on `@astrojs/cloudflare` 14 deploy as before. A build that is incomplete, unknown, made by `@astrojs/cloudflare` 15, or only left over from an earlier run is refused with what was found and what to do. `toolchain_skew` for `@astrojs/cloudflare` now says to run `cloudhal upgrade` and not `cf migrate`.
