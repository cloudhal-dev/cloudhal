---
"@cloudhal/core-ts": minor
"@cloudhal/api": minor
"@cloudhal/mcp-server": minor
---

A snapshot diff names who made each change (RFC-0059 phase E, #945). One snapshot can hold the changes of several people and agents, so `GET /api/sites/:siteId/snapshots/:id/diff/:otherId` and MCP's `diff_snapshots` answer with `authors`, one `{ id, author, others? }` per node:

- `author` changed the node last between the two snapshots; `others` is how many other recorded authors changed it before that.
- `author: null` means that nobody was recorded, as for snapshots from before this version and imported ones. It never names whoever took the snapshot instead.
- `authors` is left out when the second snapshot does not come after the first in the same history (a comparison backwards, as before a rollback), or when more than 2,000 snapshots lie between them.

Compare in Studio shows the author of each change. In code, `diffWithAuthors(store, from, to)` from `@cloudhal/core-ts` does the same; `store.diffSnapshots` is unchanged.

The opt-in snapshot squash (`Site.history.squash`) never folds a snapshot that holds the changes of several authors or that several runs took part in, so folding does not hide who did what.
