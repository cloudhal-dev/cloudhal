---
"@cloudhal/astro-renderer": patch
---

RFC-0052 P2b: one registry of the `/_cloudhal/` modules (`src/client-modules/registry.ts`), which `cloudhal dev` and builds both serve, with `lock.json` pinning each module's version and code hash, checked by `node scripts/runtime-modules.ts --check`. No served path or byte changes.
