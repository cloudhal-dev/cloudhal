---
"@cloudhal/cli": patch
---

The blog starter's catch-all route renders `<KitLayout {...view.layout}>` (RFC-0050 phase C). `src/layouts/Base.astro` and the starter's copies of `MenuPanel`, `NavLink`, `NavMenu` and `SearchDialog` are gone: `@cloudhal/astro-renderer` ships them. `src/strings.ts` keeps only the theme's own words; the chrome's words come from the kit's catalog. In English, Turkish and Japanese that catalog has exactly the starter's old words, and other languages now get its translations instead of English. New sites render the same pixels as before. Existing projects keep their own `Base.astro` and route and need no change. The starter index keeps the removed paths with their hooks, so `cloudhal info` and `cloudhal doctor` treat them as before in older projects.
