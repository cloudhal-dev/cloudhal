# RFC-0063: Moving a large site in pages

- Status: phase 1 accepted (2026-12-28, by the coordinating agent session, under the authority the owner delegated to it on 2026-12-11): it repairs backups that cannot be restored and edits that an import overwrites (#928). Phases 2 and 3 accepted (2026-12-30, by the coordinating agent session, under the same authority). Phase 2 is built (#979); §2 says what it does, and "Built" there where that differs from the proposal. Phase 3 is built (#980); see "Import by tree record" in §2. Phase 4 accepted (2026-12-30, by the coordinating agent session, under the same authority), after the commit was measured on a real D1; see "The commit on a real D1". Phase 4 is built (#986); see "Built" in §3. All four phases are on `main` and ship as 0.20.0.
- Author: Halil (Madraka), drafted with Claude · Date: 2026-12-28
- Issue: #921 (found in #907).
- Amends: RFC-0039 invariant 6 (one atomic batch of at most 1,000 statements), RFC-0059 §4.1a (which imports renew the hold) and §5.3 (how `pull` negotiates). Phase 4 would amend §4.1a again (how long an import holds off the sweep) and §5.3 for `push`.
- Related: RFC-0008 §16 (a push and open releases), RFC-0058 §5 (live rooms), #922 (CPU on Workers Free, unmeasured), #925 (paged reads inside the store), #912 (dirty set, proposed).
- Code read: `origin/main` at `8886cba6`. Paths below are under `packages/`; `sync*.ts` and `gc/` are in `core-ts/src/`.
- Limits read on 2026-12-28:
  - [D1](https://developers.cloudflare.com/d1/platform/limits/): 50 MB per query result, 2 MB per row or value, 100 KB per statement, 30 s for a whole `batch()`, which counts as one query.
  - [Workers](https://developers.cloudflare.com/workers/platform/limits/): 128 MB per isolate; 1,000 calls to D1 and R2 per request on Free, 10,000 on Paid; 10 ms of CPU on Free; **request bodies up to 100 MB on Free and Pro zones**, 200 MB on Business; no limit on response bodies.
  - [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/): 100,000 rows written a day on Free, index entries included.

## Summary

`cloudhal pull` and `cloudhal push` move a site as one JSON document, which the Worker builds or reads in memory. This RFC replaces it with small pages: a pull reads them one by one, and a push uploads what the deployment lacks, stages the changed nodes in D1 and lands them in one atomic batch. The archive format does not change, and the first phase fixes three problems the issue does not mention, two of which hit much smaller sites.

## Motivation

### What breaks today, and where

*Measured* means a script on a Mac (Node 24, local SQLite); no number comes from a real Cloudflare account. The rest is *calculated*, for a **long site**: 51 KB per three-locale post (RFC-0059), so 17 KB per node and 3 nodes per post; each node written 4 times, each write leaving one snapshot. A production site in RFC-0059 had 3.7 snapshots per node after 10 days.

| Path | Held in memory | D1 and R2 calls | Largest query result | Breaks first at |
|---|---|---|---|---|
| **`cloudhal deploy`**, every time: asks whether the site exists by fetching the whole `@1` bundle (`cli/src/commands/sync.ts:81`, `deploy/ship.ts:120`) | As `pull`, and each snapshot's node list as text | As `pull` | As `pull` | Paid: ≈195 nodes with 780 snapshots. Free: 245 nodes |
| **`pull`**, `GET …/bundle` (`api/src/routes/admin/sync.ts:64`, `exportSite`, `sync.ts:121`) | Every node, every body version, every snapshot's refs as objects (`sync-export-trees.ts:149`), then the answer's text | ≥ 1 R2 read per body version, one after another (`sync.ts:92`); 1 D1 read per 90 tree records | `SELECT *` over nodes (`sync.ts:129`) and over snapshots (`sync-export-trees.ts:53`) | Paid: memory at ≈250 nodes with 1,000 snapshots. Free: 1,000 calls at 245 nodes |
| **`push`**, `PUT …/bundle` (`admin/sync.ts:135`, `importSite`, `sync.ts:223`) | The request, its parsed form, every snapshot expanded to `@1` (`sync-bundle-v1.ts:70`), every body parsed | 2 R2 calls per new body, 1 per media file (`sync-plan.ts:166,205`) | The target's nodes (`sync-plan.ts:319`) | Free: 1,000 calls at ≈120 nodes. Paid: memory, near `pull`'s size. Always: **≈990 nodes** |
| **`cloudhal export`** (`cli/src/commands/export.ts:300`) | As `pull`, on the user's machine; media stream | Local | Local, no limit | Node's ≈4 GB heap, at ≈1,800 nodes with 7,200 snapshots |
| **`cloudhal import`**, `--replace`, `--revert` (`sync-restore.ts:104`) | As `push`, locally; `--revert` one version of every node | Local | Local | **≈990 nodes** |
| **Studio's rollback** | Nothing of the site: it moves a pointer | A few | Small | Does not break |
| **Self-host** (same routes on workerd) | As Cloudflare | As above; Cloudflare's per-request limits are not expected there (not tested) | As above | **≈990 nodes**, then the container's memory |

How the numbers come about:

- **990 nodes** is our own cap: the node set is one batch with one `INSERT` per node, and a batch takes at most 1,000 statements (`sync-plan.ts:379,400`; `storage/src/types.ts:233`).
- **Refs** cost 334 bytes of heap per snapshot and node (measured), because each snapshot's tree is parsed into its own objects. 128 MB is ≈380,000 refs. It grows with snapshots × nodes, so an active site gets there first. workerd may differ from Node here.
- **The issue's walls are real but later:** 50 MB of nodes at ≈960 posts, 50 MB of snapshot rows at ≈2,200 snapshots.
- **100 MB request:** ≈550 nodes with this history, after memory.

### Three things the issue does not say

1. **A site past ≈990 nodes can be exported but not restored.** The archive is written without a warning; every way back refuses it. For a backup this matters more than any memory limit.
2. **`cloudhal deploy` fails before `pull` does.** The new Workers are live by then, but the command stops before the cache purge and the catalog check.
3. **An import can silently overwrite an edit.** The plan reads the target's nodes, uploads bodies, then deletes and re-inserts every node (`sync-plan.ts:377`). Only a squash of the published snapshot is guarded against; an edit in between is lost. Today the gap is seconds. Paging would make it minutes.

### Where the issue asks for too much

- **"Memory that does not grow with the site"** is needed in the Worker, not on the user's machine. `export` and `import` never touch a Worker; there is no `--remote`. This RFC leaves them in memory (question 2).
- **"Restored"** needs nothing for Studio's rollback. Restoring a deployment is `import`, then `push --replace`.
- **Old-format snapshot rows** exist only until RFC-0059's backfill has converted them.

## Proposal

### 1. One batch without the cap, and with a guard

`importSite` keeps its one atomic batch, but writes nodes from `json_each` over chunks of up to 1 MB, the way `asset_refs` is already written. 3,000 long nodes become 51 statements. A row too large for a chunk keeps its own statement.

The batch starts with a guard that fails it when any node of the site differs from what the plan read. The answer is `409 site_changed` with the node ids; the working copy is as it was, and running the command again plans against the new state.

`cloudhal deploy` asks `GET /api/admin/sites`, which already lists the installation's sites, instead of fetching the bundle. If that route is missing (an old deployment), it falls back to today's probe.

This alone makes every archive restorable on a local project, and fixes `import --revert`.

### 2. Reading in pages

```text
GET  /api/admin/sites/:siteId/export                       → {project}
GET  /api/admin/sites/:siteId/export/nodes?after=&refs=1   → node rows; with refs=1 only id, kind, rev, hash, created_at
GET  /api/admin/sites/:siteId/export/snapshots?after=      → @2 snapshot rows (folded ones left out, as today)
POST /api/admin/sites/:siteId/export/objects               ← {buckets?, bodies?} (hashes) → {hash, body} rows, and the hashes the site does not have
GET  /api/admin/sites/:siteId/export/ledger?after=         → takedowns
```

Every answer also says when it was read (`at`) and which import the site last had (`lastImport`). `limit=` asks for fewer rows.

- **Rows** are the NDJSON rows an archive holds (RFC-0039 §1), so there is no third format.
- **A page** ends at 1 MB or 200 rows (2,000 with `refs=1`), and always holds at least one row. At most 200 objects cost 400 R2 calls. The numbers are in the features answer, so #922 can lower them without a new CLI.
- **`after`** is the last key of the previous page. No state is kept on the server. Nodes are ordered by kind, creation and id, which an index already has; that is why a `refs=1` row carries `created_at`.
- **Sizes first.** A row may be 2 MB, so the server reads the lengths of the next rows and then only the rows that fit. No query returns much more than a page.
- **Every page names the site's last import**: the token of its import hold (`gc/import-hold.ts`). Before phase 2 only an import with new snapshots renewed it.
- **Old snapshot rows** without a tree travel with their `nodes`, as `@2` already allows.

**Built: the import's token.** Every import that writes anything renews the hold, in its *last* batch, together with the nodes. Renewing it only in the first batch would let an export start between the two and miss the new nodes. An import that finds nothing to write leaves the token, because a reader can miss nothing. The hold also does what it did before: an import that only changes nodes now waits for a running sweep (`gc_in_progress`) and keeps the sweep off for an hour.

**One point in time.** An export's working copy is the site at one instant, `T`:

1. Read all node pages.
2. Read all `refs=1` pages. `T` is the moment this pass starts.
3. If a node is new, gone or has another hash, read those nodes again and repeat step 2.

When a pass finds no difference, every node was read before `T` and found unchanged after it. Revs only move forward, so each node was in that state at `T`. The one write that can bring an old rev back is an import, so when the last import changes between two pages, the export starts again. After five passes the command stops: "the site is being edited; try again when the agents are idle". It also stops when a third reading meets another import.

The history is every snapshot created up to `T`, and always the published one. Snapshots never change, so they need no second pass; only the last minute before `T` is read again, for rows that landed late. If the squash folds one while the export runs, its tree records may be gone: the CLI reads that row again and leaves it out, as today's export does. Takedowns are read last, and media they name are skipped.

**`pull`** checks each page of bodies with the rules `importSite` has today (hash, contract, catalog, field types), stores them in the local blob store, and then calls `importSite` without them. `importSite` already accepts a bundle that leaves out bodies the target holds. The user's machine holds the current nodes and the tree records, not the history's bodies. `importSite` reads each of those records once, see below. A local site with other content is refused as today, but before the history is read.

A pull that breaks off is started again by hand: the bodies it stored are not asked for a second time. The CLI does not repeat a failed request by itself.

**Import by tree record** (phase 3, #980). `importSite` used to write each `@2` snapshot out as its full list of refs. Now it reads, hashes and checks each distinct record once (`sync-import-bundle.ts`), for `pull`, `push`, `copySite` and `cloudhal import` alike; the CLI's archive code reads a history the same way (`freshRefs`). `node_history` compares only the top-level buckets that differ from the parent's.

- **Once per record:** what its text alone says. Its hash, its refs in id order and valid, which bucket its ids belong to, its count and bytes.
- **Once per body:** that it is there, belongs to this site, and is the node its refs name. A body is one node, so two different refs to it are refused. A body the target already holds is read only when the target's `node_history` does not have it as that same node (`sync-held-bodies.ts`): not in an ordinary push, but once each after an import that broke off, and in a `pull`, on the user's own disk.
- **Again for every snapshot:** the manifest against its root, every entry's key, count and bytes against the record it names, and the totals in the header and the columns.

So a record that passed under one snapshot excuses nothing in the next. Three things that were accepted, or put right without a word, are refused now: totals or entries that do not match the records, a tree that is not the one its nodes build, and a ref to a body the target already holds that is another node's or, under the old global key (`nodes/<hash>.json`), another site's.

A row without a tree (`@1`, or one that the source could not migrate) still carries its whole list, and is read one row at a time.

*Measured* (Mac, Node 24, local SQLite, everything `importSite` does before it writes), extra heap at its highest:

| Bundle | Before | Now |
|---|---|---|
| 2,000 nodes, 50 snapshots | 97 MB, 0.6 s | 27 MB, 0.2 s |
| 4,000 nodes, 100 snapshots | 358 MB, 2.5 s | 44 MB, 0.5 s |

### 3. Writing in pages

```text
POST /api/admin/sites/:siteId/imports                 ← {mode} → 201 {id}
POST /api/admin/sites/:siteId/imports/:id/missing     ← {bodies?, buckets?, snapshots?} → what the site lacks
PUT  /api/admin/sites/:siteId/imports/:id/objects     ← bodies, then tree records
PUT  /api/admin/sites/:siteId/imports/:id/nodes       ← staged nodes, the site node first
PUT  /api/admin/sites/:siteId/imports/:id/snapshots   ← snapshot rows, oldest first
POST /api/admin/sites/:siteId/imports/:id/commit      ← {nodes: <count>, cancelSchedules?} → the import's result
```

Three tables, all listed in `SITE_TABLES`. None is read by anything but an import.

```sql
CREATE TABLE site_imports (            -- one per site: a new import replaces the one before
  site_id TEXT PRIMARY KEY, id TEXT NOT NULL, mode TEXT NOT NULL,
  state TEXT NOT NULL,                 -- 'open' | 'committed'
  result TEXT, created_at TEXT NOT NULL
);
CREATE TABLE site_import_nodes (       -- only nodes that differ
  site_id TEXT NOT NULL, node_id TEXT NOT NULL, import_id TEXT NOT NULL,
  base_hash TEXT,                      -- the target's hash when staged; NULL: it had none
  body TEXT,                           -- NULL: delete the node
  meta TEXT,                           -- the row's other columns
  refs TEXT,                           -- its asset_refs and entry_refs rows
  PRIMARY KEY (site_id, node_id)
);
CREATE TABLE site_import_bodies (      -- verified bodies: what a tree record may name
  site_id TEXT NOT NULL, hash TEXT NOT NULL, kind TEXT NOT NULL,
  node_id TEXT NOT NULL, rev INTEGER NOT NULL, bytes INTEGER NOT NULL,
  PRIMARY KEY (site_id, hash)
);
```

**The order.** The CLI reads the deployment's `refs=1` pages and works out what differs. It asks `missing`, which also reads and checks the bodies the site has in R2 without a row in `site_import_bodies`. It sends missing media (today's route), bodies, tree records, nodes, snapshots, then commits. The server checks each page completely before it stores anything of it:

- a **body** against its hash, its contract and this site, then a row in `site_import_bodies`;
- a **tree record** by building it again from its refs, each of which must match a row there, in one SQL query;
- a **snapshot** against its root and its records, with its `node_history` rows from the buckets that differ from its parent's;
- a **node** with today's row checks. When the site's field definitions change, every entry must be staged, because their references depend on them.

**The commit** is one batch of about 20 statements, whatever the size of the site:

```sql
-- 1. the NULL state fails the whole batch when anything moved since it was staged
INSERT INTO site_imports (site_id, id, mode, state, created_at)
SELECT ?1, ?2, '', NULL, '' WHERE NOT EXISTS (
    SELECT 1 FROM site_imports WHERE site_id = ?1 AND id = ?2 AND state = 'open'
      AND <the import hold is ours> AND <no release is open>)
  OR (SELECT count(*) FROM site_import_nodes WHERE site_id = ?1 AND import_id = ?2) <> ?3
  OR EXISTS (SELECT 1 FROM site_import_nodes i LEFT JOIN nodes n ON n.id = i.node_id
             WHERE i.site_id = ?1 AND i.import_id = ?2 AND n.hash IS NOT i.base_hash);
-- 2. the nodes
DELETE FROM nodes WHERE site_id = ?1 AND id IN (SELECT node_id FROM site_import_nodes WHERE …);
INSERT INTO nodes (…) SELECT … FROM site_import_nodes WHERE … AND body IS NOT NULL;
-- 3. references, hosts, list-value reset, the published-snapshot guard, the project: as today
-- 4. state = 'committed', with the result; a fresh hold token, so a running export starts again
```

A repeated commit with the same id answers the stored result, so a lost answer does no harm.

### 4. What can happen meanwhile

| Event | Effect |
|---|---|
| **The import stops** (Ctrl-C, network, crash) | The working copy and the public site are untouched. Left behind: staged rows nobody reads, bodies and records nobody names, and possibly complete extra snapshots, which today's import can leave too |
| **It is run again** | A new import. `missing` skips every object already there; only the changed nodes are staged again. There is no resume token to lose |
| **It is abandoned** | The next import or the next sweep of the site drops the rows of all three tables, before the sweep deletes anything; it collects unnamed bodies and records after its 24 hours. Extra snapshots stay as history |
| **A second import starts** | It replaces the first, whose next request gets `409 import_replaced` |
| **Someone edits a node the import changes**, or takes a path it needs | The commit fails, `409 site_changed` with the ids. Nothing is overwritten |
| **Someone edits another node** | Both survive, as if the edit came just after the import |
| **Someone publishes** | Only the site node moved: the server merges the pointer again (`published: "target"`, as today) and the CLI commits again by itself |
| **A release is scheduled** | The commit refuses, `409 schedules_pending`. `--cancel-schedules` now cancels just before the commit, so a push interrupted earlier cancels nothing |
| **A live room is open** | A checkpoint during the import is an edit, as above. After the commit, rooms are told as today, at most 200 |
| **The sweep or the squash is due** | The import takes the site's lease at the start instead of in its first batch, and each request renews the hour. If it lapses, the next request gets `409 import_expired` and the CLI starts again. A sweep that is running refuses the import, as today |

Only the commit has to be atomic, and it is one `batch()`; there is no interactive transaction.

**Built** (phase 4, #986): `core-ts/src/import-pages/` (`siteImports` is the server's side, `pushPages` the CLI's), `api/src/routes/admin/import.ts` and `cli/src/commands/push-pages.ts`. Where it differs from §3 and §4, or says more:

- **`base_hash` is what the push read**, not what the server finds when the node is staged. So an edit made between the CLI's reading and the staging is found too. An import that is started again after `import_expired` still compares with that first reading.
- **Which site a commit fits.** Its guard also asks that the site's node is the one the commit looked at a moment before, and that every entry of a collection whose fields change is staged. Those entries count towards the 10,000.
- **The server merges the publish pointer** and goes on inside the same commit request, up to five times. The CLI does not commit again.
- **Creating or deleting a page changes the site's node** (`pageIds`). Such a push therefore meets an edit of the site's settings made meanwhile as `site_changed`. A publish does not count: only the pointer moved.
- **`site_imports` has a `plan` column**: the project row, the takedowns and what the site's node was, until the commit. An import takes at most 300 new takedowns.
- **`start` also answers the hash of the site's node**, and refuses at once when a release is open and `cancelSchedules` is not set, so that nothing is sent in vain. The commit looks again, and only it cancels.
- **`nodes` says how many follow** (`total`), so too many are refused with the first page. The CLI refuses them before it sends any history.
- **`missing` takes a body as its ref**, and also answers the sizes that differ from the ref's, the bodies it did not get to in this request, and the snapshots the site has folded. A body that exists only under the old global key is sent again.
- **Abandoned imports of other sites** go with the next import of any site once their hour is over. A site whose first push stopped has no nodes, so no sweep would come by it.
- **An hour that ran out with nobody taking the site** between the commit's look and its batch does not stop the commit: the hold is still its own, so no sweep ran.
- **List values** of the collections an import touches are built again after the commit, with a budget; listings scan until then.
- **A request holds at most 8 MB**, for the one row that is larger than a page.

*Measured* with the counting store (pages of 12,000 bytes, 20 rows and 200 names), the most any request took. Calls count each statement of a batch and each blob:

| Request | Calls | Largest result, 1,500 nodes and 5 snapshots | 3,000 nodes and 10 snapshots |
|---|---|---|---|
| `start` | 11 | 855 bytes | 855 bytes |
| `missing` | 27 | 12,800 bytes | 12,800 bytes |
| `objects` | 25 | 397 bytes | 397 bytes |
| `nodes` | 11 | 855 bytes | 855 bytes |
| `snapshots` | 9 | 27,148 bytes | 27,254 bytes |
| `commit` | 28 | 855 bytes | 855 bytes |

With the real page sizes (200 rows), measured on a small site with 230 snapshots: `missing` 207 calls, `objects` 205, `snapshots` 406, the others as above. These three grow with the rows of a page, never with the site.

### 5. Limits

- **Workers Free:** a page may still pass 10 ms of CPU (#922). Rows written, calculated from the indexes: a first push of the long site costs ≈70 rows per node, so ≈1,400 nodes use the day's 100,000. Running it again the next day continues. Later pushes write only what changed.
- **The commit** still grows with the number of *changed* nodes and must finish in 30 s. Locally, the same delete and insert took 0.4 s for 3,000 long nodes and 2.3 s for 10,000 (measured). D1's own documentation warns about statements that change hundreds of MB. On a real D1, 10,000 took at most 3.7 s ("The commit on a real D1"); the server refuses a larger import at the first node page.

## Alternatives considered

| Option | Pros | Cons | Why not |
|---|---|---|---|
| **One streamed response and request** | One route each way; flat memory for a pull | One request still makes a call per body, so Free stops at ≈980 bodies; a push stays under 100 MB; a broken connection starts over | Solves memory only |
| **A job in the Worker writes an archive to R2** | One file to download; no CLI loop | Needs a job with state and expiry; does nothing for import | More machinery for half the problem |
| **Only §1** (no cap, a guard, a cheap probe) | About one PR; fixes local restore and deploy | `pull` and `push` still break at a few hundred active nodes | It is phase 1, and the place to stop if the rest is not wanted |
| **D1's export API or Time Travel** | Built in; no 50 MB limit | The whole database, users and sessions included; nothing on self-host | Not one site |
| **A generation number on `nodes`**, flipped by one pointer | A commit of constant size | Every query on `nodes` changes, and every index | Far too wide for a command run a few times a year |
| **Pin the export to a snapshot** | One point in time for free | A pull would write to production, and the working copy's unsaved changes would need a snapshot first | The second pass needs no write |

## Compatibility & migration

- **Archives and bundles:** `cloudhal.site-archive@1`/`@2` and `cloudhal.site-bundle@1`/`@2` keep their format and their readers. No contract changes.
- **Negotiation:** `GET /api/admin/features` gains `sync: {version: 1, pageBytes, pageRows}`, and since phase 4 `sync.imports: {version: 1, refs, nodes}` in it: the deployment takes imports in pages, how many names one `missing` may have, and how many nodes one import may change. When the features answer fails (anything but a `404`), a push stops instead of sending the bundle.

| CLI | Worker | What happens |
|---|---|---|
| New | New | Pages |
| New | Old | No `sync` in the answer: today's bundle. If the Worker cannot do it, the CLI says to update the deployment |
| Old | New | The bundle routes stay. A site they cannot carry gets `413 site_too_large` on a pull, decided from row counts and lengths before reading, naming the CLI version to install. Old CLIs already print a refusal's message. An old CLI's push still sends the bundle, with today's limits, and ends a push in pages that runs beside it |
| New | Phase 2 or 3 | Pull in pages; no `sync.imports`, so push sends the bundle |

- **Self-host** runs the same Workers, so it gets the same routes and migration at its next start. It runs the same Cloudflare entry too, which sets the `413`, so the image's config switches it off (`CLOUDHAL_BUNDLE_LIMIT=off`). Pages also pass nginx's default [1 MB body limit](https://nginx.org/en/docs/http/ngx_http_core_module.html#client_max_body_size), which refuses a larger push today.
- **The `413` refuses only what is certain to fail**, by lower bounds (`core-ts/src/export-pages/bundle-limit.ts`): more than 50 MB of nodes or of snapshot rows, a snapshot of more than 10,000 nodes, or 128 MB of nodes and history. A site just under them can still break the Worker as before; there a newer CLI helps too.
- **Migration (phase 4):** three empty tables; the number is taken at merge. If #912 is accepted, the commit also marks the staged nodes as dirty.
- **Going back:** an older Worker does not list `sync`, so CLIs use the bundle again. The tables stay, unread.

## Security & policy impact

- **Authorization.** Every route is under `/api/admin`, whose middleware checks the deployment token on each request (`api/src/routes/admin.ts`). Agents cannot reach them.
- **Cursors** are plain keys and carry no rights. The site comes from the URL and is in every `WHERE`, so a cursor from another site only names a position in this one. An import id works only together with its site.
- **Bodies by hash.** Readers fall back to the old global key `nodes/<hash>.json`, which is shared by all sites. `export/objects` must therefore check that such a body belongs to the site before it answers, or a known hash would read another site's content. `missing` looks only under the site's own key.
- **Hostile input.** A page is read up to a fixed size before it is parsed, is not compressed, and has a row limit. The archive's caps stay. The 1,000-statement cap also worked as an accidental node limit; phase 1 replaces it with a stated one: 50,000 nodes, the site size RFC-0059 budgets for.
- **Staged content** is never rendered, searched or listed, and goes with the site when it is deleted.

## Phases

One PR each. A counting test store records the calls, the largest result and the bytes held for each request. The tests run it at two site sizes, with small page limits, and require **the same maximum per request at both**, under 1,000 calls.

| Phase | What | Tests | Going back |
|---|---|---|---|
| **1** | §1: no cap, the guard, the cheap probe | A 1,500-node archive goes out and back; an edit between plan and batch gives `409` and survives; `deploy` to a current Worker never calls `/bundle` | Revert; nothing stored changes |
| **2** | §2: the reader, `pull`, the `413`; `exportSite` stops expanding every snapshot | Same maximum per request at both sizes; an edit, a create and a delete between pages; a squash in the middle; a cursor and a hash from another site | The Worker stops listing `sync` |
| **3** | `importSite` checks `@2` history by tree record instead of expanding each snapshot | The existing import suites; the same rows, results and refusals as a frozen copy of the import before it; the refs read, counted at two sizes; each refusal with the bad snapshot after a good one that shares its records | Revert; the stored rows are the same |
| **4** | §3: the tables, the routes, `push` | Same maximum per request at both sizes; a stop after every request, then a rerun that sends no object twice; each row of §4; every CLI and Worker pair | As phase 2 |

Phase 4 starts only after the commit was measured on a real D1 with 3,000 and 10,000 long nodes. If 10,000 does not fit well inside 30 s, a *new* site can land in chunks with its site node last, the mirror of how a site is deleted: nothing lists it before then. An existing site keeps the measured limit.

### The commit on a real D1

*Measured* on 2026-12-30 on Cloudflare: a temporary D1 (Western Europe, Workers Paid) with nothing else on it, `pnpm bench:site-history commit`. The batch is §3's: the guard, the delete and insert of `nodes` with its indexes, `asset_refs` and `entry_refs`. Nodes are about 17 KB, three languages to a translation group, with one asset and one entry reference each (assumed). Each row is one run; "replaced" writes every node of the site again.

| Nodes | Import | The whole request | SQL time of the batch | Rows written | Longest wait of another query |
|---|---|---|---|---|---|
| 3,000 | new site | 1.4 s | 0.3 s | 33,001 | 0.6 s |
| 3,000 | replaced, twice | 1.3 s, 1.3 s | 0.6 s, 0.5 s | 42,001 | 0.9 s |
| 10,000 | new site | 2.2 s | 1.0 s | 110,001 | 2.3 s |
| 10,000 | replaced, twice | 3.7 s, 3.7 s | 2.4 s, 2.2 s | 140,001 | 3.9 s |

- **10,000 nodes fit well inside 30 s**, so no site has to land in chunks, a new one included.
- **The limit:** the SQL time grows about four times from 3,000 to 10,000, a little faster than the nodes. 50,000 (`MAX_IMPORT_NODES`) was not measured. Until it is, the server refuses more than 10,000 staged nodes at the first node page.
- **Other queries wait while it runs**, since a D1 database runs one at a time. For a replace of 10,000 nodes that is a pause of up to 4 s for every site of the database.
- **Not in these numbers:** staging, which took 12.6–13.6 s for 10,000 nodes in batches made by the Worker itself, so without an upload; the import hold, releases, hosts and the list values' reset.

## Open questions

1. **When a push meets an edit made after it started, should it stop or overwrite?** Today it overwrites without a word. *Recommend:* stop and name the nodes, with `--replace` too. Phase 1 already does this for today's import (see Status), because losing an edit without a word is a bug. *Built in phase 4 too:* the commit refuses when a node it replaces has changed, with `--replace` as well.
2. **Should `cloudhal export` and `import` also run in constant memory?** *Recommend:* not now. After phases 2 and 3 the user's machine needs memory for the bodies only, not for snapshots × nodes, which is enough for some 10,000 long nodes in Node's default heap (calculated). *Answered 2026-12-30* by the coordinating agent session, under the same authority: not now.
3. **Build phase 4, or stop after phase 3?** Until it exists, a large deployment can be backed up but a lost one cannot be refilled. *Recommend:* build it, after the D1 measurement. *Answered 2026-12-30:* build it (see Status).
