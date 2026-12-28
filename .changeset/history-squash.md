---
"@cloudhal/core-contracts": minor
"@cloudhal/storage": minor
"@cloudhal/core-ts": minor
"@cloudhal/api": minor
"@cloudhal/cloudflare": minor
"@cloudhal/cli": minor
"@cloudhal/mcp-server": minor
"@cloudhal/astro-renderer": patch
---

Opt-in snapshot squash (RFC-0059 §4.4, #677): `Site.history.squash` (`{ "after": "P30D" }`, off by default) folds the automatic snapshots of an agent's session or run into its last one once they are older than `after`. Folded snapshots keep their header, with `squashedInto`; snapshots that were published, named, or taken by a person, and any an approval or a release names, are never folded. Only a person with `site:settings` can set it: MCP tools, imports and pushes leave a site's own setting alone. The `snapshots.squash` job runs on the admin Worker, on self-host and in `cloudhal studio`. Migration `0053_snapshot_squash`. Snapshots from before this version are never folded, because nothing recorded whether they had been live.

A folded snapshot is still listed, with `squashedInto`. Whatever needs its content (publish, diff, refs, a preview link, MCP's `diff_snapshots` and `diff_node`) answers `snapshot_squashed` (409) and names the snapshot it went into. A rollback to one does too, until the call confirms that id: `{ "confirmSquashedInto": "snap_…" }` on `POST …/snapshots/:id/rollback`, or the same input on MCP's `rollback` (refused for a snapshot that was not folded). Exports leave folded snapshots out, in both bundle formats, and keep the parent chain whole.
