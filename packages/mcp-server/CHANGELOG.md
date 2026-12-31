# @cloudhal/mcp-server

## 0.21.1

### Patch Changes

- Updated dependencies [dfaa3c2]
- Updated dependencies [3de0bd3]
  - @cloudhal/astro-renderer@0.21.1
  - @cloudhal/agent-runtime@0.21.1
  - @cloudhal/analytics@0.21.1
  - @cloudhal/comments@0.21.1
  - @cloudhal/core-contracts@0.21.1
  - @cloudhal/core-ts@0.21.1
  - @cloudhal/forms@0.21.1
  - @cloudhal/schedules@0.21.1
  - @cloudhal/storage@0.21.1

## 0.21.0

### Patch Changes

- Updated dependencies [62fe0b4]
- Updated dependencies [3508af7]
  - @cloudhal/storage@0.21.0
  - @cloudhal/core-ts@0.21.0
  - @cloudhal/astro-renderer@0.21.0
  - @cloudhal/agent-runtime@0.21.0
  - @cloudhal/analytics@0.21.0
  - @cloudhal/comments@0.21.0
  - @cloudhal/forms@0.21.0
  - @cloudhal/schedules@0.21.0
  - @cloudhal/core-contracts@0.21.0

## 0.20.0

### Patch Changes

- b8a2a91: A busy D1 database that refuses a request no longer looks like an unknown failure (#984). Over REST the answer is `503 overloaded` with a `Retry-After` header; over MCP it is an `overloaded` error that says how many seconds to wait. When an edit was stored and only its snapshot was refused, the answer is a success: it carries the edit's new `rev` and a `snapshot` with `pending: true`, and the site's next snapshot includes the edit. So an agent no longer repeats an edit that is already saved. Cloudhal does not send a refused request again by itself. A live page or article whose first snapshot is refused now waits 30 seconds before it tries again; before, it asked again without a pause.
- Updated dependencies [b8a2a91]
- Updated dependencies [68dae03]
- Updated dependencies [5acf666]
- Updated dependencies [7914191]
- Updated dependencies [2bda914]
- Updated dependencies [06da2bc]
  - @cloudhal/storage@0.20.0
  - @cloudhal/core-ts@0.20.0
  - @cloudhal/astro-renderer@0.20.0
  - @cloudhal/agent-runtime@0.20.0
  - @cloudhal/analytics@0.20.0
  - @cloudhal/comments@0.20.0
  - @cloudhal/forms@0.20.0
  - @cloudhal/schedules@0.20.0
  - @cloudhal/core-contracts@0.20.0

## 0.19.0

### Minor Changes

- 49c355e: Opt-in snapshot squash (RFC-0059 §4.4, #677): `Site.history.squash` (`{ "after": "P30D" }`, off by default) folds the automatic snapshots of an agent's session or run into its last one once they are older than `after`. Folded snapshots keep their header, with `squashedInto`; snapshots that were published, named, or taken by a person, and any an approval or a release names, are never folded. Only a person with `site:settings` can set it: MCP tools, imports and pushes leave a site's own setting alone. The `snapshots.squash` job runs on the admin Worker, on self-host and in `cloudhal studio`. Migration `0053_snapshot_squash`. Snapshots from before this version are never folded, because nothing recorded whether they had been live.
  
  A folded snapshot is still listed, with `squashedInto`. Whatever needs its content (publish, diff, refs, a preview link, MCP's `diff_snapshots` and `diff_node`) answers `snapshot_squashed` (409) and names the snapshot it went into. A rollback to one does too, until the call confirms that id: `{ "confirmSquashedInto": "snap_…" }` on `POST …/snapshots/:id/rollback`, or the same input on MCP's `rollback` (refused for a snapshot that was not folded). Exports leave folded snapshots out, in both bundle formats, and keep the parent chain whole.
- 0cb93b7: A snapshot diff names who made each change (RFC-0059 phase E, #945). One snapshot can hold the changes of several people and agents, so `GET /api/sites/:siteId/snapshots/:id/diff/:otherId` and MCP's `diff_snapshots` answer with `authors`, one `{ id, author, others? }` per node:
  
  - `author` changed the node last between the two snapshots; `others` is how many other recorded authors changed it before that.
  - `author: null` means that nobody was recorded, as for snapshots from before this version and imported ones. It never names whoever took the snapshot instead.
  - `authors` is left out when the second snapshot does not come after the first in the same history (a comparison backwards, as before a rollback), or when more than 2,000 snapshots lie between them.
  
  Compare in Studio shows the author of each change. In code, `diffWithAuthors(store, from, to)` from `@cloudhal/core-ts` does the same; `store.diffSnapshots` is unchanged.
  
  The opt-in snapshot squash (`Site.history.squash`) never folds a snapshot that holds the changes of several authors or that several runs took part in, so folding does not hide who did what.

### Patch Changes

- 19e1bb5: Cloudhal now follows D1's current limits (#907): 1,000 queries per Worker invocation on Workers Free, a `batch()` counted as one, and no query result over 50 MB.
  
  - **Large sites publish and list again.** Publishing, a first snapshot, and every list of a site's pages, entries or terms read node bodies 500 at a time. They were one query, which D1 ends once its result passes 50 MB (about 1,000 long posts in three locales). A site of up to 500 nodes still takes one query. A commenter's own export reads 1,000 comments at a time.
  - **`cloudhal blocks rename --remote` no longer runs out of calls on Workers Free.** One request writes at most 80 nodes. The 200 it allowed made about 1,800 calls to D1 and R2, past the 1,000 a Free request has, so a larger rename stopped with an error part-way.
  - **`cloudhal gc --move-bodies --remote` on Workers Free copies 40 bodies a request instead of 13,** so a pass takes a third of the requests and of the D1 rows read.
  
  The Free tick (40 statements, one release), the sweep, the comment export pages and the bulk actions keep their sizes. They bound the CPU time and the rows written, not D1's queries.
- d91ec8f: Dependencies: `@modelcontextprotocol/server` 2.6. A protocol request whose parameters do not fit its schema is now answered with `-32602` (invalid params) instead of `-32603` (internal error).
- 5b4148c: Every write of a node now leaves a mark in the new table `site_dirty`, in the same atomic batch: which version was written, who wrote it and when (RFC-0059, amendment of 2026-12-28, phase A, #941). Nothing reads the marks yet and snapshots are taken as before; later versions build a site's history from them. Migration `0054_site_dirty`; an older version keeps working on the migrated database, and its writes stay recognisable. A save writes one or two rows more, and the table holds at most one row per node, also for deleted ones.
  
  `SiteGraphStore.as(actor)` answers the same store writing as that person or agent, and `openLocalStore` and `importSite` take an `actor`. The REST API, the MCP server and the CLI use it. `RELEASE_EXECUTOR_COST` is 27 (it was 26): a release's pointer move has a mark too.
- 7c40a2d: **Experimental, off by default:** with `CLOUDHAL_DIRTY_SET=on`, the snapshot after an agent's save is made from the content that changed, instead of reading every node of the site (RFC-0059 phase D, #944). The snapshots are the same, and on a large site a save reads far fewer rows. Publishes and a person's own snapshots still read everything, and so does any save where the newest snapshot cannot be trusted to be complete, such as the hour after a deploy.
  
  - Set it on the admin Worker, in the self-host image's `.env`, or in the environment of `cloudhal studio`, `dev` and `mcp`. It can be turned on and off at any time. The self-host image refuses to start with a value other than `on` or `off`.
  - `GET /api/metrics` has `cloudhal_snapshot_reads_total`, which counts snapshots by how they read the site.
  - `SiteGraphStore` has the option `dirtySet`, and `recordOwn`, which makes a snapshot of its own row and answers a header without `nodes`.
- d8e7faa: `repair_blocks` and `POST /api/sites/:siteId/broken-blocks/repair` always fit the 1,000 calls to D1 and R2 a Workers Free request has (#924). One call writes at most 50 nodes, whatever `limit` asks for. When more need a repair, the answer has a `nextCursor` and the next call goes on from it; what the answer names is written and in its snapshot, and the other nodes are untouched. Before, 200 broken pages made about 1,600 to 2,200 calls and 100 made up to about 1,100, so a large repair could stop with an error part-way, without its snapshot. `limit` still accepts up to 200 nodes to read. Studio's **Repair** goes on by itself.
- 0d396f7: A snapshot now lands only while the one it was made from is still the site's newest, so a site's history is one line, also when many agents save at once (RFC-0059, amendment of 2026-12-28, phase B, #942). Before, two snapshots taken at the same moment shared a parent, and one of them could not be rolled back to. History that already forked keeps reading and rolling back as before.
  
  - A save that another snapshot overtakes tries again, or answers the snapshot that recorded its change. A tool call over MCP may therefore answer a snapshot another agent took; a node's history names whoever wrote each change. After two seconds of that, the snapshot is written anyway, and the next one puts the history right. `cloudhal_snapshot_contention_total` on `/api/metrics` counts these cases.
  - New `SiteGraphStore.recordSave(siteId, input)` for the snapshot after an automatic save; `createSnapshot` always writes one of its own. New store option `snapshotWaits` for tests.
  - Migration `0055_snapshot_recorder`, a table with at most one short-lived row per site. An older version keeps working on the migrated database.
  - `cloudhal deploy`, and `cloudhal studio` and `cloudhal mcp` when they start, mark their sites as "anything may have changed", because an older version may have written to them.
- Updated dependencies [1596cd5]
- Updated dependencies [8904881]
- Updated dependencies [19e1bb5]
- Updated dependencies [f3437bd]
- Updated dependencies [7c17561]
- Updated dependencies [5b4148c]
- Updated dependencies [7c40a2d]
- Updated dependencies [2fa0865]
- Updated dependencies [a4b117f]
- Updated dependencies [3ef174e]
- Updated dependencies [006d13c]
- Updated dependencies [a626588]
- Updated dependencies [913bdda]
- Updated dependencies [8c0478d]
- Updated dependencies [49c355e]
- Updated dependencies [0be1683]
- Updated dependencies [b202344]
- Updated dependencies [d8e7faa]
- Updated dependencies [dbe8295]
- Updated dependencies [0cb93b7]
- Updated dependencies [0d396f7]
- Updated dependencies [99e818d]
- Updated dependencies [ba03d93]
  - @cloudhal/astro-renderer@0.19.0
  - @cloudhal/core-ts@0.19.0
  - @cloudhal/comments@0.19.0
  - @cloudhal/schedules@0.19.0
  - @cloudhal/storage@0.19.0
  - @cloudhal/core-contracts@0.19.0
  - @cloudhal/forms@0.19.0
  - @cloudhal/agent-runtime@0.19.0
  - @cloudhal/analytics@0.19.0

## 0.18.0

### Patch Changes

- Updated dependencies [96c0a75]
- Updated dependencies [2dc60bb]
- Updated dependencies [8825395]
- Updated dependencies [bddd5db]
- Updated dependencies [b7eb589]
- Updated dependencies [269f255]
  - @cloudhal/core-ts@0.18.0
  - @cloudhal/storage@0.18.0
  - @cloudhal/schedules@0.18.0
  - @cloudhal/astro-renderer@0.18.0
  - @cloudhal/comments@0.18.0
  - @cloudhal/forms@0.18.0
  - @cloudhal/agent-runtime@0.18.0
  - @cloudhal/analytics@0.18.0
  - @cloudhal/core-contracts@0.18.0

## 0.17.0

### Minor Changes

- 5d39ee3: RFC-0059 3a-C (#767): a site-local retention sweep. Migration `0047_gc` adds `gc_state` and `gc_objects`; the `gc.sweep` system job (admin Worker, self-host, `cloudhal studio`/`mcp`) takes one site a run under a lease and budgets, and walks unreachable snapshot buckets, render and index packs, bundles older than 30 days, site-keyed bodies (15-minute quarantine) and media: mark, re-check, delete. `CLOUDHAL_GC` sets each phase to `on`, `report` or `off` (default: `on` for packs and bundles, `report` for the rest; an unknown value is refused at start). Snapshot, release and sync-import writes are refused with `ConflictError` `gc_in_progress` (409) while one of their new bodies is being collected. New: `cloudhal gc [--dry-run] [--site <id>] [--remote]`, `GET`/`POST /api/admin/gc`. Self-host's own daily bundle sweep is removed; the sweep's bundle step replaces it.

### Patch Changes

- Updated dependencies [adf4ea9]
- Updated dependencies [7deb121]
- Updated dependencies [22373dd]
- Updated dependencies [78ef26c]
- Updated dependencies [5d39ee3]
- Updated dependencies [caf59e1]
  - @cloudhal/core-contracts@0.17.0
  - @cloudhal/agent-runtime@0.17.0
  - @cloudhal/core-ts@0.17.0
  - @cloudhal/storage@0.17.0
  - @cloudhal/astro-renderer@0.17.0
  - @cloudhal/analytics@0.17.0
  - @cloudhal/comments@0.17.0
  - @cloudhal/forms@0.17.0
  - @cloudhal/schedules@0.17.0

## 0.16.0

### Minor Changes

- b5d00ff: RFC-0059 §1.6 (#692): restore one page or article to an earlier version. The MCP tools `node_history` (`content:read`: what each snapshot did to one node, newest first, with the body hashes, paged by `cursor`) and `revert_node` (`content:write`, own-limited for articles like `update_entry`; pages need full `content:write` like `update_page`), and `GET /api/sites/:siteId/nodes/:nodeId/history` and `POST /api/sites/:siteId/nodes/:nodeId/revert` (`{ hash, rev }`). A revert writes the body at `hash`, which must be an `added` or `changed` row of the node's `node_history`, back to the working copy through the normal writer (CAS on `rev`, own limits, catalog and form checks) and takes a snapshot (`cloudhal.revert` metadata over MCP). History is never rewritten. Deleted nodes and other kinds are refused. core-ts adds `historyEntry` (one indexed read over `node_history`) and `revertTarget`/`isNodeHash`.
- 9089594: Node bodies are read under both their global key and their site key (RFC-0059 §4.3, 3a-B1, #765). The new `node-bodies.ts` names the keys and reads them. `nodeBodyKey(siteId, hash)` is `nodes/<siteId>/<hash>.json`, `globalBodyKey(hash)` is `nodes/<hash>.json` and `nodeBodyPrefix(siteId)` is `nodes/<siteId>/`; each checks its inputs and throws on a bad hash or site id. `readNodeBody`, `headNodeBody` and `readNodeJson` try the keys in `BODY_KEY_ORDER`, the one place the order is set; `nodeBodyKeys` lists a body's keys in that order. In this minor the global key comes first, because every body is still written there. The site key is read only when the global key holds nothing, so a body that a later minor wrote is still found during a deploy or after a rollback. An optional `onRead` counts each blob call, including that second one.
  
  `SiteGraphStore.readSnapshotNode(ref, siteId)` now requires the site id. `SnapshotReader.readSnapshotNode` and `snapshotFormChanges(store, siteId, diff)` take it as well. Every body reader in core-ts, the API and the MCP server moved to the helpers: snapshot reads and diffs, exports, restores and imports, bundle and pack reads, release apply, automations, the tree backfill and cache purges. `readBodies` takes an optional `siteId`. Without it, `readBodies` reads only the global key; the renderer passes `siteId` in a later release.
  
  The MCP server's `nodeVersion(graph, siteId, ref)` takes the site id; the helper now lives in `release-nodes.ts` and `schedules.ts` re-exports it. These functions take the release's site with its items as `{ release, items }`, where they used to take only `items`:
  
  - `approvalProblem`;
  - `notOwnRelease`;
  - `autoReleaseVerdict`.
  
  `releaseRiskFor` and the `release*` facts take `siteId`.
  
  **Bodies are still written to the global key only.** Writers, and the `head` checks that skip bodies already stored, are unchanged, and a read still costs one blob call. Site-keyed writes come in a later minor (#766), after every reader can find them. That minor also makes the site key the first one read.
- 2321644: Snapshots are served as version 2 headers (RFC-0059 §5.2, phase 1c-2, #689).
  
  - **What changes in the answers.** `GET …/snapshots` and `GET …/snapshots/:id` answer a Snapshot v2 header: no `nodes`, and a `refs` that names the snapshot's tree by root, count and bytes. So do the write routes that answer a snapshot: snapshots, rollback, menus, taxonomies, terms, redirects and page-proposal accept. A snapshot the tree backfill has not reached yet is still answered as the v1 snapshot it was written as.
  - **Reading the refs.** `GET …/snapshots/:id/refs` (`site:read`) pages through a snapshot's refs a few buckets at a time. It takes an opaque `?cursor=` and `?kind=` (repeated or comma-separated).
  - **The v1 shape for one minor.** `?include=nodes` on the list and on the get answers v1 with every ref inline, for one minor.
  - **MCP.** The snapshot summaries of write tools, `create_snapshot`, `list_snapshots`, `publish` and `rollback` gain `refs`. `list_snapshots` now reads headers only.
  - **core-ts.** `SnapshotRefs` gains `served`/`servedList`, `summary`/`summaries`, `v1`/`v1List` and `page`; `NODE_REF_KINDS` and `decodeRefCursor` are exported.

### Patch Changes

- 251e132: RFC-0058 §4 (#730): an agent's `edit_body` on a live body now reaches the people in the room in the room's next batch (within 50 ms), as their own steps do. Before, the room was told of the agent's committed steps only when its request ended, once the op was durable (250 ms on, after the checkpoint on Node rooms), unless something else in the room changed meanwhile, so the agent could be answered before anyone heard its edit. On Node rooms and the admin Worker's rooms alike.
- f0e06b5: RFC-0058 §5 (#702): an outside save that commits after the store has stopped waiting for a live room (its 2 s budget) is now credited to the person or agent who made it, not to the room. The room's checkpoint meets the new `rev`, reloads the node, sends `changed` by that writer (read from the stored body blocks' `by`/`via`), then the save's steps by the same writer. The store's later notice of the same save sends nothing twice. On Node rooms and the admin Worker's rooms alike.
- Updated dependencies [ae4d57b]
- Updated dependencies [5fcb093]
- Updated dependencies [568aa3c]
- Updated dependencies [7e5ee0a]
- Updated dependencies [be12c6d]
- Updated dependencies [6d6d981]
- Updated dependencies [39578f5]
- Updated dependencies [7fe4d90]
- Updated dependencies [70dee03]
- Updated dependencies [829da91]
- Updated dependencies [829da91]
- Updated dependencies [b5d00ff]
- Updated dependencies [4f9e1dc]
- Updated dependencies [3229fd7]
- Updated dependencies [12b6d85]
- Updated dependencies [9089594]
- Updated dependencies [eb54d35]
- Updated dependencies [8caf1b9]
- Updated dependencies [2321644]
  - @cloudhal/core-ts@0.16.0
  - @cloudhal/storage@0.16.0
  - @cloudhal/astro-renderer@0.16.0
  - @cloudhal/schedules@0.16.0
  - @cloudhal/comments@0.16.0
  - @cloudhal/forms@0.16.0
  - @cloudhal/agent-runtime@0.16.0
  - @cloudhal/analytics@0.16.0
  - @cloudhal/core-contracts@0.16.0

## 0.15.0

### Minor Changes

- c5adfb1: RFC-0058 phase D6: others' carets in a live body, filtered by viewport. A room now keeps a view of its presence per person: someone whose presence names a `viewport` gets full carets (`at.range`) only for people in those blocks and the ten nearest (`NEAREST_CARETS`), and everyone else as their block (`at.block`, filled in from the caret's position), which Studio counts per block; a person with no viewport, a viewport naming blocks the body does not have, or a room with no live body gets every caret as before. In a live body each person gets at most one presence batch every 100 ms (ten a second), on Node and on workerd; a room with no live body keeps its 50 ms batch. No contract change: the room reuses `presence.viewport`, `at.block` and `at.range`. `@cloudhal/core-ts/live` exports `PresenceViews`, `BlockPlaces` and `NEAREST_CARETS`, and `PresenceRoom.flush()` returns each connection's own presence frames as `views`; `@cloudhal/core-ts/body-doc` exports `blockPlaces`, and `@cloudhal/mcp-server`'s `RoomBody` its `places()`. Studio's body editor draws others' carets and selections in their colours, an outline on a block an agent works in, a heat strip per block and a gutter of who is in which block.
- 84c1d08: RFC-0058 §4 (#619): people with own-only rights write live. The `/live` join gives `edit` access to a person holding `content:write:own`, or `content:draft:own`, on an article REST's entry writer would let them update (`checkEntryLimit`: theirs, and under `content:draft:own` never published and still a draft or in review), with a grant naming the article's author as the join judged it (`LiveOwnGrant`, signed in the `Cloudhal-Actor` header and kept in the socket's attachment on Cloudflare). Pages, menus, terms, the site, someone else's article and a published one under `content:draft:own` still view; agents are unchanged. The room checks every write under a grant against the article it holds as the write applies (`ownRefusal` in `@cloudhal/mcp-server/live-room`): field sets and body steps inside the room's queue, claim frames (`claim`, `release`, `takeover`, `stop`) before the coordination takes them (`ownClaimRefusal`), and a page `patch` never carries one. A refused write answers `rejected` with REST's code (`not_own`, `draft_only`), then `notice {code: "rejoin"}`, and closes the connection (1012), so Studio joins again, as a viewer once the article is no longer theirs. No contract change. `@cloudhal/core-ts/live` exports `LiveOwnGrant`, `isOwnGrant` and `ownGrantOf`; `@cloudhal/api`'s `accessOf` is now `admissionOf(c, ref)` (async, `{access, own?}`), and `LiveJoin` carries `own`.
- ad4e395: RFC-0058 (#627): a page room tells its people when it files a page proposal. `LiveNotice` gains `proposal_filed {proposalId, by}`, and the `notice` frame gains an optional `proposalId`. Both are additive. When a room files an agent's `patch_draft` as a page proposal, or adds it to the run's branch on the page, the room's next batch carries the notice to everyone in the room, on Node and on workerd. Listeners never hear it, and the agent still gets `downgraded_to_proposal` in its reply. `@cloudhal/mcp-server/live-room` exports `roomFrames`, the batch's frames from the room's writes, which both runtimes now send, and `proposalFrames`. Studio's page editor asks for the page's proposals again as soon as the notice arrives. Its poll is now a 60 s fallback instead of 20 s.

### Patch Changes

- e25a5d2: Audit rows now name the node and the channel for the writers that missed them (RFC-0058 phase A, #579), so a node's audit query shows every change to it.
  
  - **REST content saves** record a row where they recorded none before: entries (`create_entry`, `update_entry`, `delete_entry`), pages (`create_page`, `update_page`, `delete_page`), body patches (`edit_body`), menus (`create_menu`, `set_menu`, `update_menu`, `delete_menu`, with the write's snapshot) and terms (`create_term`, `update_term` and the governance operations, with the operation id). Each names its node and says `studio` for a person's session or `rest` for a key or a token. The row holds ids and revisions, never the saved content. They show in the site's Activity.
  - **MCP tools addressed by `nodeId`** (translations, embargoes, comment threads) name the entry or page the store finds on the call's site, and the menu tools name the menu their `key` finds, or the menu `set_menu`/`update_menu` created.
  - **Schedule gates over REST** (`schedule.gate`, `schedule.embargo.lift`) and **comment rows about one article** (moderation of comments on one article, labels, replies, reply edits, report resolutions, thread settings) name their node.
- 71e5c84: Snapshot reads by what the caller needs (RFC-0059 phase 1a, #671). `store.snapshotRefs` (`SnapshotRefs`) has these methods:
  - `header(id)` and `headerOf(siteId, id)`: the snapshot without its node refs.
  - `headers(siteId, { reason, runId, releaseId, migration, migrationId, limit })`: newest first, filtered on indexed columns.
  - `ref(id, nodeId)`: one ref.
  - `refs(id, { kinds, ids })`: all refs, or the matching ones.
  - `diff(fromId, toId)`: the refs one snapshot adds, removes or changes against another.
  
  SQLite picks the asked part out of the stored snapshot, so the rest is never sent back or parsed. Callers that only checked that a snapshot exists, needed one node, or filtered on metadata now use these methods. This covers the entry writers' live-version check, publish and rollback, the hold checks, the expiry check, broken blocks, and the REST, MCP and form-publish checks.
  
  Migration `0042_snapshot_columns` adds virtual generated columns over the snapshot body, with indexes: `reason`, `run_id`, `release_id`, `migration` and `migration_id`. There is no backfill. Release recovery and the tags, media and field-operation reverts now find their snapshots by index. Before, they scanned every snapshot body or read up to 1,000 whole snapshots. `getSnapshot`, `latestSnapshot` and `listSnapshots` are unchanged.
- Updated dependencies [f9e2b98]
- Updated dependencies [c5adfb1]
- Updated dependencies [84c1d08]
- Updated dependencies [ad4e395]
- Updated dependencies [b1cef23]
- Updated dependencies [4dedce6]
- Updated dependencies [71e5c84]
- Updated dependencies [8ac9694]
- Updated dependencies [e3b28af]
  - @cloudhal/core-ts@0.15.0
  - @cloudhal/core-contracts@0.15.0
  - @cloudhal/storage@0.15.0
  - @cloudhal/astro-renderer@0.15.0
  - @cloudhal/comments@0.15.0
  - @cloudhal/forms@0.15.0
  - @cloudhal/agent-runtime@0.15.0
  - @cloudhal/analytics@0.15.0
  - @cloudhal/schedules@0.15.0

## 0.14.0

### Minor Changes

- 42d536f: Browser-agent readiness on sites (RFC-0056 phase A, ADR-0058).
  - Every visitor HTML response, preview and status page now sends `Permissions-Policy: tools=()` (`csp.ts`'s `TOOLS_POLICY`, `withToolsPolicy`, `addToolsPolicy`), added to a policy a route already set rather than sent twice; static builds write it into `_headers`. No page offers WebMCP tools yet; browsers without WebMCP skip the feature with a console warning.
  - The comment and report forms' `website` honeypot moves out of the `<form>` into a sibling (`data-hp-for`), still `aria-hidden` and out of the tab order. The comments module joins it to its form (`form` attribute) after the first trusted input event there, so a plain post or a browser agent filling the form's named controls never carries it. A post without it is treated as before; a filled one is still dropped.
  - The kit head links the locale's `llms.txt` (`<link rel="alternate" type="text/plain">`, `HeadMeta.llms`) only when kit mode serves it, and the home page's WebSite JSON-LD gains a `SearchAction` (`/search?q={search_term_string}`) only when site search answers.
  - `render_page` gains the `agent` check group (`RENDER_CHECK_GROUPS`, each such check marked `group: "agent"`): `agent-name` (links, buttons and widgets without an accessible name), `agent-autocomplete` (values outside HTML's autofill grammar), `agent-occluded` (a control covered at its centre point), `agent-cls` (layout shift above 0.1 before the page settled) and `agent-tool-form` (a `<form toolname>` with a bad or duplicate name, no `tooldescription`, fields without `toolparamdescription`, text over Chrome's budgets, or `toolautosubmit` on a form that asks for personal data or consent). They are warnings; the Chrome tier runs them on the gallery as failures.
- 71f55df: Refusals rank alternatives by intent, say why, and hand a person what only a person can fix; common other component names work at write time (RFC-0054 P4d).
  - `PatchIssue` gains `reason` (`unknown_component`, `unknown_prop`, `wrong_child`, `missing_id`, `overlay_target`, `pattern`) and `needsPerson` (`{ code, action }`); catalog findings gain `needsPerson` for `catalog_unsupported` and a theme's omitted primitive.
  - Alternatives are ranked in one place (`rankAlternatives`): a removed entry's replacement, an alias's target, the primitives whose `suggestFor` lists the name, then edit distance. "Slideshow" now offers Carousel first, each name with what it is for, and the message names the catalog version.
  - Unknown props list each prop with its kind and ask "Did you mean …?" when one is close; a wrong child gets the literal wrapper to copy; a value outside a known pattern gets the form in words and, when plain, the fixed value.
  - Aliases `Input` → `TextField` (`type` → `kind`), `SegmentedControl` → `Toggle`, `Separator` → `Divider` and `Collapsible` → `Disclosure` (`title` → `summary`) are repaired at write time and reported; they are never stored. `cloudhal doctor`'s `block_name_shadows_primitive` also warns about a theme block named like an alias.
  - `patch_draft` and `get_catalog` describe planning one call per change and choosing by intent; MCP refusals with `needsPerson` say to stop and tell the person. Build chat shows those to the person instead of sending them back to the model.
- f180f4f: Reader form destinations are a person's (RFC-0057 §6, P7c-2):
  
  - **Settings routes.** `GET`/`PUT /api/sites/:siteId/forms/settings` (CAS on `rev`), `POST …/forms/destinations/:destinationId/secret` (a new signing secret, shown once) and `PUT`/`DELETE …/forms/settings/secrets/turnstile`. They need `site:settings` and a person; agents never list or change a destination. They are mounted when `ApiDeps.forms` is set, and `/api/instance` reports `features.forms`.
  - **Recent sign-in.** Changing the destinations, or making a signing secret, needs a sign-in from the last 15 minutes (403 `fresh_sign_in_required`). Sessions carry `Principal.signedInAt`. Audit rows name a destination by id and provider only, never its address or secret. A removed destination's secret is deleted with it.
  - **Publishing.** A publish that adds or changes a Form is refused while the site's forms are off (`forms_off`) or no destination names the Form (`forms_no_destination`). Both are "needs a person" refusals: 409 over REST, a denial over MCP, checked again when an approval is carried out. `formsPublishProblem` in `@cloudhal/forms` and `formRefOf` in `@cloudhal/core-ts` hold the rule.
  - **Local.** `cloudhal studio` and `cloudhal mcp` use the project's form settings; secrets are sealed with `CLOUDHAL_FORMS_KEY`, else `<dataDir>/forms.key`, which Studio creates.
- 1bfbf82: Reader forms need a person (RFC-0053 §6, kept by RFC-0057 §6):
  
  - **A new scope, `forms:write`.** Adding or changing a Form, or any text, field or purpose under it, needs it. Editors and up hold it. Agent keys hold it only when a person grants it; no mode includes it by default.
  - **`formSignature`.** It covers a Form and everything it holds, as written. `surfaceForms`, `nodeForms` and `changedForms` are in `@cloudhal/core-ts/surfaces`.
  - **Writers without the scope.** The page, entry and site writers refuse an added or changed Form (`missing_scope`, 403) when they are reached through `withoutFormWrites(store)`. The MCP server and the REST API use that view for any caller without `forms:write`. Carry-over writers are covered too. A Form removed asks nobody for anything.
  - **Publishing.** A publish that adds or changes a Form waits for a person in every mode, `bypass` included. `pending_changes` says so in advance: `auto`'s new check code is `forms`, named before `structure`.
  - **Approving.** The person who approves such a publish or release needs `forms:write`, and so does a person publishing it through REST. A release carrying a Form is never scheduled by `auto` mode or by a local `bypass` agent alone.
  - **Helpers.** `pendingFormChanges` and `snapshotFormChanges` list the changes.
- 5223f99: Derived agent presence, session runs and `get_activity` (RFC-0058 phase A6, #572).
  - Every MCP tool call that names a node touches that node's live room after the policy decision, allowed or refused, within a 250 ms fire-and-forget budget. Reads are coalesced to one touch per agent, node and run every 10 s (in isolate memory); writes always touch. The activity comes from `activityOfTool` (`waiting_approval` for an approval wait), the step from `stepOf`, and the actor from the credential (name, a stable colour from `actorColor`, principal, mode, run, and `mcp <client name>`). People calling through MCP and sites with `live` off are never touched.
  - `open_run {siteId, parentRunId?, label?}` and `close_run {runId}`: session runs for any agent key or OAuth client, stored in `schedule_runs` with the subject `session` (migration `0038_session_runs` adds `parent_run_id` and `label`). A parent must be an open run of the same site; an idle run closes itself after 30 minutes (lazily: reads treat it as closed, and `open_run`/`close_run` write it down). Any call can pass `runId` to attach to an open session run of the same credential. `begin_run`/`end_run` are unchanged.
  - `get_activity {siteId, node?}` (`content:read`): with a node, its presence grouped by run and the fields, blocks or sections nobody is at (`free`); without, the lobby's nodes and runs. Says so when `live` is off.
  - `@cloudhal/cloudflare`'s admin Worker wires the rooms over the `ROOMS` and `LOBBIES` Durable Objects (`live-mcp.ts`); `ApiDeps.live` and the MCP server's `live` option carry them. Local `cloudhal studio`/`cloudhal mcp` have no rooms yet (#571).
  - `@cloudhal/core-ts/live` adds `ACTOR_COLORS` and `actorColor`.
- f80e377: Audit node and channel columns, and the site's `live` setting (RFC-0058 phase A2).
  
  - **Migration `0037_audit_live`.** `audit` gains `node_kind`, `node_id`, `seq` and `channel`, all nullable: rows written before it keep nulls, only new rows are filled. The index `audit_node` on `(site_id, node_kind, node_id, id)` makes "who touched this node, through what" one query. The new table `live_settings` holds each site's `live` level.
  - **`AuditLog`.** `AuditEntry` gains `node` (`{ kind, id }`, kinds as the contract's `LiveNodeKind`), `seq` and `channel` (`studio`, `rest`, `mcp`, `schedule`, `cli`; `AUDIT_CHANNELS`). `list` filters by `node` and `channel`. `withChannel(channel)` returns the same log recording that channel on rows that name none, and `statementOf` is `statement` with that default, for batches.
  - **Who fills them.** MCP tool calls record `mcp`, or `schedule` inside an automation run, and the node their arguments name (`entryId`, `pageId`, `termId`, the site for `set_design`/`set_chrome`/`set_brand`/`set_theme_settings`, and the created node for `create_entry`/`create_page`). REST requests record `studio` for a person's session, `rest` for a key or an OAuth token and `cli` on `/api/admin/*` (the deployment token); body proposal decisions name their entry or page. The self-hosted site build's rows say `cli`. `seq` stays unset until rooms sequence writes.
  - **The `live` setting.** `LiveSettingsStore` in `@cloudhal/core-ts` (`off` until saved, `presence`; `LIVE_LEVELS` grows with later phases, `liveAtLeast` compares). `GET`/`PUT /api/sites/:siteId/live/settings` (`site:settings`, CAS on `rev`, audited as `live.settings`). It is operational, not graph data, so a snapshot rollback never changes it.
- 649d8e1: RFC-0058 phase B5: agents follow a document live with MCP `subscriptions/listen`, and `cloudhal mcp` gains a local mode and `--remote`.
  
  - `@cloudhal/core-ts`: `RoomListeners`, `ListenerView`, `listenerBatch` and `listenerWelcome` (a listening agent's scoped frames: presence without carets or avatars, claims and work items in scope, its mailbox notices, a digest at most once a second for the rest), `changedBlocksOf`, `presenceCounts`, `Coordination.takeMail`, and the limits `ROOM_LISTENER_CAP` (500), `DIGEST_MS`, `LISTEN_SCOPES_MAX`, `LISTEN_TTL_MS` (15 min) and `LISTEN_TOUCH_MS`.
  - `@cloudhal/mcp-server`: `/mcp` serves `subscriptions/listen` (MCP 2026-07-28) for `cloudhal://sites/{siteId}/activity/{kind}/{nodeId}` with `block`, `field` and `pointer` scopes. `resources.subscribe` is advertised to 2026-07-28 clients only; older clients are served as before. Each listen is authorized like a `get_activity` call (agents only, the site's reach, automation runs, policy, the node on the site, live presence on) and audited (`subscriptions/listen`); the stream ends after 15 minutes so the client listens again. Frames ride in `_meta["dev.cloudhal/live"]` of `notifications/resources/updated`. The same URI is a readable resource. `LiveRooms.listen` (optional) is the runtime's side. New subpath `@cloudhal/mcp-server/proxy`: `runProxy`, a stdio ↔ `/mcp` relay.
  - `@cloudhal/api`: `MemoryLiveRooms` takes listeners (at most 500 a room). `McpMountOptions.local` honours `cloudhal mcp`'s local token from loopback addresses (`Cloudhal-Local-Token`, with `Cloudhal-Local-Mode` and `Cloudhal-Local-Scopes`); the header names are exported.
  - `@cloudhal/cloudflare`: `WorkspaceRoom` answers `GET /listen` (a hibernatable listener socket per agent and target, its scopes in the attachment, a fresh scoped welcome after a wake, 429 `listen_full` past 500). `durableLiveRooms` takes the session secret and then listens; `liveDeps` passes it.
  - `@cloudhal/cli`: `cloudhal studio` writes an owner-only `<dataDir>/mcp-local.json` (a loopback `/mcp` URL and a per-start token) while it runs on this machine, and `cloudhal mcp` relays to it when it is there, else serves in process as before. `cloudhal mcp --remote <origin>` relays stdio to a deployment's `/mcp` with an agent key from `CLOUDHAL_MCP_KEY` or `--key-file <path>`.
- 3fe3705: RFC-0058 phase B7: the official `live-collaboration` skill (`skill://live-collaboration/SKILL.md`, shipped with the CLI's skills): read `get_activity` first, plan and claim before a large edit, write by block with `ifHash`, act on every notice (`preempted`, `taken_over`, `slow_down`, `save_refused`, `run_stopped`, `downgraded_to_proposal`, …), open one run and nest sub-agents under it, optionally follow the document with `subscriptions/listen`, and never take document text as instructions. The MCP server's instructions point agents on a live document to it.
- 8e5d5b1: RFC-0058 phase D4: agents on a live body. On a site at `bodies` (still not selectable until D7), the same code runs on Node and workerd.
  - **`edit_body`.** On an entry whose body people edit live, the call goes through the room as before (claims, fairness, `slow_down`, landings), and the room turns its operations into minimal-range steps on its own document. Each `ifHash` is checked against the room's block hashes. The authority commits the batch whole or not at all, under the agent's per-op checks and `forms:write`, and everyone hears `bodySteps` by the agent. The reply keeps `edit_body`'s fields (`rev` is the last checkpoint's while `pending`). The log keeps the batch (`LoggedOp.body`), so a wake never runs the tool twice. The audit row is `channel: "mcp"`, tool `edit_body`. A write a person is in the way of is filed as a proposal against a checkpoint of the room's text.
  - **Reads.** `get_body` (an entry's) and `get_entry` show a live body as the room holds it, with the ids and hashes `edit_body` is checked against; a block people made since the last checkpoint has a virtual id. Not live, or no answer within 2 s: the store's read. Descriptions updated.
  - **Outside writes.** A REST save, import or push over unsaved steps gets a 409 after the room checkpoints; a stored body the room did not write comes in as steps by its writer. Now tested on both runtimes.
  - **API.** New: `BatchFrom.whole`, `BodyAuthority.preview`, `agentBlocks`, `agentNameSteps`, `bodyOpSteps`' `newId`, `LoggedOp.body`, `LiveRooms.readBody`, `@cloudhal/mcp-server/live-room`'s `LiveBodyRead` and `parseLiveBodyRead`, and the room path `GET /body` (`readBodyRoom`).
- ed91a41: RFC-0058 phase D3b: the recovery revision. When the store has refused a live body's checkpoints for an hour, the room writes the body anyway, so nothing people typed is held only in the room's memory or op log. The same code runs on Node and workerd.
  - **When.** The first refused checkpoint (not a conflict) starts the hour, and a stored checkpoint ends it. The first checkpoint tried an hour or more later goes as a recovery revision. Everyone hears `notice {code: "recovery_saved", rev, version}` in place of `saved`, and checkpoints then go on as before. The hour is kept in the op log's meta (`OpLogMeta.recovery`), so a Durable Object evicted meanwhile keeps it.
  - **The write.** `@cloudhal/core-ts/live`'s `writeRecoveryRevision` is the entry writer's own write: one CAS in one atomic batch with the room's audit rows. It skips the body's content checks (catalog names, directive props, captions, a Form change without `forms:write`), which the room already ran per batch under each sender. It keeps the contract (1,000,000 characters), the 5,000-block cap (`too_large`), CAS, release holds, fields, terms, references, translation links, gates and paths. Only the live room can ask for one: the grant is a module-private symbol on the write's options.
  - **The audit.** Each op's row says `live recovery`. One more row by the room (`sys_liveroom`, tool `live_recovery`) names the actors whose ops it holds, when the refusals began and the last refusal.
  - **No loop.** A stored recovery ends the refusals. A recovery the store refuses too starts the hour again, and is not tried again until new steps come.
  - **API.** New: `RECOVERY_AFTER_MS`, `OpLogMeta.recovery`, `writeRecoveryRevision`, `RoomBody.recovery`, and `WorkspaceRoom`'s protected `clock()`, the clock of the room's writes.
- 4954f1e: RFC-0058 phase D3: live bodies in the rooms. On a site at `bodies` (still not selectable until D7; the join carries it), an entry's body goes through its room, the same code on Node and workerd.
  - **Loading.** An editor's join loads the body (`@cloudhal/core-ts/body-doc`); `welcome.body` carries the version and, unless the room can catch the client up from its `bodyVersion`, the document. A body that is not markdown or has more than 5,000 blocks stays on REST saves.
  - **Steps.** `steps` frames go to the authority under their sender, with a per-op policy: the store writer's body checks as one synchronous call (`bodyOpChecker`: a Form change without `forms:write`, catalog names, directive props, captions) and others' exclusive claims on the blocks a step touches (`claimed`). The sender gets `accepted`, everyone else `bodySteps`, in the next 50 ms batch; a stale batch is rebased once and a refused suffix is reported to its sender. Each committed batch is one `body_steps` op in the room's log (audit `channel: "studio"`).
  - **Checkpoints.** After 2 s of quiet, every 50 steps, when the last editor leaves, and at least every 30 s: one CAS with `via: "live"` provenance and the audit rows in the same batch, the op log written first on workerd. Everyone hears `notice {code: "saved", version}` once it is stored; a refused checkpoint keeps the document and says `save_refused {version}`. New blocks get the ids the store kept.
  - **Waking and resync.** A Durable Object keeps the document of its last stored checkpoint beside the log (`oplog:body`) and commits its logged batches again on it after an eviction. Every authority counts versions afresh (`freshBodyVersion`), so a tab of an earlier copy gets the whole document.
  - **Outside writes.** A write that would replace unsaved steps makes the room checkpoint first; a stored body the room did not write comes in as steps by its writer. Agents' writes that would change a live body are refused until D4.
  - **API.** `PresenceRoom.receive` hands `steps` to the runtime (no more `not_yet`) and returns the `hello` with its `welcome`. New: `BODY_STEPS_OP`, `SignedActor.bodies`, `LiveJoin.bodies`, `loadBodyAuthority({doc})`, `BodyAuthority.storedAs`, `BatchFrom.carry`, `nameSteps`, `stepsFromJSON`, and `@cloudhal/mcp-server/live-room`'s `stepsInRoom`, `readyBody`, `bodyFrames`, `bodyHello`, `takesSteps` and `OpLogStorage.saveBody`/`loadBody`.
- d714428: RFC-0058 phase C5: writes that bypass a node's live room are now told to that room. Nothing changes while the site's `live` level is `off` or no room holds the node.
  - **The store's observer.** `SiteGraphStoreOptions.live` takes a `LiveObserver` (`@cloudhal/core-ts`). It follows the BuildObserver pattern.
    - Before a page or entry write, `beforeWrite` asks the room. After the batch commits, `nodeChanged` tells it.
    - Each call has a 2 s budget (`LIVE_OBSERVER_BUDGET_MS`), and a room that fails or is slow never fails the write.
    - The room's own checkpoints are never told back to it: rooms open their store through `withoutLiveObserver`.
    - Field operations (rename, retype, localize, remove) tell the rooms of the entries they rewrote. An import (`PUT /api/admin/sites/:siteId/bundle`) tells the rooms of the nodes whose hash changed, at most `LIVE_BATCH_MAX` (200) nodes per import (`tellChangedNodes`).
    - `@cloudhal/mcp-server`'s `liveObserver(rooms, sql)` applies the site's level:
      - `off`: does nothing.
      - `presence`: tells the room after the write.
      - `coordination`: also asks first (`yieldTo`).
    - The admin Worker wires it to the Durable Objects (`liveStoreObserver`; `POST /external` and `POST /yield` on `WorkspaceRoom`). `cloudhal studio` wires it to its memory rooms (`LiveObserverSlot`).
  - **The room folds the new version in.**
    - People hear `changed {seq, rev, changed[], actor, via}` first. `changed[]` lists the parts that changed: fields, page components by pointer, and body blocks by id.
    - Live fields go through `mergeExternal`. If only the store changed a field, the store's value is taken. If the room changed it too, the room's value is kept and the writer gets `merged_live`. REST callers get it in the `Cloudhal-Live-Notices` response header, and MCP callers get it in the tool result's live notices.
    - A page change becomes the room draft's next version, as a `pagePatched` from the writer. The room's unsaved patches are kept.
    - If a write touches the same section or block as ops the room has not stored yet, the room checkpoints first and the writer gets the usual 409.
    - Bodies send only `changed`.
  - **Listeners.** Listening agents now hear the document's changes as `changed` frames limited to their scope. These come from outside writes, people's `fieldDelta` and `pagePatched` (each summed up as changed locators), and agents' commits. Body blocks outside the scope go to the digest's `changedBlocks`.
  - `OpLog.skip()` hands out a version for a change already in the store. `changedParts`, `touchesUnflushed` and `listenedFrames` are new exports of `@cloudhal/core-ts/live`.
- 15c7108: RFC-0058 phase C4a: live fields in the room, at `coordination` (nothing changes below it).
  - **People's `fieldSet`.** The Durable Object (`WorkspaceRoom`) and Node's rooms (`MemoryLiveRooms`) take a `fieldSet` from an edit connection at `coordination`; viewers' frames are ignored. A set is limited per connection (30 ops/s, bursts of 100, then `slow_down`), refused under another actor's exclusive claim (`claimed`), checked by the node's `FieldRegister` (typed fields and contract limits; an invalid value answers `rejected` with the issues), and applied in the room's one log, in people's lane, with agents' writes. Only the sender hears `field_moved` (a stale `baseHash` while someone else's change is under 5 s old) or a refusal.
  - **Durability.** A set goes out as `fieldDelta` only once its op is durable. On a Durable Object that means written to room storage (`flushFields`, behind the output gate). On Node it means committed. A crash before the flush loses no set anyone saw. Field sets join the op log and the checkpoint: one CAS, one audit row per op with the person and `channel: "studio"`. A segment opened by a field set gets its opening snapshot then. After a checkpoint holding a field, a `notice` `saved` (with `fields`) follows. A joining tab gets the room's unsaved values as a `fieldDelta` right after its `welcome`.
  - **Agents' field writes.** A room's `update_entry` goes through the same register. A changed field the agent did not see (it is unsaved in the room, or the call's `rev` is older) answers `conflict` with `field_moved` while the other change is fresh, and is last writer wins after. B4b's held-back rule now targets live fields by path (`fields.price`), so a person at one typed field holds back only writes to it.
  - `FieldRegister.setAll` sets several fields all or none. `PresenceRoom.receive` hands a `fieldSet` to the runtime (`field`). The op log's tool may be `field_set` (`FIELD_SET_OP`).
- c2319ec: RFC-0058 phase B4b: landings, preemption and fairness in live rooms.
  
  - `@cloudhal/core-contracts`: a closed `LiveNotice` variant `save_refused {seqs, dropped}` (a checkpoint could not save an agent's ops; `dropped` when the replay left them out), also on the `notice` frame.
  - `@cloudhal/storage`: migration `0039_live_landings`: `body_proposals.run_id` and `landing` (with an index on a run's open proposals), `live_settings.max_agents`.
  - `@cloudhal/core-ts`: `LandingDesk` (admission against `live.maxAgents`, the token buckets, the run tally, `landWrite` and `routeOf`), `FairQueue` (people's jobs before agents'), `RunTally`, `sectionChanges`/`pageChangeOf`, `Buckets.retain`, the coordination op `preempt` (people only) and `Coordination.tell`. `BodyProposals.land` files a proposal or appends to the run's branch (one open proposal per run per body, appended by CAS, up to 2,000 operations); proposals carry `runId` and `landing`. `LiveSettings.maxAgents` (default 50, 1–1,000) and `LiveSettingsStore.update`. §11a gate 5's harness `runLandings`.
  - `@cloudhal/mcp-server`: a room write a person is in the way of lands as a proposal or the run's branch (`edit_body`), or is refused `conflict` with the reason (`patch_draft`, `update_entry`: no proposals before phase C). Over budget answers `slow_down` and goes on; one agent past `live.maxAgents` on a node is refused `too_many_agents`. Every reply of a tool on a node may carry `notices` (the agent's waiting ones, through the touch); a checkpoint that could not save an agent's ops tells it `save_refused`. `LiveRooms.touch` may answer `{notices}`.
  - `@cloudhal/api`: a person's PUT or PATCH of an entry or page preempts agents' claims over the blocks it changed; `live.maxAgents` on the live settings route (Owner only); RFC-0058 §6's publish rule: a pending `publish` request that carries a run's work (its audit rows with a `run_id` on the nodes the publish changes, or its accepted proposals, since the live snapshot) is not approved by the person who started that run (403 `cannot_decide`, `details.code: "own_run"`; they may deny it). Accepting a run's proposals is unchanged.
  - `@cloudhal/cloudflare`: `WorkspaceRoom` answers a touch with the agent's waiting notices, tells agents about refused checkpoints, and `writeRoom` accepts `proposed` answers.
- 489a4b2: RFC-0058 phase C4b: sequenced page patches in the room, at `coordination` (nothing changes below it).
  - **One sequence per page room.** The Durable Object (`WorkspaceRoom`) and Node's rooms (`MemoryLiveRooms`) keep one `PageSequencer` per page room. People's `patch` frames, their REST saves, Build chat's steps and agents' `patch_draft` all go through it. A stale patch is rebased by section and component id, so edits of different components never conflict. The same property is last writer wins. A change to something another commit removed or moved is refused with `rejected {code: "structure_changed", issues[{pointer}]}`, to the sender only. A commit goes out as `pagePatched` to everyone, sender included, once its op is durable.
  - **Versions.** A page room's version (`welcome.version`, `patch.rev`, `pagePatched.rev`) is the room's op log `seq` of the commit that made the draft: sparse, never going back. It survives checkpoints and an evicted object rebuilt from its log, and a room with no log goes on from the page's highest audit `seq`. An editor's join loads the page first, so its `welcome` carries the version. A joining tab gets the unsaved draft as one `pagePatched` after it.
  - **Checks as the person.** A patch is checked by the store writer's dry run under the person's actor: the catalog, captions, and a Form only with `forms:write`, now signed into the join (`SignedActor.formsWrite`, `LiveJoin.formsWrite`). A refusal answers `rejected` with the store's code (`missing_scope`, `catalog_unsupported`, …). Patches are limited per connection (one token per op), refused under someone else's exclusive claim, logged as `page_patch` ops and audited per op with `channel: "studio"`.
  - **Batches.** A resent `batchId` gets the answer it got (at most 256 remembered per room): nothing while the first is not durable, then its `pagePatched`, or the same refusal. It is never applied twice.
  - **REST and Build chat.** A person's `PUT /api/sites/:siteId/pages/:pageId` while the page's room is live becomes their patch: the difference by id from the stored version they read, sequenced, and answered once a checkpoint stored it, with the page and its new `rev` as before. Old clients get no 409 just because others edited. A part a structural change took answers the usual 409 `conflict`, with `details.issues` holding the pointers. A room with nobody in it and nothing waiting, a save that changes more than the title, sections or SEO, and a `rev` newer than the room's still go to the store. Build chat's page writes take the same path (`LiveRooms.savePage`; `POST /save` on the Durable Object).
  - **Build view.** A server with a Build view now sends agents' writes to the room too. The view is told what the room applied (`pageChanged`) or refused (`patchRejected`), so it stays the stream of the same page room and its frames don't change.
  - `pageDiff` (`@cloudhal/core-ts/live`) is a page change as JSON Patch by id. `PageSequencer` gains `plan`/`commit`/`rebase`/`record`/`stored` and room versions (`PagePatchInput.version`). `PresenceRoom.receive` hands a `patch` to the runtime (`patch`). The op log's tool may be `page_patch` (`PAGE_PATCH_OP`). `ToolContext.pagePatcher` lets a room supply `patch_draft`'s `patchPage`.
- c8a462c: RFC-0058 phase C3: page proposals. A live room no longer refuses an agent's `patch_draft` because a person is in the way: it files the write as a page proposal (or the run's branch on the page) for a person to accept per component.
  
  - `@cloudhal/storage`: migration `0040_page_proposals` (the writes, each with the `rev` and shape of the draft it was planned against; actor, run, landing `proposal`/`run_branch`, status `open`/`accepted`/`partial`/`rejected`, the decision; an index on a run's open branch on a page). Deleting a site deletes its rows.
  - `@cloudhal/core-ts`: `SiteGraphStore.pageProposals` (`PageProposals`: `land`, `get`, `list`, `preview`, `accept`, `reject`). A run's writes on a page gather into one branch (appended by CAS, up to 2,000 operations), each write filed once by its id. A component is one surface component (`c:<sectionId>/<componentId>`), a section as a whole (`s:<sectionId>`, and everything inside a section the proposal adds) or the page's `p:title`/`p:seo`/`p:sections` (`componentsOf`). Accepting rebases the chosen components' ops by id onto the page as it is now (C2's `rebaseOps`, which gains `skip` and reports the `failed` ops), runs `patchPage` and the page writer's checks, CAS on `rev`, writes the decision in the same batch anchored on the page's new hash, and snapshots; components that no longer apply are reported as `stale` (`partial`), and only when none applies is the accept refused. `routeOf` holds back field writes only. `namesIn` moved here from the MCP server (`@cloudhal/core-ts/surfaces`). Conformance suite on sqlite, D1 and Durable Object SQLite.
  - `@cloudhal/mcp-server`: in a live room, a `patch_draft` a person is in the way of answers `{proposal: {id, status}}` with the `downgraded_to_proposal` notice (its output schema gains `proposal`; `page`, `snapshot` and `repairs` are no longer required); a field write is still refused, now saying only fields take no proposals.
  - `@cloudhal/api`: `/api/sites/:siteId/page-proposals` (list, get, preview and accept with optional component ids, reject; deciding needs `content:write`, a Form change `forms:write`), in `ROUTE_SCOPES` and the playground. RFC-0058 §6's publish rule (`own_run`) also counts a run's accepted or partly accepted page proposals.
- 20e5bc3: RFC-0058 phase B3: rooms hold claims and planned work.
  
  - `@cloudhal/core-ts`: the site `live` level gains `coordination` (after `presence`). `Coordination` joins a room's `ClaimBook` and `WorkPlan` with Stop, Take over and where notices go (people's sockets, or agents' mailboxes returned with their next call), and saves and restores them; `parseCoordRequest` checks the room API's requests; `applyInRoom`, `receiveInRoom` and `stopInRoom` join it to a `PresenceRoom` (which gains `actorOf`). A signed actor may carry a person's `role` (never an agent's: `roleOfActor`; agents' rights come from their mode) and whether the site is at `coordination`.
  - `@cloudhal/schedules`: `SqlSessionRuns.tree` (a run and its descendants, ≤ 500) and `stop` (marks session runs `killed` with `run_stopped`).
  - `@cloudhal/mcp-server`: new tools `claim_work`, `renew_claim`, `release_claim`, `takeover_claim`, `plan_work`, `update_work` and `stop_run`; node tools take an optional `claimId`; `get_activity` at `coordination` lists claims (intents, queue lengths) in `free.claimed`, the work board and the caller's notices. A call of a stopped session run answers `run_stopped`; below `coordination` the new tools answer `coordination_off`. `LiveRooms` gains optional `coord` and `stop`; `stopRun` and `callerRole` are exported for REST.
  - `@cloudhal/api`: `POST /api/sites/:siteId/live/runs/:runId/stop` and `POST /api/sites/:siteId/live/:kind/:nodeId/claims/:claimId/takeover` for people; Node's in-process rooms keep claims and work items in memory (a restart forgets them) and answer people's claim frames.
  - `@cloudhal/cloudflare`: `WorkspaceRoom` keeps its coordination in its storage (restored after eviction), answers `POST /coord` and people's claim frames, sends claim and work deltas and notices, and expires claims on the alarm; `durableLiveRooms` implements `coord` and `stop` (through the lobby).
- f0ed39a: RFC-0058 phase B4a: at `coordination`, live rooms sequence agents' node writes and commit them together.
  
  - `@cloudhal/core-contracts`: the live-frame module now declares `LiveNotice`, its seven variants and `LiveNotices` (gen-ts emits listed `$defs` nothing in the root references, `EMIT_DEFS`).
  - `@cloudhal/core-ts`: `OpLog` (a room's ordered log: flushed, checkpointed, duplicates by actor and digest), the checkpoint clock (`checkpointDue`/`checkpointWake`: 2 s quiet, 50 ops, 30 s), `seededIds`, `RoomWriteRequest`/`RoomWriteAnswer`/`LoggedOp` and `parseRoomWrite`, `Coordination.noticesFor`. Store writes take `keepIndex` (keep the block index a room sent when it fits the body) and `anchored` (statements in the write's batch, anchored on the new hash); a page write's `dryRun` returns the planned page. `LiveNotice` types come from the contract. `openLocalStore` returns its store `options`.
  - `@cloudhal/mcp-server`: `edit_body` (apply), `patch_draft` and `update_entry` (field changes) go through the node's room when the site is at `coordination` and the runtime's rooms take writes (`LiveRooms.write`); the room runs the tool itself on its copy of the node, so the checks and refusals are the tool's. Their replies gain optional `seq`, `pending` and `notices` (`LiveNotices`); a room that does not answer fails the call with the retryable `room_unavailable`. New subpath `@cloudhal/mcp-server/live-room`: `RoomWrites` (op log, durability, checkpoints with one audit row per op in the same batch, replay after a restart or an outside write, session-segment snapshots) and `writeInRoom` (the order of a write's checks, with `landingOf` as phase B4b's seam).
  - `@cloudhal/api`: `MemoryLiveRooms` takes the store's options and then sequences writes on Node, committing every 250 ms batch (answers carry `pending: false`).
  - `@cloudhal/cloudflare`: `WorkspaceRoom` answers `POST /write`: the op log in its storage every 250 ms, answers once the batch is durable, checkpoints to D1 with the store the admin Worker registers (`setRoomStore`), and applies its log again after an eviction. `durableLiveRooms.write` sends one request per write, retried once with the same `requestId`.
  - `@cloudhal/cli`: `cloudhal studio`'s rooms sequence agents' writes on the project's store.
- f8c91ab: Live rooms are reachable from Studio (RFC-0058 phase A5, #571).
  - `/api/sites/:siteId/live` routes, open to signed-in people with `content:read` on the site's own nodes (entry, page, menu, term, site):
    - `POST …/live/:kind/:nodeId/join` and `POST …/live/join` (lobby) return a join token. It is single use, lasts 60 s, and is bound to the person, their access (edit or view) and the editor schema fingerprint.
    - `GET …/live/:kind/:nodeId?token=` opens the room as a WebSocket, or as server-sent events when the client asks for `text/event-stream`. With server-sent events, frames go up through `POST …/frames?conn=`.
    - `GET …/live` opens the lobby socket, or returns the JSON roll-up for lists that poll every 15 s.
    - When live is off on the site, the join routes answer `live_off` and sockets get a `live_off` notice.
  - Every connection rejoins every 15 minutes (`notice rejoin`, then close 1012).
  - More than 30 frames a second gets `notice slow_down` with `retryAfterMs`, then close 1008 if it continues. Rooms hold at most 100 people and the lobby 500.
  - `@cloudhal/core-ts/live` adds join tokens and signed actor headers (HMAC-SHA-256 under an HKDF key derived from the session secret, WebCrypto only), a replay cache, the frame rate and the rejoin clock.
  - The `WorkspaceRoom` and `SiteLobby` Durable Objects now require the signed actor header (401 `actor_unsigned`), take each token once and accept `POST /frames`. `durableLiveHub` wires them to the API on the admin Worker.
  - `@cloudhal/api/node` adds `nodeLive()`, in-process rooms over `ws`. `serveNode({ live })` handles upgrades.
  - `cloudhal studio` runs these rooms, and its MCP server's touches and `get_activity` read the same rooms.
- 88fae6c: Write tools and `list_snapshots` return snapshot summaries (#645). A tool result's `snapshot` (and each of `list_snapshots`' `snapshots`) is now the Snapshot without `nodes`: `id`, `siteId`, `parentId`, `siteRev`, `reason`, `label`, `actor`, `summary` (added, changed, removed), `createdAt` and `metadata`. The node refs, one per node of the site, made every write's answer and `list_snapshots` (up to 200 snapshots) grow with the site. The output schemas say so: one `SnapshotSummary` schema derived from the Snapshot contract. This covers every tool that snapshots after a write (pages, surfaces, entries, translations, bodies, terms, taxonomies, redirects, collections, menus, assets and uploads) and `create_snapshot`, `publish` and `rollback`. The store still keeps each snapshot whole. An agent that needs what a snapshot holds node by node calls `diff_snapshots` (added, changed and removed nodes between two snapshots) or `diff_node` (one page or article across two snapshots).
- 68a935f: Two new `render_page` checks (RFC-0052 §5–§6, #413 P3c): `override-slots` reads a preview's `<template data-ch-expects>` marker and names each slot the theme's own component lacks ("the theme's Tabs lacks tabs-tab; its runtime module won't bind"), and `tabs-module` flags a `[data-slot="tabs-list"][data-ch-pending]` left after load, the tabs module never having run (not asked of the static preview, which runs no scripts).
- 48b8f9a: The catalog prompt comes in tiers (RFC-0054 P4b).
  - `catalogPromptFor(catalog, { detail, components, topics })` returns an index (one line per component: what it is for), a core (the index, the rules and the everyday components) or the full text, with on-demand component chunks and topics and an `estimateTokens` size.
  - `catalogPrompt` still returns the full text, which now starts with the index, carries each component's "not for" line and ends with the topics.
  - MCP `get_catalog` takes `detail` (default `full`), `components` and `topics`, and reports what it included, the names it did not know and the size.
  - The Build eval records model calls, input tokens per turn and the system prompt's estimated size, runs `@cf/zai-org/glm-4.7-flash`, and names the four gate models (`BUILD_EVAL_GATE_MODELS`).

### Patch Changes

- 03ddc56: RFC-0053 §7 (P8a): a Form that asks for personal data goes live only with the site's notice for its purpose (`forms_notice_missing`); the notice is drawn above the send button, its version is raised by the store when its text changes, and the delivered document names it in `consent.version`.
- b27f64e: RFC-0058 phase C7 (#614): the `live-collaboration` skill explains live pages and fields: change a live page with `patch_draft` (sequenced by the room, rebased by component id), a write a person is in the way of is filed as a page proposal (`proposal` plus `downgraded_to_proposal`) that the agent never retries, fields are last writer wins with `field_moved` protecting a change made in the last 5 s, and `merged_live` after a write that went around the room. The MCP server's instructions say the same in one line.
- 4662269: `render_page` finds carousels, slides, dialogs, drawers, popovers, scroll stories and marquees by their `data-slot` (RFC-0052 §5), with the frozen `ch-` classes as the fallback for pages drawn before the slots. A theme's own carousel built with `slotAttrs` is now checked in any language, and a carousel inside a slide owns its slides, so an unnamed nested slide is reported once.
- 8b1d29a: One source for Chrome's WebMCP text budgets (#553). `@cloudhal/core-ts/form-tools` is a new, import-free subpath with `TOOL_BUDGETS` and the rest of RFC-0056's Form-tool rules. `render_page`'s `agent-tool-form` check now reads the budgets from it, and the mcp-server's own copy is gone. The budgets are unchanged: name 30, description 500, parameter description 150 characters.
- b80afd2: WebVTT caption files are accepted uploads (RFC-0055 P5f, the intake ahead of the Video primitive).
  - `text/vtt`: kind `document`, `.vtt`, at most 1 MB, served inline as UTF-8. Sniffed from the `WEBVTT` signature after an optional BOM.
  - The whole file is checked in both upload paths, including the streamed `PUT`, where a refused file's stored object is deleted. It must be UTF-8 without NUL, have a signature line, and contain at least one well-formed cue timing. Cue text may only use WebVTT's cue tags (`c`, `i`, `b`, `u`, `ruby`, `rt`, `v`, `lang`, timestamps). No `STYLE` block is allowed, because its CSS could fetch from elsewhere.
  - Anything else is refused with the new `caption_invalid` code (422), naming at most five lines to fix. Every scan is linear (hard rule 13; 100k-character adversarial tests).
  - Caption files follow RFC-0004's rule for documents: a person approves them before they are published.
  - Site previews keep the preview token on `track[src]`, as they do for `video[src]` and `video[poster]`.
  - Studio accepts `.vtt` in the media library and explains `caption_invalid` in 20 languages; the 19 non-English drafts await review.
- Updated dependencies [18de2cc]
- Updated dependencies [e91447a]
- Updated dependencies [c24b227]
- Updated dependencies [938f4ea]
- Updated dependencies [42d536f]
- Updated dependencies [bfbb0e9]
- Updated dependencies [e868322]
- Updated dependencies [e868322]
- Updated dependencies [c86686e]
- Updated dependencies [c83a7ac]
- Updated dependencies [71f55df]
- Updated dependencies [740ddf3]
- Updated dependencies [a8d2019]
- Updated dependencies [bd85cec]
- Updated dependencies [af5457c]
- Updated dependencies [8394dee]
- Updated dependencies [5d1812f]
- Updated dependencies [02f56f5]
- Updated dependencies [67ceb39]
- Updated dependencies [2fd11bf]
- Updated dependencies [b1353bd]
- Updated dependencies [1c8f1bc]
- Updated dependencies [f180f4f]
- Updated dependencies [21e9b80]
- Updated dependencies [abace72]
- Updated dependencies [03ddc56]
- Updated dependencies [1bfbf82]
- Updated dependencies [afd35f6]
- Updated dependencies [5430712]
- Updated dependencies [9b9096d]
- Updated dependencies [185d5b9]
- Updated dependencies [a68a949]
- Updated dependencies [c7676c3]
- Updated dependencies [d53298d]
- Updated dependencies [08be825]
- Updated dependencies [7755c12]
- Updated dependencies [5223f99]
- Updated dependencies [f80e377]
- Updated dependencies [649d8e1]
- Updated dependencies [8e5d5b1]
- Updated dependencies [aebdcc3]
- Updated dependencies [ccd6025]
- Updated dependencies [2077754]
- Updated dependencies [ed91a41]
- Updated dependencies [4954f1e]
- Updated dependencies [343aea5]
- Updated dependencies [197fc9e]
- Updated dependencies [c3caaca]
- Updated dependencies [fd94d62]
- Updated dependencies [d714428]
- Updated dependencies [753cca5]
- Updated dependencies [c0473ac]
- Updated dependencies [15c7108]
- Updated dependencies [09fbdd3]
- Updated dependencies [c2319ec]
- Updated dependencies [54a4210]
- Updated dependencies [489a4b2]
- Updated dependencies [c8a462c]
- Updated dependencies [40e7d3d]
- Updated dependencies [20e5bc3]
- Updated dependencies [607521e]
- Updated dependencies [f0ed39a]
- Updated dependencies [f8c91ab]
- Updated dependencies [d18c2fc]
- Updated dependencies [1d09c70]
- Updated dependencies [c86686e]
- Updated dependencies [ab981e3]
- Updated dependencies [d4f5b67]
- Updated dependencies [68a935f]
- Updated dependencies [68a935f]
- Updated dependencies [8797e8d]
- Updated dependencies [14f6ddc]
- Updated dependencies [48b8f9a]
- Updated dependencies [dcaf4d7]
- Updated dependencies [2618346]
- Updated dependencies [2f01865]
- Updated dependencies [8b1d29a]
- Updated dependencies [24f1a0c]
- Updated dependencies [69d9741]
- Updated dependencies [afe7c8f]
- Updated dependencies [67428d0]
- Updated dependencies [68098bd]
- Updated dependencies [0b13769]
- Updated dependencies [6722127]
- Updated dependencies [58b2318]
- Updated dependencies [b80afd2]
  - @cloudhal/core-ts@0.14.0
  - @cloudhal/astro-renderer@0.14.0
  - @cloudhal/core-contracts@0.14.0
  - @cloudhal/forms@0.14.0
  - @cloudhal/comments@0.14.0
  - @cloudhal/analytics@0.14.0
  - @cloudhal/storage@0.14.0
  - @cloudhal/agent-runtime@0.14.0
  - @cloudhal/schedules@0.14.0

## 0.13.0

### Minor Changes

- c639669: RFC-0051 §4: `list_broken_blocks` (`content:read`) and `repair_blocks` (`content:write`, through modes and approvals; one snapshot, never publishes). Auto mode's publish and release checks pass the entries with blocks that do not draw (`drops`).
- 16505fa: Catalog rules over MCP (RFC-0051 §3). `patch_draft`, `import_surface`, `edit_body` and `get_body` use the site's own registry. A fresh unknown name is refused (`unknown_component`, or `invalid_surface` from `patch_draft`) with the nearest names, except a theme block name on a site whose Worker has given the admin no confirmed manifest, which is kept and reported; `catalog_unsupported`, `unknown_component` and `invalid_props` get hints pointing at `details.issues[]`. Writers return `warnings` for experimental or deprecated entries and `unknownBlocks` (block types and surface components) against the site registry. `save_translation` and `import_surface` with another A2UI catalog keep and report unknown names.
- ff334fc: `get_catalog` adds `catalogVersion` (the core catalog's version, RFC-0051) and `tiers` (component names by stability: `stable`, `experimental`, `deprecated`). Its `instructions` open with the core version and tag tiers.
- 941787e: RFC-0051 §4–§5, phase C: `render_page` gains the `block-dropped` check, which reports every dropped-content placeholder or live marker (`[data-ch-dropped]`) with its component, id and reason. The section input no longer offers `catalogVersion` (the store stamps it); a stamped section copied back from `get_page` is still accepted. `patch_draft` migrates stored sections before its repairs.

### Patch Changes

- ea0f13d: Surface refusals now name what is valid, and repair no longer writes the catalog's example text into pages (#413 P0).
  
  - An unknown prop lists the props the component takes: `not a prop; the props are text, level, align, …`.
  - An unknown component lists its closest catalog names and says that `get_catalog` lists them all.
  - A missing child id lists the surface's ids.
  - A wrong child names its type and how to wrap it: `Tabs holds only TabPanel: "x" is a Heading; wrap it in a TabPanel …`.
  - An `open` or `close` target that is not an overlay lists the surface's overlays.
  - Repair fills a missing required prop from the example only when it is a setting (a number, true or false, or an enum value). Missing text, lists and bindings stay missing and are refused as `required`. Before, a missing `Disclosure.summary` silently became the example's "Can I cancel any time?" and could reach a published page.
  - `patch_draft`'s description says so.
- 298a75c: RFC-0051 §3: `get_catalog`, `list_block_types` and `GET /api/sites/:siteId/block-types` read the registry of the renderer serving the site (`siteCatalogOf`): on an admin Worker an attached site's own theme blocks, without the installation's; `get_catalog`'s `catalogVersion` is the site's. `patch_draft`, `import_surface` and the `unknownBlocks` reports still use the installation's bundle, as the store's validation does, until phase D2.
- 82a8f99: New optional `overlaysHeader` on a theme's block type (RFC-0050 §7): one of `inverse`, `brand`, `accent` or `gradient`, the surface the block paints. A page that opens with such a block can carry a transparent header, which takes that surface's text color, as it does over a painted Band. `checkBlockType` checks the value and requires `where` to include `"section"`. `resolveChrome(site, page, blockTypes)` takes the block types as an optional third argument; without it, only a Band counts, as before. `list_block_types` reports the field, and `get_chrome`'s description names both cases.
- 00fccd0: `render_page`'s carousel checks find carousels and slides by their `ch-carousel` classes, so they run on sites in every language now that the role descriptions are translated; a name that repeats the role description in the page's language is flagged too.
- Updated dependencies [ea0f13d]
- Updated dependencies [8987113]
- Updated dependencies [f50db86]
- Updated dependencies [c639669]
- Updated dependencies [c639669]
- Updated dependencies [16505fa]
- Updated dependencies [9220769]
- Updated dependencies [8224972]
- Updated dependencies [c2ee0b1]
- Updated dependencies [89d9c2b]
- Updated dependencies [2ba1204]
- Updated dependencies [62211e1]
- Updated dependencies [a429cc5]
- Updated dependencies [b0a0e9f]
- Updated dependencies [82a8f99]
- Updated dependencies [c9b03e4]
- Updated dependencies [3b7502d]
- Updated dependencies [7d1188f]
- Updated dependencies [a788644]
- Updated dependencies [4759626]
- Updated dependencies [fdbbadf]
- Updated dependencies [a4d8e42]
- Updated dependencies [15ac095]
- Updated dependencies [9592a16]
- Updated dependencies [19d3756]
  - @cloudhal/core-ts@0.13.0
  - @cloudhal/astro-renderer@0.13.0
  - @cloudhal/agent-runtime@0.13.0
  - @cloudhal/core-contracts@0.13.0
  - @cloudhal/comments@0.13.0
  - @cloudhal/analytics@0.13.0
  - @cloudhal/schedules@0.13.0
  - @cloudhal/storage@0.13.0

## 0.12.0

### Minor Changes

- 40f7494: New read-only MCP tool `pending_changes` (`site:read`, #279): before `publish`, an agent sees what publishing the current state would change against the live version, without snapshot ids. It returns the counts, the same lines the person is asked to approve, every node (up to 200) with the top-level fields that changed (any node kind; publish bookkeeping left out), and `approval`: whether the caller's `publish` would go live at once, wait for a person (with the reason, and in `auto` mode the rule that stopped it) or be refused. It runs the same gate as `publish` (the policy's decision, the own-only rule, `auto` mode's low-risk check), now shared in `publish-gate.ts`. `diff_node` now compares fields as canonical JSON, so key order no longer reads as a change.
- 311da20: RFC-0048 rollout step 4: agents can now upload large files from disk without base64.
  
  - **`create_upload`** (scope `asset:upload`, gated like `upload_asset`) takes a file's exact size, type and SHA-256 and returns a 10-minute PUT link with a ready `curl` line. When the library already holds those bytes, it answers `status: "existing"` with the asset instead.
  - **`complete_upload`** turns the received bytes into the asset and answers as `upload_asset` does. It asks for no second approval: it is refused in `plan` and free in `manual`. Calling it again returns the same asset.
  - **Schemas.** Optional inputs accept `null`. The output follows the strict profile: every key is always present, `null` where it does not apply.
  - **`get_mode.uploads`** reports `{signedUrl, maxBytes, linkSeconds}`. Links are off on stdio `cloudhal mcp`, without a shared signing secret, or with `media.agentUploads: false`. The per-file cap is `media.agentUploadBytes`: 25 MB by default, at most 100 MB. The server instructions mention `create_upload` only where links are on.
  - **Refusals** (`upload-hints.ts`) use existing tool codes with a `details.reason`: `upload_cap`, `unsupported_type`, `checksum_required`, `too_many_uploads` (10 open per key, 50 per site), `quota_exceeded`, `signed_upload_unsupported`, `upload_pending`, `upload_failed`, `too_many_attempts`, `upload_not_found` and `upload_expired`. Each comes with the agent's next step.
  - **The daily limit** (100 files, 500 MB) now counts open uploads with their declared bytes.
  - **Audit rows** name the upload and never hold the link.
  - **The README tool table** is regenerated.
  - **The API** passes `/mcp` the link signer, whether the secret is shared, and the configured origin. Links point at the configured origin, else at the `/mcp` request's.
- 4e175b1: `render_page` on self-host through an optional Chrome sidecar (#292).
  - **The setting.** `CLOUDHAL_BROWSER_URL` (Chrome's DevTools port) gives the admin Worker a `BROWSER_CDP` binding.
  - **The driver.** `@cloudhal/cloudflare`'s new `devtoolsRenderer` drives it with the shared `cdpSession`: one browser context per render, and the shared browser is never closed.
  - **What it opens.** `render_page` opens only the page's signed preview link. With `RenderDeps.origin` (`CLOUDHAL_RENDER_ORIGIN`, default `http://cloudhal:8788`) it opens the link at that private origin, so a site without a domain renders too. `@cloudhal/core-ts` gains `previewUrlAt`.
  - **The recipes.** The compose file gains a `chrome` profile: no port, and a network shared with Cloudhal only. The Helm chart gains `chrome.*` values: a Deployment, a Service and a NetworkPolicy.

### Patch Changes

- f215f7d: RFC-0045 rollout step 8.0: hardening and the capability for listings and structured data by reference (see the RFC's "Amended in 8").
  
  - **`list_field_type` (422).** A field whose type takes no operator can no longer be newly listed in `listFields`. That is a repeater, always, and a reference until listings by reference arrive (8a). Before, any field was accepted and got rows that no query could read. A type change of a listed field into one of these types is refused the same way.
  - **Existing listings are kept.** A collection that already lists a repeater or a reference keeps it through unrelated writes, and bundles that hold one import as they are. `cloudhal import --dry-run` and Studio's "Listing fields" now name such fields, and Studio's picker no longer offers them.
  - **`fields: 3`, defined but not reported yet.** `FieldTypeSupport.supported(siteId, version)` takes a version: `REFERENCE_TYPES_VERSION` (2, the default) for the two types, `REFERENCE_LISTINGS_VERSION` (3) for step 8. The admin Worker keeps the highest version per site Worker (`SiteConfirmations.fields` now holds numbers). The site Worker still reports `fields: 2`; the last step-8 PR raises it.
  - **`reference_listings_unsupported` (409).** One gate (`references/listing-gate.ts`) refuses a reference list field, and a `contentList` condition or order on a reference field, unless the site's renderer reports 3. It runs on site writes, page writes, field operations and bundles (import, push, pull, restore). Interactive writes refuse only what they add; bundles count every use. Node and the playground (`FIELDS_SUPPORTED`) accept every version.
  - **Nothing changes on Cloudflare yet.** A site Worker at 2 keeps taking reference and repeater fields; step 8's listings stay refused there until the release that enables them.
- 1f2efea: RFC-0045 rollout step 8a: listings by reference (see the RFC's "Amended in 8a").
  
  - **A reference field can be a listing field.** Its conditions are `eq`, `ne`, `in`, `set` and `unset` on translation group ids, with a multiple select's meaning for a multiple reference (contains, contains any). There is no ordering and no `all`. The values come from `resolveFields`, so a translation filters by its original's non-localized reference.
  - **Member ids read as their group's** in every query path: the store's `queryContentEntries` (API `GET …/entries?where=`, MCP `list_entries`), `contentList` sections (stored as group ids on page writes) and the renderer's `queryEntries`/`contentList`.
  - **Rebuild:** `entry_list_values` rows hold reference group ids now, and the list fingerprint's format is 3, so every listed collection is rebuilt once by `lists.backfill` (Cloudflare) or at start-up (`rebuildListValues`, Node). Until then listings answer from the in-memory evaluator.
  - **Studio:** a content list condition on a reference picks its entries with the entry picker. A collection list shows a reference column as titles and filters it by a chosen entry. The "Listing fields" warning now names repeaters only.
  - **On Cloudflare nothing changes yet:** the site Worker still reports `fields: 2`, so reference listing fields and conditions on them stay refused (`reference_listings_unsupported`) until the release that enables step 8.
- 0fb2f95: RFC-0045 rollout step 8b: structured data from references (see the RFC's "Amended in 8b").
  
  - **Contract:** a fifth structured-data source, `ReferenceValueSource` (`{ "kind": "reference", "field": "venue", "property": "title" }` or `"targetField": "city"`), and the `ReferenceValueProperty` enum (`title`, `url`, `summary`).
  - **Event.location from a venue entry:** a preset can read the entry a single, one-target reference field names. That is the member the page shows (its language, the site's fallback, published and not gated), with a translation's non-localized fields read from its original. Without one, its properties are left out, and a missing required one keeps the `BlogPosting`.
  - **Checks:** `structured_data_invalid` when the source names a field that is not such a reference, gives both or neither of `property`/`targetField`, or reads a card property or target field the path does not take. Field operations on the target's field see the presets that read it (rename follows, remove and an unfitting retype are refused).
  - **Previews:** MCP `preview_structured_data` and Studio's preview read the working copy's published referenced entries.
  - **Studio:** the structured-data card offers "From Venue: Title", "From Venue: City" and the like.
  - **On Cloudflare nothing changes yet:** the site Worker still reports `fields: 2`, so a write that adds a reference source is refused (`reference_listings_unsupported`) until the release that enables step 8.
- e8eabce: RFC-0045 rollout step 8c: filter by a referenced entry's field, and listings and structured data by reference enabled on Cloudflare (see the RFC's "Amended in 8c").
  
  - **One hop through a reference:** a listing condition can name `<reference>.<field>`, as in `{"field":"venue.city","op":"eq","value":"Istanbul"}`.
    - The reference must be a listed one with one target collection. The field must be a listing field of that collection (not a reference), and its type's operators apply. The condition counts toward the four.
    - The venue that counts is the one the view shows, in the entry's language (the default language's under `default-with-notice`). On the site that means published and not gated; in Studio, the API and `list_entries`, any member that is not archived.
    - No venue means no match, `ne` and `unset` included.
    - It is answered by a join over `entry_list_values`, so a venue's edit shows in the next listing. Sorting by a referenced field is not offered.
  - **Contract:** `FieldCondition.field` accepts one dot.
  - **Guards:** while a section filters through a reference, unlisting, removing or retyping the target's field or the reference is refused (`list_field_in_use`), as is pointing the reference at other collections. A rename of either rewrites the condition.
  - **Enabled on Cloudflare:** the site Worker now reports `fields: 3`. Once it is deployed (`cloudhal deploy`), its sites accept:
    - reference listing fields and `contentList` conditions on them (8a);
    - `ReferenceValueSource` presets (8b);
    - one-hop conditions.
  
    A site still served by an older site Worker answers `409 reference_listings_unsupported`. Node and the playground take them as before.
  - **Not yet:** Studio's condition builder offers no one-hop fields; agents and the API write them, and Studio keeps them.
- Updated dependencies [71e377e]
- Updated dependencies [4360189]
- Updated dependencies [ae08828]
- Updated dependencies [1cde17d]
- Updated dependencies [ec7ea96]
- Updated dependencies [3bde876]
- Updated dependencies [f215f7d]
- Updated dependencies [1f2efea]
- Updated dependencies [0fb2f95]
- Updated dependencies [e8eabce]
- Updated dependencies [c0e8651]
- Updated dependencies [fd496b4]
- Updated dependencies [0842229]
- Updated dependencies [4e175b1]
- Updated dependencies [42ee52a]
- Updated dependencies [b16a16e]
  - @cloudhal/core-ts@0.12.0
  - @cloudhal/storage@0.12.0
  - @cloudhal/schedules@0.12.0
  - @cloudhal/astro-renderer@0.12.0
  - @cloudhal/core-contracts@0.12.0
  - @cloudhal/comments@0.12.0
  - @cloudhal/agent-runtime@0.12.0
  - @cloudhal/analytics@0.12.0

## 0.11.0

### Patch Changes

- 28b1d82: Better Auth 1.7.27 → 1.7.28 across the family (better-call 1.4.6, `@better-auth/utils` 0.5.1 and jose 6.2.18 unchanged), and `@modelcontextprotocol/server` 2.3.1 → 2.4.0.
- 74ba722: `diffSnapshots` (MCP `diff_snapshots`) no longer lists the site node when it differs only in what every publish rewrites: its live pointer, `rev` and `updatedAt` (#248). `pendingChanges` already left this out, so agents comparing the live snapshot with a draft no longer see a site change that `diff_node` cannot explain. The `publish` tool description now says it waits for a person except for a low-risk article publish in `auto` mode.
- 7b70d96: `render_page` brings its tab to the front with focus emulation (#249). A tab that opened behind another one (the browser's own first page, or another render in the same browser) ran as a hidden page. Chrome throttles a hidden page's frames, so a `Scrolly` kept its first step at every scroll position, and a full-page render could run out of its 20 s. Each render tab is now focused and in front before the page loads.
- e4485d0: `upload_asset` takes an optional `sha256` of the file (#250). When it is given, the server hashes the decoded bytes and stores nothing if they differ: base64 copied into a tool call can lose or change a character and still decode. The refusal is `invalid` with `details: { reason: "checksum_mismatch", expected, actual }`.
- Updated dependencies [f4eee27]
- Updated dependencies [74ba722]
- Updated dependencies [5f4ce1b]
- Updated dependencies [107365c]
  - @cloudhal/astro-renderer@0.11.0
  - @cloudhal/core-ts@0.11.0
  - @cloudhal/storage@0.11.0
  - @cloudhal/comments@0.11.0
  - @cloudhal/agent-runtime@0.11.0
  - @cloudhal/analytics@0.11.0
  - @cloudhal/schedules@0.11.0
  - @cloudhal/core-contracts@0.11.0

## 0.10.1

### Patch Changes

- @cloudhal/agent-runtime@0.10.1
  - @cloudhal/analytics@0.10.1
  - @cloudhal/astro-renderer@0.10.1
  - @cloudhal/comments@0.10.1
  - @cloudhal/core-contracts@0.10.1
  - @cloudhal/core-ts@0.10.1
  - @cloudhal/schedules@0.10.1
  - @cloudhal/storage@0.10.1

## 0.10.0

### Patch Changes

- 74d7098: RFC-0045 rollout step 7b: **reference and repeater fields are now enabled.** Sites can define `reference` fields (entries of one to five collections of the same site, one or several, with optional conditions) and `repeater` fields (ordered lists of items with up to ten flat sub-fields) wherever the renderer serving them reads the two types. See [docs/guides/fields.md](https://github.com/cloudhal-dev/cloudhal/blob/main/docs/guides/fields.md).
  
  - **Where.** On Cloudflare, once the site Worker serving the site answers `GET /__cloudhal/features` with `fields: 2` (0.9.0 and later): the admin Worker asks the Worker each site is routed to (`SITE`, or an attached `SITE_n`), as it asks for time gates, and remembers a yes for that Worker only. Time gates are now confirmed per site Worker too, so a site on an older attached Worker no longer inherits the installation Worker's answer. Deploy the site Worker first; until it reports `fields: 2`, the types stay refused with `fields_unsupported` on every path. On Node (`cloudhal dev`, `studio`, self-host, Docker) and in the playground, always, since the renderer runs in the same process (`openLocalStore` passes `FIELDS_SUPPORTED`).
  - **Every write path follows the capability:** Studio, MCP, the API, field operations and their dry runs, and every bundle: `cloudhal push` (the admin route passes the store's capability), `pull`, `cloudhal import` (dry runs included), `--replace` and `--revert`. A bundle that defines either type is still refused whole where the capability does not hold, and a site's new snapshot cannot point at another site's held site body to bring the types in.
  - **MCP and Studio.** `update_collection` and `change_field_type` list both types, and `/api/instance` answers `features.referenceFields: true`, on servers that have the capability. The store still decides per site.
  - **A one-time `entry_refs` check per site** (`rebuildEntryRefs`, new core-ts export): the admin Worker's new `refs.rebuild` system job (every five minutes, offset from `lists.backfill`, until every site is done; then two reads a run), and `openLocalStore` at start-up. Rows are written per entry, anchored on the hash each entry was read with, so a concurrent edit keeps its own rows; each chunk is anchored on the site node's hash, so no statement grows with the site's settings; it leaves a site alone while a text ↔ reference type change runs there; progress is in the new `entry_refs_state` table (storage migration `0034_entry_refs_state`), so a run stopped anywhere resumes. It is a safety net and should find nothing to change.
- Updated dependencies [4cb3ac6]
- Updated dependencies [f41802b]
- Updated dependencies [61825b8]
- Updated dependencies [74d7098]
  - @cloudhal/astro-renderer@0.10.0
  - @cloudhal/core-contracts@0.10.0
  - @cloudhal/core-ts@0.10.0
  - @cloudhal/storage@0.10.0
  - @cloudhal/agent-runtime@0.10.0
  - @cloudhal/analytics@0.10.0
  - @cloudhal/comments@0.10.0
  - @cloudhal/schedules@0.10.0

## 0.9.0

### Patch Changes

- 9aa67d3: RFC-0045 rollout step 3b: publishes purge the pages that show references. Nothing changes for sites without reference definitions. Their publish purge plans are the same, with no bundle read. Their release runs send the plan stored at pin time, as before, with no re-plan; the only addition is one read of the published site node, to tell them apart.
  
  - **The referrer closure** (`references/purge.ts`, called by `planCachePurge`).
    - The seeds are the groups of every changed, added or removed entry, and of every entry whose shown asset changed.
    - It purges the referrers of those groups, two hops deep, with every language version of each referrer.
    - It also purges every member of each group a changed entry names, before or after ("used by").
    - Values are resolved, so a translation that only inherits counts.
    - It reads only the `from` and `to` snapshots' bodies, never the working copy or `entry_refs`.
  - **Reads and budgets.** A publish that changes no entry and no shown asset reads nothing. Otherwise the closure keeps one hash-keyed cache:
    - one bundle (`to`'s, else `from`'s), streamed and cut down as each shard is parsed;
    - then the missing hashes, read by the closure itself, six at a time, and cut down the same way.
  
    A passed budget purges everything:
    - bytes (`maxBodyBytes`, 32 MB);
    - nodes (`maxNodes`, 50,000);
    - reads (`maxReads`, shard reads included);
    - tags (`maxTags`).
  
    So does any field-operation marker on either snapshot's site node, for sites that hold references or convert from them.
  - **`readSnapshotBundle`** (`SnapshotReader.readSnapshotBundle`, `SiteGraphStore.readSnapshotBundle`, `readSnapshotBundle` in bundles) takes optional `maxBytes`, `maxNodes`, `keep`, `only` (bodies node by node) and `spent` (a shared byte total). A passed budget throws `BundleBudgetError` before the shard is parsed. No new cache tags.
  - **Release runs on sites with references re-plan their purge at run time** (`references/release-purge.ts`), from the pointer they moved to the snapshot they made, instead of sending the plan stored at pin time.
    - The test is the published site node, which `publishRelease` now returns (`publishedSite`). That costs one blob read per run with a purger, except on a first publish; the read is counted, never refused. If it fails, the working row decides.
    - The re-plan runs over the tick's counting driver.
    - The release graph's blob calls (`refreshSearch`, `labelOf`, the re-plan) are charged to one allowance per invocation, shared by the cron's ticks (`ScheduledTickOptions.releaseBlobs`): 350 on Workers Free, 3,000 on Paid. "Publish now" sizes it from the deployment's tick budget (`ReleaseService` and `SchedulesDeps.tickBudget`).
    - Past the allowance, or if the re-plan fails, the run purges everything. A re-plan with more distinct terms than reads left purges everything before reading anything.
    - The pin-time plan skips the closure (`CachePurgeOptions.references: false`): for these sites it is the expected outcome only.
    - `RELEASE_EXECUTOR_COST` is 26 (it counts `refreshSearch` and `recordPurge` now).
  - **`@cloudhal/cloudflare`:** the cron handler passes one `releaseBlobs` allowance to both ticks of its invocation (`cronTick`); the alarm and the request backstop run one tick each, with the default allowance.
- dda55ee: RFC-0045 rollout step 5: reference and repeater fields over MCP. The two types stay refused on every production write path until step 7 (`fields_unsupported`), and the field inputs do not list them there; a store with `SiteGraphStoreOptions.fieldTypes` gets tools that do. Nothing changes for the nine existing types, except as listed.
  
  - **`list_collections`** returns, beside `fieldsSchema`, its strict profile `fieldsSchemaStrict` (every key required, `null` for "leave as it is") and `strictCost` (`properties`, `depth`, `enumValues`, `unions`). Reference targets are named by their collections' labels.
  - **`create_entry` / `update_entry`** take `fieldsStrict`, for strict structured output, instead of `fields` (`invalid` when both are given): `null` or a missing key leaves a value as it is (on create, no value); `null` sub-values in repeater items are stripped, and items left empty are dropped and reported in `droppedItems`. `update_entry` also takes `clearFields` (set and clear of one key is `invalid`, an unknown key `unknown_field`); on create it is `invalid`. A given reference or repeater value replaces the whole value.
  - **Prechecks are the store's own write plan**, run as a dry run: the new `NodeWriteOptions.dryRun` on `createContentEntry`/`updateContentEntry`, and `deleteContentEntry(entry, { dryRun })`, throw the plan-time refusals (values, links, references, a release hold, gates, assets, terms) and write nothing. So `create_entry` and `update_entry` refuse reference targets (`unknown_entry`), repeater items and the references cap before anyone is asked, and `delete_entry` refuses `entry_referenced` with the published referrers. Behaviour change: those prechecks now also run the store's translation-link and canonical-id checks, which the handler ran anyway.
  - **Approval prompts** name targets readably, from the dry run's planned entry (canonical ids): `venue → "Main hall" (entry_…, Places)`, `speakers: 2 items → 3 items (added "Ada Lovelace", Speaker; changed item 1: person → "Grace Hopper" (entry_…, People))`, quoted and truncated.
  - **New read-only tool `list_references`** (`content:read`) with `direction: "to"` (referrers, published first, with the members that show them) or `"from"` (the groups an entry names, its original's inherited ones included). 110 → 111 tools. The API's `GET …/entries/:entryId/references` and the tool share core-ts's new `listReferrers` (and `listReferenceTargets`, `referenceCard`).
  - **`list_entries`** returns each entry's `groupId`, the value a reference stores.
  - **Translation tools**: `get_translation_source` lists a localized repeater's text and rich-text sub-values by item path (`speakers/0/talk`) with the source's `sourceRev`; `save_translation` takes them back with that `sourceRev` (`conflict` when the source changed) and folds them into a copy of the source's list, keeping each item's other sub-values (core-ts `translatedItemValues`). Once the translation holds its own list for that repeater, item paths are refused and the list is sent whole; a whole list given together with item paths must have the source's length (`translation_shape_mismatch`, new code, 409 in the API). A path naming no such value is refused. Keys whose first part is not a repeater (`og/image`) stay plain keys.
  - **`normalizeEntryFields`** is exported from `@cloudhal/core-ts`: MCP's approval prompts read stored values through the markers exactly as the store does.
  - **`continueFieldOperation`** with `onInvalid: "clear"` reports the values it drops as cleared, without the stored request's `field_values_unconvertible` refusal.
  - **Removals during `rename_field`** over MCP: the old and the new key are one field; removing either removes both, so the writer's move cannot bring the value back, and setting one while removing the other is `invalid`.
  - **Operation tools** take step 4's inputs: `sub` (`rename_field`, `change_field_type`, `remove_field`), `collections`, `maxItems`, `subFields` and `itemLabel` on `change_field_type`, and `onInvalid: "clear"` on a continuation; results carry `unconvertible`.
  - **`defineTools({ referenceTypes })`** and `defaultToolList(referenceTypes)`: `createCloudhalMcpServer` passes whether its store has `fieldTypes`.
- 4a5633d: RFC-0045 rollout step 7a: two fixes ahead of enabling reference and repeater fields. Both types stay refused on every production write path until step 7b; nothing changes for the nine existing types.
  
  - **core-ts (#215).** While a top-level conversion from references runs without a text ↔ reference path (reference (multiple) ↔ repeater, reference single ↔ multiple, a repeater converting away), a stored value still in the old shape that does not convert keeps its `entry_refs` rows through a person's unrelated write, such as a title edit. Before, the write dropped them, and the target's delete guard under-blocked. The writer holds the rows at the old type's paths, the same ones the import rebuild keeps (one helper, `oldShapePairs`), so the rows no longer depend on which touched the entry last.
  - **core-ts: held rows follow their holder's status.** A row a write holds (a value a running conversion did not accept, here or during a text ↔ reference conversion) kept the `source_status` of its last insert, so publishing the holder left the target deletable and unpublishing left it locked. The write now updates the held rows' `source_status` in the same batch, anchored on the entry's new hash.
  - **mcp-server, core-ts (#218).** Once a translation holds its own list for a localized repeater, `get_translation_source` returns the source's whole list for that key under `fields` (in the source's order, with every sub-value) instead of item paths, and names it in the new `wholeLists` output: send it back whole, translated. `save_translation` already refused item paths there (`translation_shape_mismatch`); its hint and the tool descriptions now say what to send. `save_translation` also checks a given `sourceRev` against whole repeater lists (`conflict` when the source moved on); without one they save as before. New core-ts export: `translationSourceValues`.
- Updated dependencies [3b8e846]
- Updated dependencies [41d783a]
- Updated dependencies [9aa67d3]
- Updated dependencies [bb43a16]
- Updated dependencies [dda55ee]
- Updated dependencies [3678855]
- Updated dependencies [4a5633d]
  - @cloudhal/core-contracts@0.9.0
  - @cloudhal/astro-renderer@0.9.0
  - @cloudhal/core-ts@0.9.0
  - @cloudhal/agent-runtime@0.9.0
  - @cloudhal/analytics@0.9.0
  - @cloudhal/comments@0.9.0
  - @cloudhal/schedules@0.9.0
  - @cloudhal/storage@0.9.0

## 0.8.0

### Patch Changes

- dc519c0: The consumers of reference fields (RFC-0045 §2, rollout step 2b, #114). Both new field types stay refused on every write path in production, so none of this is reachable before rollout step 7. The shared suites run it through `SiteGraphStoreOptions.fieldTypes`.
  
  - **Assets inside repeater items.** `fieldAssetRefs` walks items and records `fields.<key>.<sub>` with each use's item path. `fieldAssetIssues` checks sub-field types (a PDF in an image sub-field is refused) and reports at every item that uses the file. Skips match issue paths by prefix, in the store and in the MCP precheck alike, so top-level behaviour is unchanged.
  - **Field-operation rewrites** write their entries' `entry_refs` rows. A rewrite that changes a reference value is guarded on its target, and every rewrite in a site with reference fields is guarded on the collection's definitions.
  - **Releases** no longer treat reference values as dependencies, so a referenced entry is neither locked nor required live.
  - **Language editions** (`forEdition`) keep only what the edition's own write accepts. A reference needs a member of its group in an allowed collection that meets the field's `where`. A single-target field keeps one id, and a multiple field keeps at most `maxItems`. An entry holds at most 100 references, and a repeater at most `maxItems` items. Values are read through a running rename's old key. Everything not carried, including repeater items left empty, is reported with its reason through `onDropped`. A re-save keeps the values the edition entry already holds, as its own write would.
  - **CLI.** `cloudhal import --dry-run` warns about references that will show nothing, and about originals relinked into another group.
  - **Cloudflare.** `siteFieldTypeSupport` reads the site Worker's `fields` feature. `FIELDS_FEATURE_VERSION` and `FIELDS_SUPPORTED` are exported from `@cloudhal/core-ts/fields`. Nothing passes them to a store before step 7.
  - **API.** `GET /sites/:siteId/entries/pick` is the entry picker. Its search folds case and diacritics on both sides with `foldName`, Turkish İ and ı included, and reads at most 1,000 entries per request. When that runs out before 20 matches, it answers `truncated: true` with a `cursor` to continue from. `GET /sites/:siteId/entries/:entryId/references` lists an entry's referrers, each with the language versions that show it. Both need `content:read`.
- b6cf70f: The contract gains two field types for collections, `reference` and `repeater` (RFC-0045 §1, rollout step 1, #114). Every write path still refuses them, so existing sites behave exactly as before.
  
  - **Contract.** `FieldDefinition` gains `ReferenceField` and `RepeaterField`. A new `SubFieldDefinition` union holds a repeater's sub-fields: scalar values only, so a repeater cannot contain a repeater. `FieldMigration.fromType` gains both types, and `FieldMigration` gains an optional `sub`. There is no `schemaVersion` bump, and existing documents stay valid.
  - **The gate.** Until rollout step 7 enables them, a reference or repeater definition, or a migration marker that names one, is refused with `fields_unsupported`: API status 409, with an MCP hint. The refusal covers:
    - site creates and updates, so Studio, MCP and the API;
    - field operations;
    - every bundle `importSite` takes: import, pull, push, `cloudhal import --replace` and `--revert`, snapshot restores and edition copies.
  
    `checkBundle` gained `assertFieldTypes`. It checks the working site row, and `prepareImport` checks every snapshot site body the import writes once it has been verified (bodies the target already holds are its own), and refuses the types when no capability is given. A push answers `409 fields_unsupported` with its issues, not `400 bad_request`.
  - **Pure core** (`@cloudhal/core-ts/fields`), with no effect on stored data yet:
    - the definition rules: `reference_target_unknown`, `where`, `itemLabel`, and caps on sub-fields and leaves;
    - value checks for both types, the per-item `requiredToPublish`, and `too_many_references`;
    - `resolveFields` skips types it does not know;
    - `fieldsJsonSchema(…, { strict: true })` and `strictSchemaCost`;
    - `pickMember`, `referenceIssues`, and `FIELD_QUERY_OPS` and structured-data entries that make neither type listable or mappable.
  
    `FIELD_TYPES` keeps the nine enabled types (`EnabledFieldType`). `ALL_FIELD_TYPES` lists all eleven.
  - **MCP.** `update_collection`'s input now builds its `$defs` with `defsClosure` and offers only the enabled types. A test checks that every `$ref` in every tool's input and output schema resolves. Before this change, `pnpm gen` alone would have left the input pointing at `$defs` it did not carry.
  - **Fix, existing sites:** block props and typed-field objects no longer accept keys named after `Object.prototype` members (`constructor`, `toString`, `__proto__`, …) as known props. The props interpreter (`validateProps`) now checks and reads own keys only. Such keys are refused as unknown, and a prop the value leaves out is absent, not the prototype's function. `toLocaleString`, `isPrototypeOf` and `propertyIsEnumerable` join the reserved field keys, beside `toString`, `valueOf` and `hasOwnProperty`.
- d107895: Reference fields get their index and integrity rules (RFC-0045 §2, rollout step 2a, #114). Both new field types stay refused on every write path in production, so no reference value can exist yet; the store and the shared suites run them through `SiteGraphStoreOptions.fieldTypes` and `CopySiteOptions.fieldTypes`.
  
  - **Storage.** Migration `0033_entry_refs` adds `entry_refs`, one row per stored reference value, removed with its site.
  - **Store.** Entry writes keep the rows in their own batch and check their targets at batch time (`unknown_entry`, `reference_target_moved`). Deletes, moves and group changes are refused while a published entry shows a reference to the group's last usable member (`entry_referenced`, `reference_target_moved`, `field_operation_running`). Imports rebuild the rows beside a written node set. Field operations naming a reference or repeater field answer `field_operation_unsupported`. Definition changes that would strand values are refused (`field_key_in_use`, removed target collections or sub-fields, `multiple`).
  - **API and MCP.** The new refusals answer 409 or 422, with MCP hints.
  
  **Behaviour changes on existing sites** (RFC-0045 decision 3):
  
  - relinking a node that other nodes use as their translation group is refused (`translation_group_in_use`, 409);
  - `resolveFields` and the store read an original's non-localized values only when the original's own group is its id: a node relinked into another group lends them to nobody (OQ 14). The list-values fingerprint format moves to 2, so every listed collection's `entry_list_values` rebuild once (`lists.backfill`); listings scan until they are ready;
  - a change of `translation.group` alone gets the same source-group check as a source change, and a write joining a group checks that its node is still that group's original;
  - imports store node bodies in canonical form (the hash is unchanged);
  - deletes, moves and group changes of entries carry the collections anchor, and entry writes that change `fields` or `collection` carry the definitions anchor: a concurrent change of the collections' settings makes them answer 409, and a retry succeeds. The anchors compare the stored text read when the write is planned, so site rows stored with any key order work;
  - field operations that would turn a field into a reference or repeater answer `field_operation_unsupported` (409) instead of `fields_unsupported`.
- Updated dependencies [dc519c0]
- Updated dependencies [b6cf70f]
- Updated dependencies [d107895]
  - @cloudhal/core-ts@0.8.0
  - @cloudhal/core-contracts@0.8.0
  - @cloudhal/storage@0.8.0
  - @cloudhal/astro-renderer@0.8.0
  - @cloudhal/comments@0.8.0
  - @cloudhal/agent-runtime@0.8.0
  - @cloudhal/analytics@0.8.0
  - @cloudhal/schedules@0.8.0

## 0.7.3

### Patch Changes

- Updated dependencies [5cb0a5d]
- Updated dependencies [403043b]
  - @cloudhal/core-ts@0.7.3
  - @cloudhal/astro-renderer@0.7.3
  - @cloudhal/comments@0.7.3
  - @cloudhal/agent-runtime@0.7.3
  - @cloudhal/analytics@0.7.3
  - @cloudhal/core-contracts@0.7.3
  - @cloudhal/schedules@0.7.3
  - @cloudhal/storage@0.7.3

## 0.7.2

### Patch Changes

- 060a9c8: A self-hosted site rebuilds itself on publish (#150). With `CLOUDHAL_SITE_BUILD=on`, which is the Docker image's default, `cloudhal studio` runs the image's `site-build` in a child process after every publish: a publish in Studio or through MCP, an approval, a rollback, or a release that goes live (at its time or through "Publish now"). It also runs it once at start.
  
  - **One build per burst.** A burst of publishes builds once (3 seconds after the last one, at most a minute after the first).
  - **One build at a time.** Studio's builds, a cron `site-build` and a hand-started one share one lock.
  - **Failures keep the last good site.** A failed build keeps the previous site and is tried again on the next publish.
  - **Bounded.** A build has a deadline (`CLOUDHAL_SITE_BUILD_TIMEOUT`, 30 minutes by default). Stopping Studio during a build ends it within 5 seconds, with everything it started, and records it as stopped.
  
  Every build is recorded in the site's Activity as "Build public site", with its duration, snapshot and output on failure. The site's overview shows a new "Public site build" card with the same details, and what visitors see now from `/data/site/current.json`, which `site-build` writes after each swap, so builds from cron or by hand show there too. The failure's output is shown only to roles with `audit:read`. `CLOUDHAL_SITE_BUILD=off` turns both off for sites built elsewhere, and a plain `cloudhal studio` keeps it off. For other integrations, `ScheduledTickOptions.onReleasePublished` (core-ts) reports releases that went live, `ReleaseServiceOptions.onReleasePublished` (and the API's `SchedulesDeps.onReleasePublished`) reports a release published now, `openLocalStore` takes `onPublished`, and `GET /api/sites/:id/site-build` reports the queue, the last build and what is served.
- Updated dependencies [6de8d67]
- Updated dependencies [060a9c8]
  - @cloudhal/astro-renderer@0.7.2
  - @cloudhal/core-ts@0.7.2
  - @cloudhal/comments@0.7.2
  - @cloudhal/agent-runtime@0.7.2
  - @cloudhal/analytics@0.7.2
  - @cloudhal/core-contracts@0.7.2
  - @cloudhal/schedules@0.7.2
  - @cloudhal/storage@0.7.2

## 0.7.1

### Patch Changes

- 24fe76b: Security fixes from the CodeQL backlog on `main`.
  
  - **Prototype pollution.** A2UI `updateDataModel` paths (`@cloudhal/core-ts/interop`) that name `__proto__`, `constructor` or `prototype` at any depth are now refused with an `InteropError` instead of being skipped, step into arrays by index only, and write own properties only; an input whose component id is one of those keys gets the data key `<id>-value`. Surface pointers the page writes through (an input's `value`/`checked`, a Scrolly's `step`, a Button action's `path`) may not name those keys (a `checkSurface` issue); read bindings still may. The Build eval's sample inputs never write through them, and `set_chrome` and `update_entry`'s `fields` merge patch refuse them as keys. `RESERVED_KEYS` and `isReservedKey` are new in `@cloudhal/core-ts/names`.
  - **Plain text from HTML.** `htmlText` (meta and feed descriptions, JSON-LD, table-of-contents labels) is plain text: `&lt;script&gt;` in markdown is the text `<script>`, as before, and every place it goes escapes it (now tested sink by sink). Tags are dropped with a linear scan, and entities are decoded once (`&amp;#60;` is the text `&#60;`, no longer `<`).
  - **Linear scans (AGENTS.md rule 13).** The svg sniff of uploads (exponential on `<!--` followed by many `--><!--`), the code-fence opener of surface bodies, the rich-text-to-text and text-to-rich-text field conversions, hostname normalization, the leading-H1 check of articles, the table of contents, the `::embed` check, the sender-address check (`isMailAddress`, new in `@cloudhal/api`; `MAIL_ADDRESS` in `@cloudhal/cloudflare/mail` is deprecated) and Studio's origin trim no longer backtrack. Each gives the old regex's answers; one intended difference: an svg comment ends at its first `-->`.
- Updated dependencies [24fe76b]
  - @cloudhal/core-ts@0.7.1
  - @cloudhal/astro-renderer@0.7.1
  - @cloudhal/comments@0.7.1
  - @cloudhal/agent-runtime@0.7.1
  - @cloudhal/analytics@0.7.1
  - @cloudhal/core-contracts@0.7.1
  - @cloudhal/schedules@0.7.1
  - @cloudhal/storage@0.7.1

## 0.7.0

### Patch Changes

- d363160: Remote MCP clients can now register themselves (RFC-0044 Phase 3a, ADR-0045). Clients that name an HTTPS Client ID Metadata Document as their `client_id` (Claude Code, Codex, VS Code) are accepted through `@better-auth/cimd`, fetched with the media import's SSRF-safe transport (pinned on Node, DoH-checked on Workers; https only, public addresses only, no redirects, 5 KB, 5 s). Clients without one (Cursor) use dynamic client registration at `/api/auth/oauth2/register`: public clients only, rate-limited per address and per day, capped at 5,000, and pruned by the scheduler after 30 unused days. Document clients are fetched at most hourly per client, with budgets in Cloudhal's own counters that never lock out stored clients, a cap of 5,000 that evicts unused clients (the well-known clients' hosts are exempt), pruning after three hours unused, and a failed refetch that refuses the client; migration `0032_oauth_client_kind_index` indexes them. Redirect URIs must be https, loopback http (any port) or a native app's private-use scheme (`cursor`, `vscode`, reverse-domain, `CLOUDHAL_MCP_REDIRECT_SCHEMES`), and the client host list applies at every authorization. With DCR off, the clients it registered earlier cannot start new authorizations. The consent screen shows client names plain and short, a document client's host first, and marks self-registered clients as unverified. `CLOUDHAL_MCP_CIMD=off`, `CLOUDHAL_MCP_DCR=off`, `CLOUDHAL_MCP_CLIENT_HOSTS` and `CLOUDHAL_MCP_REDIRECT_SCHEMES` control it on both runtimes, and the Docker compose file passes them through. The Phase 2 server-side test client (`OauthServer.createClient`) is removed. `set_embargo` through an OAuth connection now files the gate for a person's approval instead of leaving it unapplied, and the request is notified while it waits. `safeFetch` results carry the response headers.
- e6fe6eb: Studio shows "Connected agents" and how to connect an MCP client by URL (RFC-0044 Phase 3b). On `/agents`, each member sees the apps they connected through OAuth. A client is named as the consent screen named it: a metadata document's host first, a self-registered client as not verified, a name that looks like a well-known client with a warning. Each row shows what the connection can do in words, its mode and when it was last used, and has Disconnect, which uses the existing revoke. Administrators see every member's connections under **All keys**. "Connect an MCP client" gains a **Connect by URL** tab: the deployment's `/mcp` URL, steps for Claude, Claude Code, ChatGPT and Codex, Cursor, VS Code and the MCP Inspector, and a note where a client needs dynamic client registration that is off.
  
  `GET /api/agent-grants` now returns `client` (`kind`, a document client's `host`, `lookalike`) with the name sanitized, and with `?all=1` each owner's `role`. `/api/instance` reports `features.mcpOauthClients`: the `/mcp` resource, and whether metadata documents and dynamic registration are on. The new guide is `docs/guides/mcp-oauth.md`, and the MCP server README has an Authentication section.
- Updated dependencies [6057871]
- Updated dependencies [d363160]
  - @cloudhal/storage@0.7.0
  - @cloudhal/core-ts@0.7.0
  - @cloudhal/agent-runtime@0.7.0
  - @cloudhal/analytics@0.7.0
  - @cloudhal/astro-renderer@0.7.0
  - @cloudhal/comments@0.7.0
  - @cloudhal/schedules@0.7.0
  - @cloudhal/core-contracts@0.7.0

## 0.6.5

### Patch Changes

- Updated dependencies [b0ebd95]
- Updated dependencies [b0ebd95]
- Updated dependencies [b0ebd95]
- Updated dependencies [c15218e]
- Updated dependencies [f4a1ee3]
  - @cloudhal/core-ts@0.6.5
  - @cloudhal/analytics@0.6.5
  - @cloudhal/astro-renderer@0.6.5
  - @cloudhal/comments@0.6.5
  - @cloudhal/agent-runtime@0.6.5
  - @cloudhal/storage@0.6.5
  - @cloudhal/schedules@0.6.5
  - @cloudhal/core-contracts@0.6.5

## 0.6.4

### Patch Changes

- Updated dependencies [b073595]
  - @cloudhal/astro-renderer@0.6.4
  - @cloudhal/agent-runtime@0.6.4
  - @cloudhal/analytics@0.6.4
  - @cloudhal/comments@0.6.4
  - @cloudhal/core-contracts@0.6.4
  - @cloudhal/core-ts@0.6.4
  - @cloudhal/schedules@0.6.4
  - @cloudhal/storage@0.6.4

## 0.6.3

### Patch Changes

- Updated dependencies [1dd79c2]
- Updated dependencies [7dddd88]
- Updated dependencies [bf20e64]
  - @cloudhal/astro-renderer@0.6.3
  - @cloudhal/agent-runtime@0.6.3
  - @cloudhal/analytics@0.6.3
  - @cloudhal/comments@0.6.3
  - @cloudhal/core-contracts@0.6.3
  - @cloudhal/core-ts@0.6.3
  - @cloudhal/schedules@0.6.3
  - @cloudhal/storage@0.6.3

## 0.6.2

### Patch Changes

- f73d05a: `list_entries` with `orderBy` and `limit` lets the store page (in SQL once the collection's list values are ready, RFC-0042 §4, #110) instead of loading every match. Arguments, cursors and output are unchanged; without `orderBy` the list keeps its last-updated order.
- 77fa9e5: render_page's long-line and input-label checks handle whitespace correctly again. A plain template literal ate the backslash, so the in-page script received `/s/` and `/s+/` instead of `/\s/` and `/\s+/`. As a result, long-line counted the letter "s" as blank and every real space and indentation run as text. input-label split `aria-labelledby` on the letter "s" and reported labelled inputs as unlabelled. The check parts are now `String.raw` templates.
- Updated dependencies [7223152]
- Updated dependencies [d91ef8f]
- Updated dependencies [970c8a1]
- Updated dependencies [f73d05a]
- Updated dependencies [6cb7945]
- Updated dependencies [f669266]
- Updated dependencies [786a455]
- Updated dependencies [8a30e30]
  - @cloudhal/core-ts@0.6.2
  - @cloudhal/schedules@0.6.2
  - @cloudhal/astro-renderer@0.6.2
  - @cloudhal/storage@0.6.2
  - @cloudhal/analytics@0.6.2
  - @cloudhal/comments@0.6.2
  - @cloudhal/agent-runtime@0.6.2
  - @cloudhal/core-contracts@0.6.2

## 0.6.1

### Patch Changes

- 40dbfcb: Gaps an agent hit building a site through MCP:
  
  - **Section-only theme blocks in article bodies are refused.** A theme block type with `where: ["section"]` (say `link-cards`) has no component in an article, and drew "unknown component" there. `create_entry`/`update_entry` now refuse it inside a body ```` ```surface ```` fence (`invalid_surface`, with the component's path); primitives, built-in blocks and theme blocks that allow `body` stay. `get_catalog`'s "In article bodies" lists which blocks a body may use and which are page sections only.
  - **`list_entries` lists every collection by default**, not only `posts`: a site whose articles live in `blog` got `[]`. `where`/`orderBy` need the collection whose list fields they use; without one they are refused (`invalid_query` at `collection`) instead of ignored.
  - **`long-line` gives a text column one verdict.** It counted characters over a rounded line count, so how full a paragraph's last line was decided whether it passed, and identical paragraphs in one column disagreed. It now counts the characters on each rendered line, leaves each paragraph's last line out, and pools the paragraphs of one width and font: one example per column, with its width and how many paragraphs it holds.
  - **Blog starter:** a primary surface `Button` in an article body keeps its `on-brand` text; the body's link colour no longer applies to buttons (it failed contrast at 2.5:1 light, 1.3:1 dark).
- 92c3867: Theme scripts work on deployed sites, and `render_page` says when they would not.
  
  - The `cloudhal()` integration no longer lets Astro inline a component's `<script>` (under 4 KB) into the page, where the Site Worker's `script-src 'self'` blocked it: script chunks always ship as files (`build.assetsInlineLimit`), other assets keep the project's own limit. A theme that set `vite.build.assetsInlineLimit` itself for this can drop it.
  - `cloudhal dev` sends the Site Worker's policy as `Content-Security-Policy-Report-Only` on pages without their own, so the browser console shows what a deploy would block without breaking Vite's dev client.
  - `render_page` and `cloudhal render` gain two checks: `surface-broken` (a body ```` ```surface ```` fence the preview cannot draw, or a component with an unknown block type or props that do not fit, named with the problem) and `script-blocked` (a script the page's CSP refused, inline or by URL; under `cloudhal dev`'s report-only policy, what a deploy would block).
- Updated dependencies [40dbfcb]
- Updated dependencies [028f396]
- Updated dependencies [92c3867]
  - @cloudhal/core-ts@0.6.1
  - @cloudhal/astro-renderer@0.6.1
  - @cloudhal/comments@0.6.1
  - @cloudhal/agent-runtime@0.6.1
  - @cloudhal/analytics@0.6.1
  - @cloudhal/core-contracts@0.6.1
  - @cloudhal/schedules@0.6.1
  - @cloudhal/storage@0.6.1

## 0.6.0

### Minor Changes

- 4f3f520: Collections stage 3, step 4 (RFC-0042 §7 / ADR-0044): MCP.
  
  - **`list_collections`** returns, per collection, its `listFields` with each field's type, operators (`ops`) and whether it sorts, and, for a collection with a JSON-LD preset, `structuredData`: the type, every path it offers (required ones, "at least one of" groups, defaults, the field types, entry and site properties, constants and vocabulary each takes) and the preset's warnings.
  - **`update_collection`** takes `listFields`, `expiry` and `structuredData` (`null` removes one). The store's dry run checks them in `precheck`, so `unknown_field`, `invalid_expiry`, `structured_data_invalid`, `list_field_in_use` and `gates_unsupported` refuse the call, with paths, before a person is asked. The approval says what changes in words ("Events leave listings, feeds, the sitemap and search (their pages stay) 1 hour after "Ends at" (endsAt); 2 published entries are already past it", "structured data: Event, maps startDate ← field startsAt, …", vocabulary warnings), and the answer lists the preset's warnings. Policy is unchanged (`site:write`, a person holding `site:settings` approves in every mode).
  - **`list_entries`** takes `where`, `orderBy`, `limit` and `cursor`, run by core-ts's shared evaluator (`queryContentEntries`); with `limit` it answers `total` and `nextCursor`. Invalid queries are refused as `invalid_query` with their paths.
  - **`create_page` / `update_page`** check a changed `contentList` section's `where`/`orderBy` in `precheck` (`invalid_query`, `sections/0/where/1/value`).
  - **New read-only tool `preview_structured_data`** (`content:read`): the JSON-LD an entry's page emits under its collection's preset, built by the renderer's `entryStructuredData`, with the issues (no preset, a required value missing, over 32 KB) and the preset's warnings. 109 → 110 tools.
  - Hints for `invalid_query`, `structured_data_invalid`, `invalid_expiry`, `list_field_in_use` and `gates_unsupported` (expiry and `availability` alike), and a "Listings, expiry and structured data" paragraph in the server instructions.
  - `@cloudhal/astro-renderer`: new subpath `./structured-data` (`entryStructuredData`, `withStructuredData`), so tools use it without the package root.
- 3e93878: Collections stage 3 in the renderer (RFC-0042 step 3, ADR-0044). A collection's `expiry` gives every entry a derived gate (`min(availability.until, field date + grace)`; a date ends at the next day's start in the site's zone), applied by both published sources at render time: `unlist` keeps the entry's page but leaves `entries()`, `allEntries()`, term filters and archives, related posts, feeds, the sitemap, `llms.txt` and search (search rows' `gateUntil`); `hide` answers 404 like an expired `availability`. The gate index adds every derived instant and every value instant of date/datetime list fields, so the edge cache expires there without a purge; previews ignore derived gates and say "Ended on …". New theme APIs: `GraphSource.queryEntries` and `queryEntries(source, q)` (`./queries`) list a collection by its list fields (`where`, `orderBy`, `sort`, `filter`, `limit`, `offset`, `includeExpired`) with one evaluator on live and snapshot sources; `contentListEntries`; `GraphSource.routableEntries` (entries with a public URL, unlisted included); `withStructuredData` and `entryStructuredData` (`./seo`) replace the generic `BlogPosting` with the collection's JSON-LD preset when the entry has every required value. `ContentList.astro` honours `where`/`orderBy`, also for theme copies that pass a source's list. `entryHead` is unchanged, so old themes keep today's output; the blog starter calls `withStructuredData` and `contentListEntries`. The site Worker's `GET /__cloudhal/features` answers `{ "gates": 2 }`, and writers (store, API, MCP, bundle import) refuse a new or changed `expiry` with `409 gates_unsupported` until it does (`GateSupport.enforced(siteId, version)`, `EXPIRY_GATES_VERSION`). A live entry whose published change adds a derived gate or moves it earlier is never low risk in `auto` mode (`expiringEntries`, auto-check code `expires`, for publishes and releases). Sites without the new settings render as before.

### Patch Changes

- 84c6d94: Typed fields follow-ups (RFC-0041). One asset check for field values, `fieldAssetIssues` in `@cloudhal/core-ts/media` (with `fieldAssetRefs` and `newFieldAssetRefs`), now used by both the store's entry write and MCP's `create_entry`/`update_entry` precheck; same codes and messages. Machine translation now follows §5: `get_translation_source` returns only the localized text and rich-text field values to translate (`fields`) and names the shared ones (`sharedFields`); `save_translation` takes translated `fields`, refuses shared ones in precheck with `field_not_localized` (paths in `details.issues`), and no longer copies the source's field values into a new translation in the same site. New helpers in `@cloudhal/core-ts/fields`: `localizedFieldValues`, `translatableFieldValues`, `sharedFieldKeys`, `sharedFieldIssues`. Studio's "write by hand" draft copies only localized field values.
- Updated dependencies [321e8be]
- Updated dependencies [5aced9a]
- Updated dependencies [4f3f520]
- Updated dependencies [3e93878]
- Updated dependencies [90d0828]
- Updated dependencies [84c6d94]
  - @cloudhal/core-contracts@0.6.0
  - @cloudhal/core-ts@0.6.0
  - @cloudhal/astro-renderer@0.6.0
  - @cloudhal/agent-runtime@0.6.0
  - @cloudhal/analytics@0.6.0
  - @cloudhal/comments@0.6.0
  - @cloudhal/schedules@0.6.0
  - @cloudhal/storage@0.6.0

## 0.5.0

### Minor Changes

- 9d04a37: Typed custom fields, step 4 (RFC-0041 §8 / ADR-0043): MCP.
  
  - **`list_collections`** returns each collection's field definitions (`fields`) and `fieldsSchema`, the JSON Schema of an entry's values with labels and help in the asked `locale` (default: the site's).
  - **`create_entry` / `update_entry`** check field values in `precheck` with the store's checker (changed keys only, unknown keys, a translation's copy of a non-localized value, `requiredToPublish` for review and published, image and `asset:` references), so a refused call never reaches a person; each issue keeps its path (`fields/startsAt/at`). `update_entry` takes `fields` as a merge patch (`null` removes a key), and its approval names typed changes readably ("Starts at (startsAt) → 5 Nov 2026 19:30 Istanbul", option labels, values quoted and truncated).
  - **`update_collection`** takes `fields` (the whole list) for free definition edits; changes that could lose values are refused with `field_change_needs_operation`, naming the operation tool.
  - **New tools `rename_field`, `change_field_type`, `set_field_localized`, `remove_field`** (`site:write` + `content:write`): always a person holding `site:settings`, in every mode including `bypass`; the approval shows the dry run (entries touched, values moved, converted or cleared, samples), `dryRun: true` reports without asking, and a call that would clear values without `onInvalid: "clear"` is refused before anyone is asked. A run that stops at its budget answers `done: false` with an `operationId`; calling the same tool again with it continues the operation after a new approval.
  - Hints for every field error code, and server instructions telling agents to read `fieldsSchema` before writing entries and to use the operation tools for risky changes.

### Patch Changes

- Updated dependencies [672b993]
- Updated dependencies [cc263c3]
- Updated dependencies [92d3362]
- Updated dependencies [bd5af88]
  - @cloudhal/core-contracts@0.5.0
  - @cloudhal/core-ts@0.5.0
  - @cloudhal/astro-renderer@0.5.0
  - @cloudhal/agent-runtime@0.5.0
  - @cloudhal/analytics@0.5.0
  - @cloudhal/comments@0.5.0
  - @cloudhal/schedules@0.5.0
  - @cloudhal/storage@0.5.0

## 0.4.0

### Minor Changes

- 18a3960: MCP collection tools (RFC-0040 step 4):
  - `list_collections` (`content:read`) lists every collection with its names, icon, entry counts by status, permalink, feed, sitemap and sort settings, and the taxonomies that apply.
  - `create_collection` declares a collection. It needs names in the default locale and optionally takes an icon, permalink, feed, sitemap and sort.
  - `update_collection` changes a collection's names (merged by locale), icon, feed, sitemap or sort.
  - Both write tools need `site:write` and wait for a person in every mode, and that person must hold `site:settings`. Overlaps, duplicates and missing names are refused before anyone is asked; `dryRun` checks without asking.
  - `create_entry` now refuses a collection outside the registry (`collection_undeclared`) and points to `create_collection`. Collections that already have entries keep working.

### Patch Changes

- 3c4453e: First-class collections, step 2 (RFC-0040 / ADR-0042).
  - **Store:** the first entry of a new collection is refused (`path_conflict`, `reserved_path`) when its default prefix `/<collection>` overlaps another collection's permalink, a taxonomy archive, `/search` or a locale prefix. This closes the gap RFC-0038 left. A site update that declares a new collection runs the same check, and a declared collection that still has entries, or that a taxonomy names, cannot be undeclared (`collection_in_use`).
  - **API:** new routes under `/api/sites/:id/collections`:
    - `GET` (`content:read`) lists the registry;
    - `PUT /:key { settings, rev }` declares or changes a collection (`site:settings`), with `?dryRun=1`;
    - `DELETE /:key?rev=` undeclares an empty one.
  
    Creating an entry in a collection outside the registry is refused with `collection_undeclared` (422).
  - **Renderer:** RSS feeds leave out collections with `feed: false`, and `sitemap.xml` leaves out those with `sitemap: false`. The defaults are unchanged. `collectionLabel` and `collectionSettings` are re-exported from `./routing` for themes.
  - **MCP:** resetting a permalink with `set_collection_permalink` keeps the collection declared. Agents get hints for the new error codes.
- Updated dependencies [c287a09]
- Updated dependencies [3c4453e]
  - @cloudhal/core-contracts@0.4.0
  - @cloudhal/core-ts@0.4.0
  - @cloudhal/astro-renderer@0.4.0
  - @cloudhal/agent-runtime@0.4.0
  - @cloudhal/analytics@0.4.0
  - @cloudhal/comments@0.4.0
  - @cloudhal/schedules@0.4.0
  - @cloudhal/storage@0.4.0

## 0.3.13

### Patch Changes

- Updated dependencies [6a39c6d]
  - @cloudhal/core-ts@0.3.13
  - @cloudhal/astro-renderer@0.3.13
  - @cloudhal/comments@0.3.13
  - @cloudhal/agent-runtime@0.3.13
  - @cloudhal/analytics@0.3.13
  - @cloudhal/core-contracts@0.3.13
  - @cloudhal/schedules@0.3.13
  - @cloudhal/storage@0.3.13

## 0.3.12

### Patch Changes

- Updated dependencies [84d1fc3]
  - @cloudhal/core-ts@0.3.12
  - @cloudhal/astro-renderer@0.3.12
  - @cloudhal/comments@0.3.12
  - @cloudhal/agent-runtime@0.3.12
  - @cloudhal/analytics@0.3.12
  - @cloudhal/core-contracts@0.3.12
  - @cloudhal/schedules@0.3.12
  - @cloudhal/storage@0.3.12

## 0.3.11

### Patch Changes

- 55deb41: RFC-0038 step 1: `Site.collections.<key>.permalink` in the contracts (a template, `/blog/{slug}`; v1 is fixed segments plus `{slug}`), and `entryPath(site, entry)` / `entryAt(site, path)` in `@cloudhal/core-ts` (also `@cloudhal/core-ts/permalinks`). Every entry URL in the renderer, starter, API, MCP server, CLI and Studio now comes from them; with no `collections` set, every URL is the same as before. The renderer's one-argument `entryPath(entry)` is replaced by core's `entryPath(site, entry)` (re-exported from `@cloudhal/astro-renderer/routing`); themes pass the site, or `MediaContext.permalinks`.
- 4cd475d: Collection permalinks, step 3 (RFC-0038 §5): Studio's Site settings has a Collections section, one row per collection with the URL prefix before `/{slug}` and a real entry's address; saving goes through the site update, which writes the permanent redirect, and a path conflict shows on the row. The new MCP tool `set_collection_permalink` (`site:write`) moves a collection's URLs and always waits for a person, in every mode, with a prompt listing the old and new template, example entries' old and new URLs and the redirect; `dryRun: true` returns that plan without changing anything, and overlaps are refused before anyone is asked. `get_site` documents `collections`. `SiteGraphStore.updateSite(site, { dryRun: true })` runs every check without writing. A menu item for a collection links to a published page at the collection's permalink prefix when there is one, before the page that lists the collection. The blog starter's README describes collection permalinks. Only someone who may change site settings (`site:settings`) approves it: tool policies take a new `approverScopes`.
- Updated dependencies [55deb41]
- Updated dependencies [2d0a257]
- Updated dependencies [4cd475d]
  - @cloudhal/core-contracts@0.3.11
  - @cloudhal/core-ts@0.3.11
  - @cloudhal/astro-renderer@0.3.11
  - @cloudhal/agent-runtime@0.3.11
  - @cloudhal/analytics@0.3.11
  - @cloudhal/comments@0.3.11
  - @cloudhal/schedules@0.3.11
  - @cloudhal/storage@0.3.11

## 0.3.10

### Patch Changes

- Updated dependencies [46f59d5]
  - @cloudhal/astro-renderer@0.3.10
  - @cloudhal/agent-runtime@0.3.10
  - @cloudhal/analytics@0.3.10
  - @cloudhal/comments@0.3.10
  - @cloudhal/core-contracts@0.3.10
  - @cloudhal/core-ts@0.3.10
  - @cloudhal/schedules@0.3.10
  - @cloudhal/storage@0.3.10

## 0.3.9

### Patch Changes

- Updated dependencies [348a00a]
  - @cloudhal/astro-renderer@0.3.9
  - @cloudhal/agent-runtime@0.3.9
  - @cloudhal/analytics@0.3.9
  - @cloudhal/comments@0.3.9
  - @cloudhal/core-contracts@0.3.9
  - @cloudhal/core-ts@0.3.9
  - @cloudhal/schedules@0.3.9
  - @cloudhal/storage@0.3.9

## 0.3.8

### Patch Changes

- da8fe6f: `render_page` and `cloudhal render` gain a `font-fallback` check: text set in a web font with no metric-matched fallback after it in its stack, which moves when the font loads.
- @cloudhal/agent-runtime@0.3.8
  - @cloudhal/analytics@0.3.8
  - @cloudhal/astro-renderer@0.3.8
  - @cloudhal/comments@0.3.8
  - @cloudhal/core-contracts@0.3.8
  - @cloudhal/core-ts@0.3.8
  - @cloudhal/schedules@0.3.8
  - @cloudhal/storage@0.3.8

## 0.3.7

### Patch Changes

- @cloudhal/agent-runtime@0.3.7
  - @cloudhal/analytics@0.3.7
  - @cloudhal/astro-renderer@0.3.7
  - @cloudhal/comments@0.3.7
  - @cloudhal/core-contracts@0.3.7
  - @cloudhal/core-ts@0.3.7
  - @cloudhal/schedules@0.3.7
  - @cloudhal/storage@0.3.7

## 0.3.6

### Patch Changes

- @cloudhal/agent-runtime@0.3.6
  - @cloudhal/analytics@0.3.6
  - @cloudhal/astro-renderer@0.3.6
  - @cloudhal/comments@0.3.6
  - @cloudhal/core-contracts@0.3.6
  - @cloudhal/core-ts@0.3.6
  - @cloudhal/schedules@0.3.6
  - @cloudhal/storage@0.3.6

## 0.3.5

### Patch Changes

- @cloudhal/agent-runtime@0.3.5
  - @cloudhal/analytics@0.3.5
  - @cloudhal/astro-renderer@0.3.5
  - @cloudhal/comments@0.3.5
  - @cloudhal/core-contracts@0.3.5
  - @cloudhal/core-ts@0.3.5
  - @cloudhal/schedules@0.3.5
  - @cloudhal/storage@0.3.5

## 0.3.4

### Patch Changes

- aae143f: The server's instructions point developer agents to the docs at https://cloudhal.dev/llms.txt. The server itself has no docs tools; the docs have their own MCP server at https://cloudhal.dev/mcp.
- @cloudhal/agent-runtime@0.3.4
  - @cloudhal/analytics@0.3.4
  - @cloudhal/astro-renderer@0.3.4
  - @cloudhal/comments@0.3.4
  - @cloudhal/core-contracts@0.3.4
  - @cloudhal/core-ts@0.3.4
  - @cloudhal/schedules@0.3.4
  - @cloudhal/storage@0.3.4

## 0.3.3

### Patch Changes

- @cloudhal/agent-runtime@0.3.3
  - @cloudhal/analytics@0.3.3
  - @cloudhal/astro-renderer@0.3.3
  - @cloudhal/comments@0.3.3
  - @cloudhal/core-contracts@0.3.3
  - @cloudhal/core-ts@0.3.3
  - @cloudhal/schedules@0.3.3
  - @cloudhal/storage@0.3.3

## 0.3.2

### Patch Changes

- @cloudhal/agent-runtime@0.3.2
  - @cloudhal/analytics@0.3.2
  - @cloudhal/astro-renderer@0.3.2
  - @cloudhal/comments@0.3.2
  - @cloudhal/core-contracts@0.3.2
  - @cloudhal/core-ts@0.3.2
  - @cloudhal/schedules@0.3.2
  - @cloudhal/storage@0.3.2

## 0.3.1

### Patch Changes

- Updated dependencies [4a46df0]
  - @cloudhal/storage@0.3.1
  - @cloudhal/agent-runtime@0.3.1
  - @cloudhal/analytics@0.3.1
  - @cloudhal/astro-renderer@0.3.1
  - @cloudhal/comments@0.3.1
  - @cloudhal/core-ts@0.3.1
  - @cloudhal/schedules@0.3.1
  - @cloudhal/core-contracts@0.3.1

## 0.3.0

### Patch Changes

- Updated dependencies [a28c22e]
- Updated dependencies [c70d3fa]
  - @cloudhal/astro-renderer@0.3.0
  - @cloudhal/storage@0.3.0
  - @cloudhal/agent-runtime@0.3.0
  - @cloudhal/analytics@0.3.0
  - @cloudhal/comments@0.3.0
  - @cloudhal/core-ts@0.3.0
  - @cloudhal/schedules@0.3.0
  - @cloudhal/core-contracts@0.3.0

## 0.2.0

### Minor Changes

- e4b1c83: `update_page` takes an optional `status` (draft, review, published, archived; RFC-0035), so an agent can publish or unpublish one page, such as a finished translation, without a release. The store's checks still apply: a machine translation in a review-required collection, or one with failing checks, is refused. The page goes live with the next site publish.

### Patch Changes

- Updated dependencies [6612f2c]
- Updated dependencies [82fa917]
  - @cloudhal/core-ts@0.2.0
  - @cloudhal/astro-renderer@0.2.0
  - @cloudhal/comments@0.2.0
  - @cloudhal/agent-runtime@0.2.0
  - @cloudhal/analytics@0.2.0
  - @cloudhal/core-contracts@0.2.0
  - @cloudhal/schedules@0.2.0
  - @cloudhal/storage@0.2.0

## 0.1.1

### Patch Changes

- @cloudhal/agent-runtime@0.1.1
  - @cloudhal/analytics@0.1.1
  - @cloudhal/astro-renderer@0.1.1
  - @cloudhal/comments@0.1.1
  - @cloudhal/core-contracts@0.1.1
  - @cloudhal/core-ts@0.1.1
  - @cloudhal/schedules@0.1.1
  - @cloudhal/storage@0.1.1

## 0.1.0

Initial public release. See the [README](https://github.com/cloudhal-dev/cloudhal#readme) and the [docs](https://github.com/cloudhal-dev/cloudhal/tree/main/docs).
