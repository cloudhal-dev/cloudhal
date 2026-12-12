---
"@cloudhal/core-ts": minor
"@cloudhal/mcp-server": minor
"@cloudhal/api": minor
---

RFC-0059 §1.6 (#692): restore one page or article to an earlier version. The MCP tools `node_history` (`content:read`: what each snapshot did to one node, newest first, with the body hashes, paged by `cursor`) and `revert_node` (`content:write`, own-limited for articles like `update_entry`; pages need full `content:write` like `update_page`), and `GET /api/sites/:siteId/nodes/:nodeId/history` and `POST /api/sites/:siteId/nodes/:nodeId/revert` (`{ hash, rev }`). A revert writes the body at `hash`, which must be an `added` or `changed` row of the node's `node_history`, back to the working copy through the normal writer (CAS on `rev`, own limits, catalog and form checks) and takes a snapshot (`cloudhal.revert` metadata over MCP). History is never rewritten. Deleted nodes and other kinds are refused. core-ts adds `historyEntry` (one indexed read over `node_history`) and `revertTarget`/`isNodeHash`.
