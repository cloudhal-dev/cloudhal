# Live workspace: research notes (2026-12-05)

Background for [the live workspace RFC](../rfcs/0058-live-workspace.md). The question: how should writers, editors and agents see each other and work on the same site, page, article and block at the same time, on Cloudflare and on the self-host workerd cluster (RFC-0047)? Facts were checked on 2026-12-05 and again on 2026-12-07. Anything marked *(unverified)* is an inference or a secondary source.

## 1. Where Cloudhal stands (`origin/main` 6d1c5c93, rechecked at a7e12ae5 on 2026-12-07)

- **Build rooms exist but only listen.**
  - `packages/cloudflare/src/build-rooms.ts` has one `BuildRoom` Durable Object per page (`idFromName(pageId)`, no site id). It keeps no state. Writes `POST /publish` to it and it fans the text out to hibernatable WebSockets. It answers 429 past 20 viewers, and `webSocketMessage` ignores what viewers send.
  - Studio reads the stream as server-sent events: `GET /api/sites/:siteId/pages/:pageId/build/events` (`packages/api/src/routes/pages.ts:74-151`) carries `STATE_SNAPSHOT`, `STATE_DELTA` and `CUSTOM validation_failed`. The actor is reduced to `{kind, name}`.
  - `BuildHub` (`packages/api/src/build.ts`) has an in-process version for `cloudhal studio`/`dev`.
  - RFC-0020 §6 planned more: a session object holding the draft, checkpoints, undo and session tools. None of it was built (RFC-0020 Status).
- **Concurrency is optimistic and after the fact.**
  - Every write is a CAS on `rev`, and composite writes add `op_guards`.
  - RFC-0014 body operations rebase when every targeted block hash is unchanged, and proposals act as tracked changes.
  - The entry and page editors save the whole node on an explicit save, with no conflict UI (`ArticleEditorPage.tsx:190-199`). A person learns about another writer only from the 409.
  - The only lock is a scheduled release's hold on a node (`ScheduledLockedError`, `core-ts/src/errors.ts`).
- **Agent activity is recorded but can't be queried by node.**
  - `begin_run`/`end_run` exist, for automations only: a run's subject is a release or an automation (`schedule-run.schema.json`). The audit table (`migrations/0003_agent.ts`) has no node column, so the target lives only inside `input` JSON.
  - Notifications are computed per request and stored nowhere. There is no presence, claim or lease anywhere in code or docs.
- **The MCP server is stateless.** It follows spec 2026-07-28 (ADR-0004), so presence for agents has to come from their tool calls, not from a session.
- **Earlier decisions deferred this work.** RFC-0001 deferred a CRDT. RFC-0014 and ADR-0028 approved "Yjs later, as a transport only".

## 2. Engines and sync servers

| Option | Model | Server can refuse an edit? | Licence | State on 2026-12-05 |
|---|---|---|---|---|
| Yjs + y-prosemirror | Peer CRDT | No hook; updates are all-or-nothing, so the server has to decode, check and roll back on both sides ([forum](https://discuss.yjs.dev/t/validation-security-and-middleware/2229), [forum](https://discuss.yjs.dev/t/is-there-a-way-to-reject-an-update-for-a-doc/3805)) | MIT | v13.6.33 stable; v14 still rc.30 (2026-11-14); the `@y/prosemirror` rewrite has unfinished APIs ([blog](https://nick-the-sick.pckt.blog/yjs-14-at-yprosemirror-wwv64pw)) |
| Loro + loro-prosemirror | CRDT (Fugue, Eg-walker ideas), movable tree, fork/checkout | Only causally invalid tree moves (1.18) | MIT | 1.20.0 (2026-12-04) ([releases](https://github.com/loro-dev/loro/releases)) |
| Automerge 3 | CRDT, Peritext rich text | No | MIT | 3.0 (2025-07); ProseMirror binding is beta ([blog](https://automerge.org/blog/automerge-3/)) |
| Eg-walker | Event graph, between OT and CRDT | n/a | Research | EuroSys 2025 ([paper](https://arxiv.org/abs/2409.14252)) |
| prosemirror-collab | Central authority orders steps, clients rebase | **Yes, per batch of steps** | MIT | Stable ([guide](https://prosemirror.net/docs/guide/#collab)) |
| Hocuspocus 4 | Yjs server | Per connection only (auth, read-only) | MIT | 4.0.0 on 2026-04-23; 4.9.0 now |
| tldraw sync | Server-authoritative push/pull/rebase on a DO + SQLite | **Yes**: schema validation and `authorizeRecord` ([docs](https://tldraw.dev/docs/sync)) | Licence key *(unverified)* | Production |
| Zero (Rocicorp) | Server-authoritative custom mutators | **Yes**: "the server mutator always takes precedence" ([docs](https://zero.rocicorp.dev/docs/custom-mutators)) | Open source | 1.x; needs Postgres |
| Figma | Server orders events; per-property last-writer-wins | **Yes** (for example tree cycles) ([Wallace 2019](https://madebyevan.com/figma/how-figmas-multiplayer-technology-works/)) | Proprietary | — |
| Liveblocks | Own storage engine + Yjs on DOs | Room permissions only | Server AGPL-3.0-or-later (2026-02), clients Apache-2.0 | Hosted ([blog](https://liveblocks.io/blog/open-sourcing-the-liveblocks-sync-engine-and-dev-server.md)) |
| json-joy | JSON CRDT | No | **AGPL-3.0-only** since 18.x | Active |
| Cloudflare Agents SDK state | One JSON state per agent, broadcast; `validateStateChange` | Yes, but whole-state replace | MIT | `agents@0.35.0` (2026-12-04); state runs on any Durable Object, workerd clusters included ([docs](https://developers.cloudflare.com/agents/api-reference/store-and-sync-state/), [workerd#9017](https://github.com/cloudflare/workerd/issues/9017)) |

**WordPress points the same way, but hasn't settled it.**
- Real-time collaboration was cut from WordPress 7.0 on 2026-05-08 ([post](https://make.wordpress.org/core/2026/05/08/rtc-removed-from-7-0/)). The reason given was robustness: race conditions, server load, memory and fuzz failures.
- On 2026-09-18 the core team *proposed* a server-aware approach ([post](https://make.wordpress.org/core/2026/09/18/moving-to-a-server-aware-approach-for-collaboration/)). With browser-only sync the server could not attribute edits: an author's `<script>` could be saved under an administrator's permissions, and REST or CLI writes overwrote collaborators. The plugin is exploratory and the engine is undecided; a server-side Yjs engine (yjs-server, in PHP) is still a candidate.
- Its [sync-engines guide](https://make.wordpress.org/core/2026/10/14/real-time-collaboration-a-guide-to-sync-engines/) (2026-10-14, updated 11-20) lists an "intent log" candidate: the server reconciles operations with OT and sets conflicts aside for review. That is the closest prior art to Cloudhal's design. In its comments Kevin Jahns (Yjs) confirms that Yjs has no per-update veto.
- The direction the server takes (every update reaches it, and it records the author, checks authorization, merges and stores) is Cloudhal's policy engine in one sentence. A peer-to-peer CRDT as the source of truth is ruled out for that reason, which is ours, not WordPress's stated one.

**What other CMSs do.**
- Sanity sends fine-grained patches that the server applies and forwards ([docs](https://www.sanity.io/docs/studio/from-input-components-to-real-time-safe-patches)). Its real-time MCP prototype (2026-10-30) shows agents in presence with an "[Agent]" badge ([blog](https://www.sanity.io/engineering/the-dream-of-real-time-mcp)):
  - presence is scoped to fields, because document-level presence made agents too cautious;
  - agents pause while a person edits;
  - agent writes carry revision checks.
- Directus uses field locks plus avatars. Payload has document locks, with multiplayer editing listed as "coming soon" for enterprise. Ghost has nothing.

**EmDash (1.5 at the post, 1.7.0 since 2026-12-01; Cloudflare's MIT-licensed CMS on Astro, Workers and Durable Objects) is the closest prior art among CMSs.**
Sources: the [post](https://emdashcms.com/blog/how-we-built-collaborative-editing) (2026-11-17), and the code read at `emdash-cms/emdash@3586a704` (2026-12-04): `packages/core/src/rooms/room.ts`, `proposals/real-time-co-editing.md`, PRs #4695, #4632, #5179, #5193, issue #4809.
- **Design.**
  - One room per open entry: a Durable Object on Cloudflare (`acceptWebSocket`, connection info in the attachment), and in process on Node (the `ws` package on the `@astrojs/node` server).
  - The room holds a Yjs document. Rich-text fields are `Y.XmlFragment`s; other fields are last-writer-wins values in a `Y.Map`.
  - The room is the only saver. It saves through the content API's save function after 2 s of quiet and at least every 10 s, as the most recent editor, and lists every editor in the revision's `edited_by`.
  - ProseMirror and the Portable Text converter run in the Worker (emdash-cms/emdash#5285, 2026-12-05, drops them from the bundle only when co-editing is off). Its proposal names prosemirror-collab as its own fallback if its schema-safety gate fails, and emdash-cms/emdash#5302 disconnects a Node collaborator who falls 8 MB behind.
- **Authorization is coarse, by choice.**
  - At join: a single-use 60 s token bound to edit or view access and to a fingerprint of the build (version and commit) and the editor schema's hash. A connection lives 15 min, after which the client must rejoin.
  - At save: one actor, validation and hooks.
  - Updates are checked only structurally: viewers' updates are ignored, and a size or decode failure resets the socket. Invalid content can live in the shared document until a save refuses it. The RFC accepts that "one user's save holds others' edits" and that there are no field-level roles.
  - **This confirms our premise: a Yjs room does not authorize or validate each update. EmDash decided not to need that.**
- **Agents are not participants.** Presence for agents and API callers is a non-goal. MCP writes are outside writes that lose to in-room edits of the same field. There are no claims, suggestions or agent attribution.
- **Patterns worth reusing, whatever the engine:**
  - The room is the only saver, and it stores its updates before each save. Ops logged within 1 s; a dead object loses at most that, which reconnecting clients resend.
  - "Saved" means the checkpoint contains the client's last own edit, deletions included. A state vector misses deletions.
  - Outside writes merge per field against a merge base, using canonical-JSON hashes; rich text is diffed in place. Writers notify the room only after their commit.
  - State that can't be saved for an hour becomes a recovery revision.
  - Rejoin every 15 min; a client from a different lineage resets and keeps its edits as a recovery revision.
  - A 1 MB per-update cap; 25 connections per room, 5 per user.
- **Nightly invariant gates.** A convergence harness (100,000 seeds) checks that replicas converge, every checkpoint contains the previous one, no saved word is lost and no word is duplicated. A schema-safety fuzz runs 3 editors × 200 edits × 10,000 runs.
  - The fuzz found y-prosemirror silently deleting merged content that broke the editor schema. PR #4632 measured 31 of 2,000 runs; the post says 12.1%, a figure not found in the repo.
  - The fix was looser `listItem`, `blockquote` and table rules, and normalizers that run only on local transactions.
  - The gates failed nightly from about 11-12 to 12-01 (issue #4809). A memory leak hid a real text-loss and duplication bug, fixed in #5179 and #5193.
  - Still open: concurrent line breaks inside one text node duplicate text; "turn into", drag, wrap and join lose concurrent typing in that block. These depend on upstream tiptap bugs, and `@tiptap/y-tiptap` is pinned exactly because it is monkey-patched.

## 3. Durable Objects on Cloudflare and on a workerd cluster

**Cloudflare** ([limits](https://developers.cloudflare.com/durable-objects/platform/limits/), [state API](https://developers.cloudflare.com/durable-objects/api/state/), [WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)):
- 32,768 hibernatable WebSockets per object, at most 10 tags per socket and 16 KiB per attachment.
- `setWebSocketAutoResponse` answers pings without waking the object.
- About 1,000 requests per second per object (a soft limit).
- Cloudflare recommends batching 10–100 messages per frame every 50–100 ms.
- Incoming messages are billed 20:1, and hibernation-eligible time is not billed.
- Deferred code updates keep hibernated sockets connected (changelog 2026-10-30). Clients must still reconnect whenever a socket closes (2026-11-19).

**workerd cluster.** Read from the source at v1.20261203.1 (2026-12-04): `cluster.rs`, `leader.rs`, `logic/handoff.rs`, `logic/lease.rs`, `actor.rs`, `io/actor-sqlite.c++`, `workerd.capnp`. No release after it as of 2026-12-07:
- **One leader per object.** Each object has exactly one leader instance. Any instance forwards HTTP, WebSocket upgrades and JS RPC to it over one authenticated Cap'n Proto session per peer. That session is signed but unencrypted, so it belongs on a private network; a public address is refused unless `unsafePublicAddress` is set.
- **No broadcast between instances** *(inferred: the cluster code has no pub/sub)*. All fan-out goes through the owning object.
- **Writes are acknowledged after the bucket upload.** A commit is acknowledged once the bucket holds it and `leader.json` still names the epoch. Commits are grouped, but output gates hold outgoing messages until then (`io/actor-sqlite.c++:243-262`, `outputGate.lockWhile` around the commit; `allowUnconfirmed` skips it). So the hot path of a room must not wait on storage.
- **Handoff closes WebSockets.** On SIGTERM, "WebSockets an object here accepted close as it is handed off". A killed instance leaves its objects unavailable until the 20 s lease expires (`logic/lease.rs`: renewed every 3 s, 4 s timeout; RFC-0047 measured ~16 s of 500s). The 20 s is a constant with no setting ([workerd#9015](https://github.com/cloudflare/workerd/issues/9015), closed as not planned). A `fetch()` to an object that moved is forwarded; a JS RPC call may fail once and can be retried.
- **Hibernation works.** An actor idle for 10 s is shut down with its WebSockets hibernated. `acceptWebSocket`, `getWebSockets(tag)` and `setWebSocketAutoResponse` are implemented.
- **Some things are missing.** There are no location hints or read replicas ("workerd has only primaries") and no point-in-time recovery. The cluster tests have no WebSocket cases, so WebSockets on handoff are untested upstream.
- **The cluster bucket format changed in v1.20261202.1** (commit `e6ae26db0a`): the per-object record moved from `own.json` to `leader.json`. v1.20261203.1 reads only `leader.json`. Instances of the two versions can't share a bucket, and a rolling upgrade could put two leaders on the same object. **Settled on main (#414, commit `27e0b3c7`, 2026-12-06):** `cloudhal selfhost start` refuses a bucket that still has `own.json` records, `cloudhal selfhost migrate-bucket` copies them to `leader.json`, upgrades are full-stop, `scripts/upgrade-smoke.ts` covers it in CI, and the image now pins 1.20261203.1.
- **Open issues that matter to rooms (2026-12-07):** [workerd#8275](https://github.com/cloudflare/workerd/issues/8275), where a request writing about 2 MB or more can fail to commit ("capture lost"); [workerd#9017](https://github.com/cloudflare/workerd/issues/9017), where `ctx.id.name` can be undefined on a forwarded request; and [workerd#8155](https://github.com/cloudflare/workerd/issues/8155): no zero-downtime deploys, no mixed versions in a cluster. On Cloudflare, the runtime retries some failed Durable Object calls by itself since 2026-11-05, so room endpoints must be idempotent.
- **Cloudflare's announcement** "Self-host Workers and Durable Objects with workerd clustering (experimental)" (2026-12-03) names collaborative documents as a use case and says nothing about WebSockets ([changelog](https://developers.cloudflare.com/changelog/post/2026-12-03-workerd-self-hosted-durable-objects/)).

**Constraints this gives a room:**
1. One object per document is the authority and the fan-out point.
2. Use the Hibernation API only.
3. Broadcast from memory and persist in batches.
4. Clients treat disconnects as normal: reconnect with backoff and jitter, resync from the last acknowledged sequence, resend unacknowledged ops idempotently.
5. Presence lives in memory and in attachments, never in storage.
6. Read or cancel every DO response body, because an unread body delays handoff.

## 4. People and agents in one space

**What changed in 2025–2026: agents became named participants, and their changes are staged and attributed.**
- **Presence.**
  - Liveblocks sets an agent's presence from the server with a TTL, plus a persistent status feed, because presence disappears when the agent's process ends ([docs](https://liveblocks.io/docs/use-cases/agentic-users)).
  - Zed lets a person follow the agent, review per hunk, steer at the next step and stop at once ([docs](https://zed.dev/docs/ai/agent-panel)).
- **Staged edits.**
  - Google Docs' Gemini suggestions are private to the requester until approved (2026-04). Since 2026-07 it also drafts comments and edits for approval ([post](https://workspaceupdates.googleblog.com/2026/07/streamline-collaboration-in-google-docs-with-Gemini-powered-comment-workflows.html)).
  - Tiptap's server AI toolkit writes tracked changes; the extension is alpha ([docs](https://tiptap.dev/docs/content-ai/capabilities/server-ai-toolkit/agents/tracked-changes)).
  - Notion agents have a suggested-edits mode.
- **Branches.**
  - Ink & Switch put each bot's changes on its own branch, shown as a diff to merge whole or in part ([notebook](https://www.inkandswitch.com/patchwork/notebook/2024-version-control/07/)).
  - Upwelling found that writers dislike the "fishbowl" of live keystrokes ([essay](https://www.inkandswitch.com/upwelling/)).
  - GitHub's coding agent pushes only to its own branch and cannot approve its own work. The person who asked for it does not count as its reviewer ([docs](https://docs.github.com/en/copilot/concepts/agents/cloud-agent/risks-and-mitigations)).
- **Provenance.** Zed's DeltaDB (beta, 2026-06) links every human or agent delta to the conversation that produced it ([blog](https://zed.dev/blog/introducing-deltadb)).
- **The lost-update problem.** Whole-document replace by an agent overwrites a person's typing ([Monperrus 2026](https://www.monperrus.net/martin/lost-update-problem-humans-ai-agents)). Agents must send small operations.
- **Study evidence.** A one-week study of 14 teams found that agents answering as comments worked, and that agent outputs became shared resources ([CHI 2026](https://arxiv.org/abs/2509.11826)).

**Protocols.**
- MCP 2026-07-28 removed sessions and replaced `resources/subscribe` with one `subscriptions/listen` stream. Elicitation became `input_required` retries. 2026-07-28 is the current version ([changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog)). The Events and Tasks extensions are Beta ([extensions](https://modelcontextprotocol.io/extensions/overview)).
- AG-UI models interrupts as run state ([docs](https://docs.ag-ui.com/concepts/interrupts)) and state as snapshot + JSON Patch deltas ([docs](https://docs.ag-ui.com/concepts/state)). Cloudhal's build stream already uses that shape.

**Coordination from other fields.**
- **Leases and fencing tokens** ([Kleppmann 2016](https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html)). Cloudhal's CAS on `rev` and block hashes is already the fence.
- **Newsroom checkout and take-over.** WordPress post locks ([#23697](https://core.trac.wordpress.org/ticket/23697)) and [Arc XP Composer](https://docs.arcxp.com/en/what-s-new-in-arc-xp/what-s-new-in-composer.html). WordPress found that heartbeat windows under 120 s break in background tabs.
- **Workspace awareness** (Gutwin & Greenberg, CSCW 2002, DOI 10.1023/A:1021271517844). It names who, what, where and *intention* in the present, and what happened, when and how in the past. Dourish & Bellotti (1992) is the earlier source *(element list from memory)*.
- **Social translucence** (Erickson & Kellogg 2000). Visible activity makes actors accountable.
- **Interest management from multiplayer games.** Send detail only inside a viewer's area of interest and aggregates outside it *(from memory)*.
- **Prompt injection through co-edited content.** The Notion 3.0 "lethal trifecta" exploit ([Willison 2025](https://simonwillison.net/2025/Sep/19/notion-lethal-trifecta)) showed that text written by others is untrusted input for an agent.

## 5. What follows for Cloudhal

1. **Make the server the only writer, and use a CRDT for none of it.** Each document gets a room object that orders, validates and authorizes every operation and then commits it through the existing store (CAS, snapshots, audit). Tiptap clients send ProseMirror steps to it with a commit-based variant of the collab protocol, so the room can rebase stale batches itself (stock `receiveTransaction` would apply a rebased batch twice; `prosemirror-collab-commit` shows the fix). Agents keep speaking block operations and JSON Patch through MCP.
2. **Ship presence and claims before co-editing.** They are cheap and they don't touch policy. They answer "who is doing what, where, and what are they about to do", which is most of the ask. Field- and block-level scope works better than document scope (Sanity).
3. **Agent presence can't be hidden.** For stateless MCP callers it is derived from tool calls with a TTL, because MCP is stateless and an agent must not be able to hide. Agents that listen (`subscriptions/listen` on `/mcp`) stay present while they listen. Declared intent is an optional claim on top.
4. **People win.** An agent writing into a block a person occupies or owns is turned into a proposal. A person typing in an agent's claimed range ends that claim, and the agent sees `preempted` on its next call.
5. **The rooms must cope with self-host.** Broadcast from memory and flush in batches. Resync from a sequence number after any close. Accept a ~20 s outage window after a crash, during which the client keeps editing locally.
6. **Design for swarms.** The owner's measure is tens to hundreds of agents on one document, remote or local. That calls for:
   - claims as the unit of parallel work, with queues and orchestrator work items;
   - agent writes sequenced and group-committed by the room, so D1 sees one writer;
   - interest-filtered fan-out;
   - people served first, and backpressure instead of errors;
   - interest management as in multiplayer games (§4).
7. **Serve agent clients; don't compete with them.** Claude, ChatGPT and coding agents already orchestrate sub-agents internally. No client can share live, governed state across clients, people and sessions; the CMS can. So:
   - nest client runs;
   - make the client's plan the shared plan;
   - make one big write first-class;
   - give planners compact "where can I work" answers;
   - ship a skill that teaches the pattern.
