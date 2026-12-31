# @cloudhal/schedules

## 0.21.1

### Patch Changes

- @cloudhal/core-contracts@0.21.1
  - @cloudhal/storage@0.21.1

## 0.21.0

### Patch Changes

- Updated dependencies [62fe0b4]
  - @cloudhal/storage@0.21.0
  - @cloudhal/core-contracts@0.21.0

## 0.20.0

### Patch Changes

- Updated dependencies [b8a2a91]
- Updated dependencies [7914191]
  - @cloudhal/storage@0.20.0
  - @cloudhal/core-contracts@0.20.0

## 0.19.0

### Patch Changes

- 19e1bb5: Cloudhal now follows D1's current limits (#907): 1,000 queries per Worker invocation on Workers Free, a `batch()` counted as one, and no query result over 50 MB.
  
  - **Large sites publish and list again.** Publishing, a first snapshot, and every list of a site's pages, entries or terms read node bodies 500 at a time. They were one query, which D1 ends once its result passes 50 MB (about 1,000 long posts in three locales). A site of up to 500 nodes still takes one query. A commenter's own export reads 1,000 comments at a time.
  - **`cloudhal blocks rename --remote` no longer runs out of calls on Workers Free.** One request writes at most 80 nodes. The 200 it allowed made about 1,800 calls to D1 and R2, past the 1,000 a Free request has, so a larger rename stopped with an error part-way.
  - **`cloudhal gc --move-bodies --remote` on Workers Free copies 40 bodies a request instead of 13,** so a pass takes a third of the requests and of the D1 rows read.
  
  The Free tick (40 statements, one release), the sweep, the comment export pages and the bulk actions keep their sizes. They bound the CPU time and the rows written, not D1's queries.
- Updated dependencies [5b4148c]
- Updated dependencies [2fa0865]
- Updated dependencies [49c355e]
- Updated dependencies [0d396f7]
  - @cloudhal/storage@0.19.0
  - @cloudhal/core-contracts@0.19.0

## 0.18.0

### Patch Changes

- 8825395: Release pinning carries the retention sweep's writer guard (RFC-0059 3a, #815). The `release_items` insert of a new or re-pinned release now runs the guard over its pinned bodies in the same batch. When the sweep is deleting one of them, or holds it in quarantine, the whole insert rolls back and the call answers 409 `gc_in_progress` (retry in a few minutes), so a release never names a deleted body. `SqlScheduleStore.createRelease` and `repinRelease` take an optional `guard` (statements appended to their batch).
- Updated dependencies [2dc60bb]
- Updated dependencies [b7eb589]
- Updated dependencies [269f255]
  - @cloudhal/storage@0.18.0
  - @cloudhal/core-contracts@0.18.0

## 0.17.0

### Patch Changes

- Updated dependencies [adf4ea9]
- Updated dependencies [7deb121]
- Updated dependencies [22373dd]
- Updated dependencies [5d39ee3]
- Updated dependencies [caf59e1]
  - @cloudhal/core-contracts@0.17.0
  - @cloudhal/storage@0.17.0

## 0.16.0

### Minor Changes

- 4f9e1dc: A run's branches can be read for review (RFC-0058 E7, #724). `BodyProposals.list` and `PageProposals.list` take `runId` (a run, or a run and its child runs) and list those runs' open proposals on the partial run indexes; `SqlSessionRuns.descendants` reads a run and the runs nested under it (4 levels, 200 runs, `truncated` past that); `proposalBlocks` reads a body proposal per block, each block's markdown now and after its operations or why they no longer apply. Over REST, `GET …/proposals?runId=` and `GET …/page-proposals?runId=` include the run's child runs and name them in `runs`, and `GET …/proposals/:proposalId/blocks` serves the per-block read (`content:read`).
- 3229fd7: Runs to review (RFC-0058 E10, #727). `GET /api/sites/:siteId/proposals/runs` (`content:read`) lists the runs whose open proposals, body or page, wait for a person, each child run grouped under the run whose review covers it, newest first, with its label, kind and state where the run store knows them, the agent of its newest proposal, and how many proposals, runs and articles or pages; paged by `limit` (at most 50) and `cursor`, with `total` and `truncated`. The answer carries the site's live `level` and lists nothing below `coordination`. Bounded at every step: core-ts's `openRunRows` reads at most 1,000 open run-filed proposals of each kind on the partial run indexes, and schedules' `SqlSessionRuns.roots` finds the run whose review covers each run by walking up `parent_run_id` by primary key, 4 levels at most.

### Patch Changes

- 12b6d85: Child-run reads search an index instead of every run of the site (#744). Migration `0045_schedule_runs_parent` adds `schedule_runs_parent`, a partial index on `schedule_runs (site_id, parent_run_id) WHERE parent_run_id IS NOT NULL`, on SQLite, D1 and Durable Object SQLite. `SqlSessionRuns`' run-tree reads (Stop's `tree`, a review's `descendants` and `roots`) now join the tree's queue first, so each level is one search of that index (or of the primary key, walking up), with or without SQLite statistics. Their SQL moves to `src/sql/run-tree-sql.ts`, and the session-run suite checks their query plans on better-sqlite3 and D1.
- Updated dependencies [5fcb093]
- Updated dependencies [568aa3c]
- Updated dependencies [12b6d85]
  - @cloudhal/storage@0.16.0
  - @cloudhal/core-contracts@0.16.0

## 0.15.0

### Patch Changes

- Updated dependencies [ad4e395]
- Updated dependencies [4dedce6]
- Updated dependencies [71e5c84]
- Updated dependencies [8ac9694]
- Updated dependencies [e3b28af]
  - @cloudhal/core-contracts@0.15.0
  - @cloudhal/storage@0.15.0

## 0.14.0

### Minor Changes

- 5223f99: Derived agent presence, session runs and `get_activity` (RFC-0058 phase A6, #572).
  - Every MCP tool call that names a node touches that node's live room after the policy decision, allowed or refused, within a 250 ms fire-and-forget budget. Reads are coalesced to one touch per agent, node and run every 10 s (in isolate memory); writes always touch. The activity comes from `activityOfTool` (`waiting_approval` for an approval wait), the step from `stepOf`, and the actor from the credential (name, a stable colour from `actorColor`, principal, mode, run, and `mcp <client name>`). People calling through MCP and sites with `live` off are never touched.
  - `open_run {siteId, parentRunId?, label?}` and `close_run {runId}`: session runs for any agent key or OAuth client, stored in `schedule_runs` with the subject `session` (migration `0038_session_runs` adds `parent_run_id` and `label`). A parent must be an open run of the same site; an idle run closes itself after 30 minutes (lazily: reads treat it as closed, and `open_run`/`close_run` write it down). Any call can pass `runId` to attach to an open session run of the same credential. `begin_run`/`end_run` are unchanged.
  - `get_activity {siteId, node?}` (`content:read`): with a node, its presence grouped by run and the fields, blocks or sections nobody is at (`free`); without, the lobby's nodes and runs. Says so when `live` is off.
  - `@cloudhal/cloudflare`'s admin Worker wires the rooms over the `ROOMS` and `LOBBIES` Durable Objects (`live-mcp.ts`); `ApiDeps.live` and the MCP server's `live` option carry them. Local `cloudhal studio`/`cloudhal mcp` have no rooms yet (#571).
  - `@cloudhal/core-ts/live` adds `ACTOR_COLORS` and `actorColor`.
- 20e5bc3: RFC-0058 phase B3: rooms hold claims and planned work.
  
  - `@cloudhal/core-ts`: the site `live` level gains `coordination` (after `presence`). `Coordination` joins a room's `ClaimBook` and `WorkPlan` with Stop, Take over and where notices go (people's sockets, or agents' mailboxes returned with their next call), and saves and restores them; `parseCoordRequest` checks the room API's requests; `applyInRoom`, `receiveInRoom` and `stopInRoom` join it to a `PresenceRoom` (which gains `actorOf`). A signed actor may carry a person's `role` (never an agent's: `roleOfActor`; agents' rights come from their mode) and whether the site is at `coordination`.
  - `@cloudhal/schedules`: `SqlSessionRuns.tree` (a run and its descendants, ≤ 500) and `stop` (marks session runs `killed` with `run_stopped`).
  - `@cloudhal/mcp-server`: new tools `claim_work`, `renew_claim`, `release_claim`, `takeover_claim`, `plan_work`, `update_work` and `stop_run`; node tools take an optional `claimId`; `get_activity` at `coordination` lists claims (intents, queue lengths) in `free.claimed`, the work board and the caller's notices. A call of a stopped session run answers `run_stopped`; below `coordination` the new tools answer `coordination_off`. `LiveRooms` gains optional `coord` and `stop`; `stopRun` and `callerRole` are exported for REST.
  - `@cloudhal/api`: `POST /api/sites/:siteId/live/runs/:runId/stop` and `POST /api/sites/:siteId/live/:kind/:nodeId/claims/:claimId/takeover` for people; Node's in-process rooms keep claims and work items in memory (a restart forgets them) and answer people's claim frames.
  - `@cloudhal/cloudflare`: `WorkspaceRoom` keeps its coordination in its storage (restored after eviction), answers `POST /coord` and people's claim frames, sends claim and work deltas and notices, and expires claims on the alarm; `durableLiveRooms` implements `coord` and `stop` (through the lobby).

### Patch Changes

- Updated dependencies [e91447a]
- Updated dependencies [bfbb0e9]
- Updated dependencies [2fd11bf]
- Updated dependencies [1c8f1bc]
- Updated dependencies [abace72]
- Updated dependencies [5223f99]
- Updated dependencies [f80e377]
- Updated dependencies [aebdcc3]
- Updated dependencies [2077754]
- Updated dependencies [197fc9e]
- Updated dependencies [753cca5]
- Updated dependencies [09fbdd3]
- Updated dependencies [c2319ec]
- Updated dependencies [c8a462c]
- Updated dependencies [f0ed39a]
- Updated dependencies [d18c2fc]
- Updated dependencies [1d09c70]
- Updated dependencies [d4f5b67]
  - @cloudhal/core-contracts@0.14.0
  - @cloudhal/storage@0.14.0

## 0.13.0

### Patch Changes

- Updated dependencies [c2ee0b1]
- Updated dependencies [c9b03e4]
- Updated dependencies [15ac095]
  - @cloudhal/core-contracts@0.13.0
  - @cloudhal/storage@0.13.0

## 0.12.0

### Patch Changes

- ae08828: Dependency updates: hono 4.13.23 (`@cloudhal/api`), temporal-polyfill 1.0.8 (`@cloudhal/core-ts`, `@cloudhal/schedules`), and in the starter that `cloudhal init` copies, Astro ^7.4.13 and Tailwind CSS ^4.3.5 (`tailwindcss` with `@tailwindcss/vite`). The Astro peer range of `@cloudhal/astro-renderer` and `@cloudhal/cli` stays `^7.4.0`.
- Updated dependencies [71e377e]
- Updated dependencies [4360189]
- Updated dependencies [0fb2f95]
- Updated dependencies [e8eabce]
- Updated dependencies [c0e8651]
- Updated dependencies [fd496b4]
- Updated dependencies [42ee52a]
- Updated dependencies [b16a16e]
  - @cloudhal/storage@0.12.0
  - @cloudhal/core-contracts@0.12.0

## 0.11.0

### Patch Changes

- Updated dependencies [5f4ce1b]
  - @cloudhal/storage@0.11.0
  - @cloudhal/core-contracts@0.11.0

## 0.10.1

### Patch Changes

- @cloudhal/core-contracts@0.10.1
  - @cloudhal/storage@0.10.1

## 0.10.0

### Patch Changes

- Updated dependencies [61825b8]
- Updated dependencies [74d7098]
  - @cloudhal/core-contracts@0.10.0
  - @cloudhal/storage@0.10.0

## 0.9.0

### Patch Changes

- Updated dependencies [3b8e846]
  - @cloudhal/core-contracts@0.9.0
  - @cloudhal/storage@0.9.0

## 0.8.0

### Patch Changes

- Updated dependencies [b6cf70f]
- Updated dependencies [d107895]
  - @cloudhal/core-contracts@0.8.0
  - @cloudhal/storage@0.8.0

## 0.7.3

### Patch Changes

- @cloudhal/core-contracts@0.7.3
  - @cloudhal/storage@0.7.3

## 0.7.2

### Patch Changes

- @cloudhal/core-contracts@0.7.2
  - @cloudhal/storage@0.7.2

## 0.7.1

### Patch Changes

- @cloudhal/core-contracts@0.7.1
  - @cloudhal/storage@0.7.1

## 0.7.0

### Patch Changes

- Updated dependencies [6057871]
- Updated dependencies [d363160]
  - @cloudhal/storage@0.7.0
  - @cloudhal/core-contracts@0.7.0

## 0.6.5

### Patch Changes

- c15218e: Second ReDoS sweep (#174). Input that made a regex backtrack is now handled in linear time; results are unchanged.
  
  - **Unauthenticated password-reset request.** `POST /api/password-reset/request` (and invite creation) checks the address length before anything else, and the address check no longer backtracks: `a@` followed by many dots used to cost seconds of CPU per request. Public token endpoints (`/api/password-reset/*`, invite acceptance) refuse a JSON body over 64 KiB with `413 payload_too_large`, whether or not it declares a `content-length`.
  - **core-ts.** Redirect path normalising and matching (on every site request): `normalisePath`, `joinTarget`, and `ancestorPaths`, which no longer lists ancestors that no redirect can match: those longer than a `from` may be (1024 code points) or holding `//`. Directive lines in search text keep their braces on one line, so a directive whose `{…}` spans a lone `\r` is no longer read as one. Search text built at publish time: fenced code, links, images and tags. SVG upload checks: CSS comments, `url(…)` references (about cubic on `url(` followed by spaces) and width/height lengths (new `css-scan.ts`).
  - **schedules.** The feed check's CDATA, element and `<enclosure>`/`<media:content>` url scans, and `urlPath`.
  - **agent-runtime.** SKILL.md frontmatter lines (a line of spaces was quadratic).
  - **Studio** (in `@cloudhal/cli`): the markdown body editor's trailing-newline trims.
- Updated dependencies [b0ebd95]
  - @cloudhal/storage@0.6.5
  - @cloudhal/core-contracts@0.6.5

## 0.6.4

### Patch Changes

- @cloudhal/core-contracts@0.6.4
  - @cloudhal/storage@0.6.4

## 0.6.3

### Patch Changes

- @cloudhal/core-contracts@0.6.3
  - @cloudhal/storage@0.6.3

## 0.6.2

### Patch Changes

- d91ef8f: Dependency patch updates (#115). `@cloudhal/api` depends on Better Auth 1.7.12 and on exactly the versions it uses itself: `@better-auth/core` and `@better-auth/api-key` 1.7.12, `@better-auth/utils` 0.5.0 and `better-call` 1.4.4. `@cloudhal/cloudflare` asks for zod ^4.6.7 (GHSA-mrhx-c7xc-m3w5 is fixed in 4.6.6). `@cloudhal/core-ts` and `@cloudhal/astro-renderer` use marked ^18.1.1. `@cloudhal/core-ts` and `@cloudhal/schedules` use temporal-polyfill 1.0.6. `@cloudhal/astro-renderer` uses vite ^8.3.5. The Studio shipped in `@cloudhal/cli` is built with React 19.3.1, TanStack Router 1.170.46 and TanStack Query 5.104.5. marked 18.1.1 splits a few unusual markdown inputs differently: a blockquote ends before an unquoted line that follows a heading, rule or HTML block, and indented HTML blocks interrupt a paragraph. A stored body like that keeps rendering and shows virtual block ids until its next write.
- 8a30e30: The `./testing` subpath now ships. The published packages pointed `./testing` at `dist/src/testing.js` and `.d.ts`, but the build left those files out, so importing `@cloudhal/{storage,analytics,comments,schedules}/testing` failed with ERR_MODULE_NOT_FOUND. The suites run on your own vitest, 3 or later, which is an optional peer dependency. `@cloudhal/storage`'s Miniflare helpers also load your own `miniflare`, an optional peer of any version. The ranges are wide on purpose. When a direct dependency's optional peer does not match the copy in your project, npm stops with ERESOLVE, even if nothing imports `./testing`. No semver range matches the prerelease miniflare that wrangler currently brings in, so with a narrower range npm would install a second miniflare beside it.
- Updated dependencies [970c8a1]
- Updated dependencies [6cb7945]
- Updated dependencies [8a30e30]
  - @cloudhal/storage@0.6.2
  - @cloudhal/core-contracts@0.6.2

## 0.6.1

### Patch Changes

- @cloudhal/core-contracts@0.6.1
  - @cloudhal/storage@0.6.1

## 0.6.0

### Patch Changes

- Updated dependencies [321e8be]
  - @cloudhal/core-contracts@0.6.0
  - @cloudhal/storage@0.6.0

## 0.5.0

### Patch Changes

- Updated dependencies [672b993]
  - @cloudhal/core-contracts@0.5.0
  - @cloudhal/storage@0.5.0

## 0.4.0

### Patch Changes

- Updated dependencies [c287a09]
  - @cloudhal/core-contracts@0.4.0
  - @cloudhal/storage@0.4.0

## 0.3.13

### Patch Changes

- @cloudhal/core-contracts@0.3.13
  - @cloudhal/storage@0.3.13

## 0.3.12

### Patch Changes

- @cloudhal/core-contracts@0.3.12
  - @cloudhal/storage@0.3.12

## 0.3.11

### Patch Changes

- Updated dependencies [55deb41]
  - @cloudhal/core-contracts@0.3.11
  - @cloudhal/storage@0.3.11

## 0.3.10

### Patch Changes

- @cloudhal/core-contracts@0.3.10
  - @cloudhal/storage@0.3.10

## 0.3.9

### Patch Changes

- @cloudhal/core-contracts@0.3.9
  - @cloudhal/storage@0.3.9

## 0.3.8

### Patch Changes

- @cloudhal/core-contracts@0.3.8
  - @cloudhal/storage@0.3.8

## 0.3.7

### Patch Changes

- @cloudhal/core-contracts@0.3.7
  - @cloudhal/storage@0.3.7

## 0.3.6

### Patch Changes

- @cloudhal/core-contracts@0.3.6
  - @cloudhal/storage@0.3.6

## 0.3.5

### Patch Changes

- @cloudhal/core-contracts@0.3.5
  - @cloudhal/storage@0.3.5

## 0.3.4

### Patch Changes

- @cloudhal/core-contracts@0.3.4
  - @cloudhal/storage@0.3.4

## 0.3.3

### Patch Changes

- @cloudhal/core-contracts@0.3.3
  - @cloudhal/storage@0.3.3

## 0.3.2

### Patch Changes

- @cloudhal/core-contracts@0.3.2
  - @cloudhal/storage@0.3.2

## 0.3.1

### Patch Changes

- Updated dependencies [4a46df0]
  - @cloudhal/storage@0.3.1
  - @cloudhal/core-contracts@0.3.1

## 0.3.0

### Patch Changes

- Updated dependencies [c70d3fa]
  - @cloudhal/storage@0.3.0
  - @cloudhal/core-contracts@0.3.0

## 0.2.0

### Patch Changes

- @cloudhal/core-contracts@0.2.0
  - @cloudhal/storage@0.2.0

## 0.1.1

### Patch Changes

- @cloudhal/core-contracts@0.1.1
  - @cloudhal/storage@0.1.1

## 0.1.0

Initial public release. See the [README](https://github.com/cloudhal-dev/cloudhal#readme) and the [docs](https://github.com/cloudhal-dev/cloudhal/tree/main/docs).
