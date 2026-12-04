---
"@cloudhal/api": minor
---

`POST /api/admin/sites/:siteId/blocks/rename` ← `{ from, to, dryRun?, continued? }` (deployment token, as the operator) runs `renameBlockType` for `cloudhal blocks rename --remote` (RFC-0051 §2). A refused rename answers 422 `block_rename_refused`. The playground denies it with the rest of `/api/admin/*`.
