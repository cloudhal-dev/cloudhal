---
"@cloudhal/storage": minor
"@cloudhal/core-ts": minor
"@cloudhal/mcp-server": minor
"@cloudhal/api": minor
"@cloudhal/cloudflare": minor
"@cloudhal/cli": minor
---

RFC-0059 3a-C (#767): a site-local retention sweep. Migration `0047_gc` adds `gc_state` and `gc_objects`; the `gc.sweep` system job (admin Worker, self-host, `cloudhal studio`/`mcp`) takes one site a run under a lease and budgets, and walks unreachable snapshot buckets, render and index packs, bundles older than 30 days, site-keyed bodies (15-minute quarantine) and media: mark, re-check, delete. `CLOUDHAL_GC` sets each phase to `on`, `report` or `off` (default: `on` for packs and bundles, `report` for the rest; an unknown value is refused at start). Snapshot, release and sync-import writes are refused with `ConflictError` `gc_in_progress` (409) while one of their new bodies is being collected. New: `cloudhal gc [--dry-run] [--site <id>] [--remote]`, `GET`/`POST /api/admin/gc`. Self-host's own daily bundle sweep is removed; the sweep's bundle step replaces it.
