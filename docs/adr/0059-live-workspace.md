# ADR-0059: Live workspace: server-authoritative rooms per document, agents through MCP only, claims as leases, a commit-based collab authority for bodies, no CRDT as the source of truth

- Status: Accepted (2026-12-07, with RFC-0058 and every open question's recommended answer).
- Date: 2026-12-05 (revised 2026-12-07 against `origin/main` `a7e12ae5`; amended 2026-12-11, #597: on Node the rooms run in `cloudhal studio` only, since `cloudhal dev` serves no API and no `/mcp`)
- Related:
  - [RFC-0058](../rfcs/0058-live-workspace.md) (this decision's design).
  - Research notes: [docs/engineering/live-workspace-research.md](../engineering/live-workspace-research.md).
  - Amends ADR-0028 and RFC-0014's "Yjs later, as a transport only". Supersedes RFC-0020 §6's session object for build sessions.
  - Amends RFC-0008 §11.2 (a `session` run subject) and, for live nodes only, RFC-0014 §4 invariant 1 (snapshots per session segment and per run).
  - RFC-0047 (workerd cluster); RFC-0044 (OAuth audience); RFC-0046 §8 (lifecycle changes); RFC-0056 / ADR-0058 (browser agents; Studio deferred); ADR-0053 (reference, not dependency); ADR-0004 and ADR-0011 (stateless MCP, policy); ADR-0015 (agent modes); ADR-0018 (roles).
- Sources:
  - The code at `origin/main` `a7e12ae5`: `build-rooms.ts`, `api/src/build.ts`, `routes/pages.ts:74-151`, `ArticleEditorPage.tsx:190-199`, `migrations/0003_agent.ts`, `selfhost/workerd-config.ts`, `mcp-server/src/schedule-tools.ts:1372-1490`, `server-call.ts:141`, `core-ts/src/store/catalog-check.ts`, `cli/src/commands/mcp.ts`, `scripts/release-bundle/standard.ts`, `schedule-run.schema.json`.
  - workerd v1.20261203.1, read from the source: `server/cluster.rs`, `cluster/leader.rs`, `cluster/logic/handoff.rs`, `cluster/logic/lease.rs`, `server/actor.rs`, `io/actor-sqlite.c++`; commit `e6ae26db0a`; open issues workerd#8275, #8155, #9017 (checked 2026-12-07).
  - Cloudflare: [DO limits](https://developers.cloudflare.com/durable-objects/platform/limits/), [state API](https://developers.cloudflare.com/durable-objects/api/state/), [WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/), [workerd clustering](https://developers.cloudflare.com/changelog/post/2026-12-03-workerd-self-hosted-durable-objects/) (checked 2026-12-05 and 2026-12-07).
  - WordPress: [RTC removed from 7.0](https://make.wordpress.org/core/2026/05/08/rtc-removed-from-7-0/), [server-aware collaboration](https://make.wordpress.org/core/2026/09/18/moving-to-a-server-aware-approach-for-collaboration/) (a proposal), [sync-engines guide](https://make.wordpress.org/core/2026/10/14/real-time-collaboration-a-guide-to-sync-engines/).
  - EmDash: [collaborative editing post](https://emdashcms.com/blog/how-we-built-collaborative-editing) (2026-11-17), and `emdash-cms/emdash@3586a704` `packages/core/src/rooms/room.ts`, `proposals/real-time-co-editing.md`, PRs emdash-cms/emdash#4632, #5179, #5193.
  - [prosemirror-collab](https://prosemirror.net/docs/guide/#collab); [prosemirror-collab-commit](https://github.com/stepwisehq/prosemirror-collab-commit); [Yjs validation thread](https://discuss.yjs.dev/t/validation-security-and-middleware/2229); [tldraw sync](https://tldraw.dev/docs/sync); [Figma multiplayer](https://madebyevan.com/figma/how-figmas-multiplayer-technology-works/).
  - [Liveblocks agentic users](https://liveblocks.io/docs/use-cases/agentic-users); [Sanity real-time MCP](https://www.sanity.io/engineering/the-dream-of-real-time-mcp); [MCP 2026-07-28 changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog); [Kleppmann on fencing](https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html).

## Context

People and agents edit the same nodes and see each other only through a 409:
- Build rooms are listen-only and cover pages only.
- The editors save whole nodes.
- Agents are invisible until their writes land.

Self-host now runs SQLite Durable Objects on a workerd cluster (RFC-0047), with one leader per object and cross-instance WebSocket routing. A room written once therefore runs on Cloudflare and on every installation.

Every write must still be authorized by the policy engine, attributed and snapshotted. A peer-to-peer CRDT can't guarantee that: Yjs has no per-update veto. WordPress pulled browser-only sync from 7.0 over robustness and has proposed a server-aware approach, with the engine still open.

The owner's measure is tens to hundreds of agents live on one article or page, beside dozens of people, remote or local. Cloudhal serves model clients' own orchestration rather than competing with it (2026-12-05).

## Decision

1. **One room per document.**
   - `WorkspaceRoom` (`ROOMS`, `idFromName("<siteId>:<kind>:<nodeId>")`, DO migration `v3`, self-host key `cloudhal-workspace-room`) orders, validates, authorizes and fans out every live operation on a node.
   - A `SiteLobby` per site holds the coarse "who is where" roll-up for lists and the dashboard.
   - `BuildRoom` becomes frames of the page's room and stays as a thin forwarder, because the release manifest can't express a `deleted_classes` migration.
   - Phase A's release is a Durable Object lifecycle change (RFC-0046 §8): no code rollback past it; the site setting is the rollback.
   - On Node the same classes run in process.
2. **The store stays the truth.** Rooms commit through the existing store write paths (CAS on `rev`, block provenance, audit, snapshots) in checkpoints: after 2 s of quiet, every 50 steps, on the last leave, and at least every 30 s. Snapshots are taken per session segment and at a run's first write on a node. The write checks (`checkCatalog`, `checkFormWrites`, the caption check, the gates) run per op under the op's actor, and again at the checkpoint as a backstop. Writes that bypass the room notify it (`LiveObserver`) and are rebased into it from `bodyDiff`.
3. **No CRDT as the source of truth.**
   - Bodies use a central step authority with a commit-based collab protocol: the room rebases a stale batch itself (the same algorithm as the client's `rebaseSteps`) and returns it as committed, by `batchId`; only a step that no longer maps is refused, with the rest of its batch. Stock prosemirror-collab can't be used as is, because its client would apply a server-rebased batch twice.
   - Fields use last writer wins per field, with a `field_moved` notice.
   - Pages and surfaces use sequenced JSON Patch through the `patch_draft` pipeline, last writer wins per property keyed by component id.
   - Loro is the candidate if long offline editing or lasting branches are ever required, behind the same room interface.
4. **Agents go through MCP only: they call, and may listen.**
   - Presence is derived from tool calls: 90 s after the last call, kept for an open run. A write's touch rides in its room request; read touches are coalesced to one per agent per node every 10 s.
   - An agent that wants a stream uses MCP 2026-07-28's `subscriptions/listen` on `/mcp` (added in phase B). There is no agent WebSocket, so agent keys and RFC-0044 OAuth tokens keep one audience and one policy path.
   - `cloudhal mcp` gains a local mode that goes through a running `cloudhal studio` process's rooms, and a `--remote <origin>` proxy mode. Without either, its writes are external writes.
     - *Amended 2026-12-11 (#597):* this bullet first read "a running `cloudhal studio`/`dev` process's rooms". `cloudhal dev` serves no API, no `/live` and no `/mcp` (it is Astro's dev server and the scheduler), so on Node the rooms run in `cloudhal studio` only. This corrects a statement of fact; it is not a decision to keep rooms out of `cloudhal dev`.
   - Agents write RFC-0014 body ops, JSON Patch and field sets, never keystroke steps.
   - On a live node the MCP server routes writes through the room, which sequences and group-commits them: one CAS per checkpoint, audit rows in the same batch, the reply after the op-log batch (250 ms) is durable. Replies keep their fields and gain optional `seq`, `pending`, `notices`.
   - Tools: `get_activity`, `open_run`/`close_run` (session runs, nested by `parentRunId`), `claim_work` (with `wait`, `workItemId`), `plan_work`, `update_work`, `renew_claim`, `release_claim`. Every node tool gains `runId?` and `claimId?` and returns `notices[]`.
5. **Claims are leases with fences.**
   - Soft claims are advisory. Exclusive claims are for editors and above, or for agents in `auto`/`bypass` mode on at most 20 blocks.
   - TTL is at most 15 min. Overlap is checked when a claim is made.
   - The fence is the `rev` and the block hashes every write already carries.
   - Editors and above can take over a claim; the holder's work is checkpointed first.
6. **People win, and agents scale by scope.**
   - An agent's write lands directly where no one else is present or claiming.
   - It becomes a proposal where a person occupies or claims the target.
   - It becomes a run branch only when someone else is present and one run makes a large rewrite (more than 20 blocks, or a page restructure as RFC-0058 §6 defines it). Other agents are never a reason for a branch, and a planned `patch_draft` on a node nobody else is working on is direct (RFC-0054 §3).
   - Pages gain a proposal form (`page_proposals`) in phase C; bodies use `body_proposals`.
   - Agents coordinate with fine-grained claims, FIFO claim queues and orchestrator work items (`LiveWorkItem`, kept apart from claims so plans outlive 15-min leases).
   - People's frames are served first. Per-agent token buckets give `slow_down`, not errors. `live.maxAgents` caps agents per principal.
   - A person typing inside an agent's claim preempts it. Stop ends a run's further writes.
7. **One protocol, two transports.**
   - The `live-frame` root schema defines the frames (a `oneOf` by `kind`; build events wrapped), with `LiveActor`, `LiveLocator`, `LiveActivity`, `LiveClaim` and `LiveWorkItem` added to `common.schema.json`.
   - The `/live` WebSocket is Studio's: hibernatable, tagged, small attachments, auto-response ping, stalled sockets found by `getWebSocketAutoResponseTimestamp`. Server-sent events down plus `POST` up is the fallback. Node gains a WebSocket dependency.
   - The admin Worker authenticates and signs the actor for the room.
8. **The failure model is built for the workerd cluster.**
   - Rooms broadcast from memory, log ops to their SQLite in 250 ms batches, and resync clients by `seq`/`version` after any close.
   - Every room endpoint is idempotent (`batchId`, `ifHash`, upsert touches), because runtimes retry DO calls; node ids travel in every request (workerd#9017); requests stay far below workerd#8275's ~2 MB failure.
   - Clients resend unacknowledged steps idempotently and keep editing offline through the ~20 s crash window.
   - Every Worker → room response body is read or cancelled.
9. **Model clients are served, not competed with.**
   - Claude, ChatGPT, Cursor and other clients keep their own orchestration. Cloudhal gives it a governed, shared, live place to land:
     - session runs for every agent key and OAuth client, nested by `parentRunId` (`open_run`; `begin_run` stays for automations);
     - `plan_work` and `claim_work` as the client's plan made shared and durable;
     - the client's one big write as a first-class landing, its active work items marked in the preview (MCP servers never see partial input, so no ghosts for external clients);
     - `get_activity` listing free scopes;
     - compact replies and digests;
     - a `live-collaboration` skill;
     - `subscriptions/listen` on `/mcp`, and `cloudhal mcp`'s local and remote modes for stdio clients.
   - No client gets a private API.
10. **Scale is the design target.** Tens to hundreds of agents on one document, beside dozens of people, remote or local.
   - Interest management: people get every op batched every 50 ms; agents get their scopes plus a 1 s digest.
   - The throughput target is at least 500 ops/s per room with 200 agents and 10 people.
   - Nightly swarm gates run on Miniflare and on a workerd cluster, including a crowd scenario of 30–50 people in the same paragraphs.
   - Dozens of people are served by server-side rebase of stale step batches, with refusal only when a step no longer maps and priority for a client refused three times in a row.
   - Human connections have an op budget too (30 ops/s, bursts of 100), so a browser agent driving a person's Studio can't flood a room under people's priority (RFC-0056 left Studio's browser agents to a later RFC).
   - People's remote carets are filtered by viewport.
   - Pages that outgrow a room split by section, with the page room as coordinator.
11. **Rollout is phased behind a site setting** `live` (`off | presence | coordination | bodies`), kept in the admin Worker like `agents.webmcp`, not in the RFC-0042 handshake:
   - 0: spike and measurements, CI-only;
   - A (`presence`): presence, lobby, session runs;
   - B and C (`coordination`): claims, work items, agent landings, MCP listen, fields, pages, page proposals;
   - D (`bodies`): bodies, once the nightly gates are green;
   - E: follow mode and the run-branch review screen.
   The audit log gains `node_kind`, `node_id`, `seq` and `channel` in phase A.

## Alternatives considered

| Alternative | Pros | Cons | Why not |
|---|---|---|---|
| Yjs (y-partyserver / Hocuspocus) as the document | Mature, offline merge | No per-update veto; valid updates can merge into invalid documents; v14 unfinished | Breaks "every write authorized and attributed" |
| EmDash's Yjs room: the room is the only saver, authorization at join and at save | Same stack, proven, offline merge and cursors from Yjs | No per-update veto; one actor per save; agents not participants; pinned, monkey-patched y-tiptap | Its durability, merge, admission and nightly gates are adopted (a reference, not a dependency, as ADR-0053 sets for UI SDK); the model itself is the fallback if our authority proves too costly |
| Loro as the document | MIT, fork/checkout | Same missing veto; young binding | Kept for later, behind the room interface |
| Liveblocks hosted | Everything built | Third-party data path; AGPL server; no self-host parity | Self-host must behave the same |
| Agents SDK state | Validate-then-broadcast; runs on any DO | Whole-state replace and broadcast | Not a document model |
| Stock prosemirror-collab (client refuses and rebases) | Unmodified upstream client | A slow client can be refused over and over with dozens typing; a server-rebased batch would be applied twice by the stock client | Commit-based protocol, adapted from `prosemirror-collab-commit` without a dependency (ADR-0053) |
| An agent WebSocket on `/live` | Lower latency per op | A second audience for OAuth tokens (RFC-0044 binds `/mcp`); a private agent protocol | Agents listen on `/mcp`; people use `/live` |
| Document locks only | Simple | One writer at a time; agents block or are blocked | Taken for "take over" UX only |
| One room per site | One object | Every keystroke on one ~1,000 req/s object | Lobby per site, room per document |

## Consequences

- **Positive.**
  - People and agents see who is where and what they are about to do.
  - Agents stop rewriting text under a person's cursor.
  - Conflicts surface before work is wasted.
  - The same rooms run on Cloudflare, on workerd clusters and on Node.
  - The audit log can answer "who touched X".
  - RFC-0020's planned session object finally exists, as the page room.
- **Negative.**
  - We own a collaboration authority: step validation, block-id mapping and server-side rebase.
  - Two more DO classes and a protocol to version.
  - The Tiptap schema and Markdown codec are split from React and Kumo into a Worker-safe `@cloudhal/core-ts/body-doc`, which adds to the admin Worker bundle.
  - Session runs widen RFC-0008's run model; readers of `subject.kind` must handle `session`.
- **Risks.**
  - **Worker cost of the codec.** Server-side parse cost for large bodies (Open question 1); measured in phase 0.
  - **Commit latency on workerd.** Bucket-commit latency and output gates on the cluster (Open question 2).
  - **Sockets on handoff.** workerd's cluster tests have no WebSocket cases. Phase 0's smoke is our test.
  - **Cluster upgrades are full-stop.** The bucket format change of v1.20261202.1 (`own.json` → `leader.json`) is handled by `cloudhal selfhost migrate-bucket` and a start-up guard (#414). Later format changes need the same treatment, and rooms must survive a full-stop upgrade like any Durable Object.
