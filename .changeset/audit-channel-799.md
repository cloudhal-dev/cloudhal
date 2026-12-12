---
"@cloudhal/core-contracts": minor
"@cloudhal/agent-runtime": patch
"@cloudhal/api": patch
"@cloudhal/core-ts": patch
"@cloudhal/cloudflare": patch
"@cloudhal/cli": patch
---

Every audit row that current code writes now names its channel (RFC-0061 phase 1, ADR-0062). The channel is a contract: `AuditChannel` in `common.schema.json`, emitted in TypeScript and Rust; `AUDIT_CHANNELS` in `@cloudhal/agent-runtime` takes its type from it.

- **The scheduler:** its own `release.publish` row records `schedule`.
- **No principal:** a request with no verified principal records `rest`. That covers a server without auth (`cloudhal studio --no-auth`) and the public invite and reset-link routes.
- **MCP:** the MCP logs of the admin Worker, `cloudhal studio` and `cloudhal mcp` default to `mcp`.
- **Site build:** the `cloudhal` process's site-build log records `cli`.

The channel still comes only from the route and the verified principal, never from a header, the query, the body, a tool argument or MCP `clientInfo`.
