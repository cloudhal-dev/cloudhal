---
"@cloudhal/storage": minor
"@cloudhal/agent-runtime": minor
"@cloudhal/api": minor
---

The activity routes filter by audit channel (RFC-0061 phase 2, ADR-0062).

- **Index:** migration `0048_audit_channel` adds `audit_channel ON audit (site_id, channel, id) WHERE channel IS NOT NULL`. It is numbered below `0049` and `0051` but still applies to databases that already have them, because the migrator applies every migration name not yet recorded.
- **Filter:** `GET /api/sites/:siteId/activity` and `GET /api/activity` take `channel=studio|rest|mcp|schedule|cli`. Any other value is a 400. `audit:read` and the own-rows rule are unchanged: without `audit:read`, the channel narrows a person's own rows and never widens them.
- **Runtime:** `@cloudhal/agent-runtime` exports `isAuditChannel`, plus `auditListQuery` and `AuditListFilter`, the SELECT that `AuditLog.list` runs.
