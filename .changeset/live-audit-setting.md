---
"@cloudhal/storage": minor
"@cloudhal/agent-runtime": minor
"@cloudhal/core-ts": minor
"@cloudhal/mcp-server": minor
"@cloudhal/api": minor
"@cloudhal/cli": patch
---

Audit node and channel columns, and the site's `live` setting (RFC-0058 phase A2).

- **Migration `0037_audit_live`.** `audit` gains `node_kind`, `node_id`, `seq` and `channel`, all nullable: rows written before it keep nulls, only new rows are filled. The index `audit_node` on `(site_id, node_kind, node_id, id)` makes "who touched this node, through what" one query. The new table `live_settings` holds each site's `live` level.
- **`AuditLog`.** `AuditEntry` gains `node` (`{ kind, id }`, kinds as the contract's `LiveNodeKind`), `seq` and `channel` (`studio`, `rest`, `mcp`, `schedule`, `cli`; `AUDIT_CHANNELS`). `list` filters by `node` and `channel`. `withChannel(channel)` returns the same log recording that channel on rows that name none, and `statementOf` is `statement` with that default, for batches.
- **Who fills them.** MCP tool calls record `mcp`, or `schedule` inside an automation run, and the node their arguments name (`entryId`, `pageId`, `termId`, the site for `set_design`/`set_chrome`/`set_brand`/`set_theme_settings`, and the created node for `create_entry`/`create_page`). REST requests record `studio` for a person's session, `rest` for a key or an OAuth token and `cli` on `/api/admin/*` (the deployment token); body proposal decisions name their entry or page. The self-hosted site build's rows say `cli`. `seq` stays unset until rooms sequence writes.
- **The `live` setting.** `LiveSettingsStore` in `@cloudhal/core-ts` (`off` until saved, `presence`; `LIVE_LEVELS` grows with later phases, `liveAtLeast` compares). `GET`/`PUT /api/sites/:siteId/live/settings` (`site:settings`, CAS on `rev`, audited as `live.settings`). It is operational, not graph data, so a snapshot rollback never changes it.
