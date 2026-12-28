---
"@cloudhal/core-ts": patch
"@cloudhal/comments": patch
"@cloudhal/api": patch
"@cloudhal/cli": patch
"@cloudhal/schedules": patch
"@cloudhal/cloudflare": patch
"@cloudhal/mcp-server": patch
---

Cloudhal now follows D1's current limits (#907): 1,000 queries per Worker invocation on Workers Free, a `batch()` counted as one, and no query result over 50 MB.

- **Large sites publish and list again.** Publishing, a first snapshot, and every list of a site's pages, entries or terms read node bodies 500 at a time. They were one query, which D1 ends once its result passes 50 MB (about 1,000 long posts in three locales). A site of up to 500 nodes still takes one query. A commenter's own export reads 1,000 comments at a time.
- **`cloudhal blocks rename --remote` no longer runs out of calls on Workers Free.** One request writes at most 80 nodes. The 200 it allowed made about 1,800 calls to D1 and R2, past the 1,000 a Free request has, so a larger rename stopped with an error part-way.
- **`cloudhal gc --move-bodies --remote` on Workers Free copies 40 bodies a request instead of 13,** so a pass takes a third of the requests and of the D1 rows read.

The Free tick (40 statements, one release), the sweep, the comment export pages and the bulk actions keep their sizes. They bound the CPU time and the rows written, not D1's queries.
