---
"@cloudhal/core-ts": patch
"@cloudhal/mcp-server": patch
"@cloudhal/api": patch
---

`repair_blocks` and `POST /api/sites/:siteId/broken-blocks/repair` always fit the 1,000 calls to D1 and R2 a Workers Free request has (#924). One call writes at most 50 nodes, whatever `limit` asks for. When more need a repair, the answer has a `nextCursor` and the next call goes on from it; what the answer names is written and in its snapshot, and the other nodes are untouched. Before, 200 broken pages made about 1,600 to 2,200 calls and 100 made up to about 1,100, so a large repair could stop with an error part-way, without its snapshot. `limit` still accepts up to 200 nodes to read. Studio's **Repair** goes on by itself.
