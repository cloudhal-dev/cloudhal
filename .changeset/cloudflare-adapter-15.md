---
"@cloudhal/cli": minor
"@cloudhal/astro-renderer": minor
---

A project can build its site Worker with `@astrojs/cloudflare` 15 (RFC-0062 phase 2, #916). `cloudhal deploy` writes the `cloudflare.config.ts` that adapter 15 needs, removes it when the build ends, and deploys the result with Wrangler as before, with the same bindings, domains and settings. If the project has a `cloudflare.config.ts` of its own, the deploy stops and leaves the file alone. The peer range of `@cloudhal/astro-renderer` is now `^14.3.0 || ^15.0.0`.

Nothing changes on adapter 14, which new projects still get. `cloudhal upgrade` sets the starter's version, so it moves a project that chose 15 back to 14.
