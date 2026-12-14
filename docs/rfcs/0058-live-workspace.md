# RFC-0058: Live workspace: presence, claims and live co-editing for people and agents

- Status: Accepted (2026-12-07, by Halil), with every open question's recommended answer (§"Decisions"). Epic: #416. [ADR-0059](../adr/0059-live-workspace.md) records the decisions.
- Amended in B3 (2026-12-08, #585): rooms are per node, so every claim and plan tool takes `siteId` and `target` (§7); `takeover_claim` and `stop_run` are tools; Take over sends the notice `taken_over` (§1, §6); a role counts for people only, so an agent never carries its person's role and its rights come from its mode (§6).
- Amended (2026-12-11, #597): `cloudhal dev` runs no rooms. It is the Astro dev server alone and serves no API and no `/mcp`, so there is nothing for rooms to serve or for a local `cloudhal mcp` to reach. On Node the rooms run in `cloudhal studio` only, and `cloudhal mcp`'s local mode finds a running Studio (§6a.2). Run Studio beside `dev` to work live on a laptop.
- Author: Halil (Madraka), drafted with Claude · Date: 2026-12-05
- Related:
  - RFC-0001 (CRDT deferred), RFC-0014 / ADR-0028 (body blocks, proposals; "Yjs later, as a transport only"), RFC-0020 §6 (build sessions, `BuildRoom`), RFC-0008 §11.2 (runs, amended here), RFC-0044 (MCP OAuth), RFC-0046 (release bundles), RFC-0054 §3 (planned page patches), RFC-0056 / ADR-0058 (browser agents; Studio's side deferred), ADR-0053 (reference, not dependency), RFC-0047 (self-host on a workerd cluster), ADR-0004 / ADR-0011 (stateless MCP, policy), ADR-0015 (agent modes), RFC-0005 / ADR-0018 (roles).
  - Research notes with every source: [docs/engineering/live-workspace-research.md](../engineering/live-workspace-research.md).
  - Closest prior art: EmDash 1.5 collaborative editing ([post](https://emdashcms.com/blog/how-we-built-collaborative-editing), code at `emdash-cms/emdash@3586a704`), research notes §2.
- Code read (`origin/main` at `a7e12ae5`, 2026-12-07):
  - `packages/cloudflare/src/build-rooms.ts`, `admin-worker.ts:547,641-644`;
  - `packages/api/src/build.ts`, `routes/pages.ts:74-151`, `scopes.ts:174`, `body.ts`, `errors.ts`;
  - `packages/mcp-server/src/common.ts:179-214`, `surface-tools.ts`, `body-tools.ts`, `schedule-tools.ts:1277-1490`, `server-call.ts:141`;
  - `packages/core-ts/src/body-ops.ts`, `errors.ts`, `node-sql.ts`, `store/catalog-check.ts`, `store/form-writes.ts`, `store/caption-check.ts`;
  - `packages/core-contracts/schemas/schedule-run.schema.json`, `packages/cli/src/commands/mcp.ts`, `scripts/release-bundle/standard.ts`;
  - `packages/storage/migrations/0003_agent.ts`;
  - `packages/cli/src/selfhost/workerd-config.ts`, `src/cloudflare/config.ts:67-74,405-412`;
  - `apps/studio/src/lib/build.ts`, `routes/ArticleEditorPage.tsx`, `routes/PageEditorPage.tsx`;
  - `packages/ui/src/blocks/editor/codec.ts`.

- **North star (2026-12-05, owner).** Cloudhal's measure is always the agentic architecture: tens to hundreds of agents working live on one article or page, beside dozens of people, remote or local. Forward plans are judged by that target.
- **Positioning (2026-12-05, owner).** Cloudhal does not compete with Claude, ChatGPT or any other agent client on orchestration. It makes their work easier. It is the governed, shared, live place where their agents and sub-agents, other clients' agents and people meet (§6b).
- **Direction (2026-12-05, owner).** Cloudhal builds its own server authority and its own research and engineering. EmDash is a reference for the parts that fit: durability, merging, admission and the invariant gates. It is not a base to adopt. The bar is that our mechanism passes the same invariant gates (§11a) at least as well as EmDash's, with per-op policy on top.

## Summary

People and agents work on the same pages and articles, but neither can see the other until a save fails with a 409. This RFC adds a **live workspace**:
- **presence** says who (person or agent, and for whom) is where (site, node, field, block) doing what;
- **claims** say what someone is about to do, as short leases;
- **live co-editing** runs every field, surface and body through one server-authoritative room per document.

Rooms are Durable Objects on Cloudflare and on the self-host workerd cluster, and an in-process object on Node. The store stays the only source of truth: every change still passes the policy engine, a CAS write, provenance and snapshots.

**The design target is agentic at scale.** Tens to hundreds of agents work on one article or page at the same time, beside dozens of people. They are remote (MCP over HTTP, hosted agent runtimes) or local (a coding agent on someone's machine through `cloudhal mcp`, beside a running `cloudhal studio`). Every mechanism here is judged by that target, not by one agent at a time (§6a).

## Motivation

- **Nobody can see anybody.**
  - Build rooms (`build-rooms.ts`) are listen-only. Viewers' messages are dropped, there is no record of who is watching, and rooms exist for pages only.
  - The entry and page editors save whole nodes on an explicit save with no conflict UI (`ArticleEditorPage.tsx:190-199`).
  - Agents are invisible until their write lands. An editor finds out that an agent rewrote the lead paragraph from a 409, or worse, from the published page.
- **Agents and people collide in the newsroom case we sell.** RFC-0019's newsroom has several writers, an editor and agents translating, tagging and fixing links on the same entries.
  - CAS stops lost updates but not wasted work.
  - Nothing tells an agent "a person is typing in block 4", and nothing tells a person "an agent is about to rewrite §3".
- **The runtime is ready now.**
  - Self-host runs the release bundle's Workers on workerd as a cluster (RFC-0047). Since the 2026-11 and 2026-12 releases it has SQLite Durable Objects with one leader each, cross-instance routing of HTTP, WebSocket and RPC, and hibernation.
  - So a room written once runs on Cloudflare and on every self-host installation.
  - Cloudflare announced workerd clustering on 2026-12-03 with collaborative documents as a use case.
- **The industry settled on the same design** (research notes §2, §4).
  - Agents are named participants whose edits are staged and attributed: Liveblocks, Sanity, Google Docs, Notion, Zed, GitHub.
  - Collaborative editing is moving toward the server. WordPress pulled real-time collaboration from 7.0 over robustness (race conditions, server load, fuzz failures; 2026-05-08). On 2026-09-18 it proposed a server-aware approach, with the engine still undecided. Its sync-engines guide's "intent log" candidate, where the server reconciles operations and sets conflicts aside for review, is the closest prior art to this design. Cloudhal has a further need: the policy engine must authorize and attribute every write.

## Proposal

### 0. Invariants

1. **The store is the truth.** Rooms sequence, validate, fan out and cache. They commit through the existing store write paths: CAS on `rev` (hard rule 4), block provenance, the audit log and snapshots. If a room dies, at most its unflushed operations are lost, and §6 bounds that window. Rooms never write D1 behind the store.
2. **Every change is authorized on the server.** A room applies an operation only after the policy engine allows it for that actor, with the same scopes and agent mode as today. Clients and agents hold no authority a room would trust.
3. **Agents write semantic operations, never keystrokes.** These are RFC-0014 body ops, RFC-0020 JSON Patch and field sets, sent through MCP or a room connection (§6a). An agent may hold a scoped live stream but never an editing replica. The room turns its operations into its own steps.
4. **Presence is ephemeral.** It is never stored in D1, snapshots or archives. Claims live only in the room's storage, with a TTL. History comes from block provenance and the audit log.
5. **People win.**
   - An agent's write into a block a person occupies becomes a proposal.
   - A person typing inside an agent's claim ends that claim.
   - An agent can't approve, take over or end a person's work.
6. **One protocol on every runtime.** Cloudflare, workerd clusters and Node (`cloudhal studio`) speak the same frames. Only the transport differs.
7. **Agent presence can't be hidden or faked.** An agent appears through its tool calls and, if it listens, through its subscription. Either way the identity is signed by the server.
8. **Scale is a requirement, not an optimisation.** No rule may serialize all agents on a document behind one another. Work splits by claim scope, writes are group-committed by the room, and every fan-out is filtered by interest (§6a).

### 1. The activity model (contract)

A new root schema, `live-frame.schema.json`, describes every frame a room sends or accepts. These are protocol messages: nothing stores them. They are schemas because the Rust core will speak the protocol (ADR-0001). Shared parts go in `common.schema.json#/$defs`:

```jsonc
"LiveActor": {                       // what others see; never an email
  "type": "object", "additionalProperties": false,
  "required": ["kind", "id", "name", "color"],
  "properties": {
    "kind":      { "$ref": "#/$defs/ActorKind" },          // human | agent | system
    "id":        { "$ref": "#/$defs/Id" },
    "name":      { "type": "string", "maxLength": 200 },
    "color":     { "type": "string", "pattern": "^#[0-9a-f]{6}$" },
    "avatar":    { "type": "string", "maxLength": 2048 },  // asset URL; never shown for agents
    "principal": { "$ref": "#/$defs/Actor" },               // agents: the person or automation it acts for
    "runId":     { "$ref": "#/$defs/Id" },                  // agents: the run (§6b.1)
    "mode":      { "type": "string", "enum": ["plan", "manual", "edits", "auto", "bypass"] },
    "client":    { "type": "string", "maxLength": 100 }     // channel: "studio", "rest", "mcp", "schedule", "cli"; plus the MCP client name
  }
},
"LiveLocator": {                     // where: coarse to fine; each level optional below node
  "type": "object", "additionalProperties": false,
  "required": ["siteId", "node"],
  "properties": {
    "siteId":  { "$ref": "#/$defs/Id" },
    "node":    { "type": "object", "additionalProperties": false, "required": ["kind", "id"],
                 "properties": { "kind": { "type": "string", "enum": ["entry", "page", "menu", "term", "site"] },
                                 "id": { "$ref": "#/$defs/Id" } } },
    "locale":  { "$ref": "#/$defs/Locale" },
    "field":   { "type": "string", "maxLength": 200 },      // "title", "summary", "fields.price", "body", "sections"
    "block":   { "type": "string", "pattern": "^blk_[0-9A-Za-z]{8,24}$" },
    "pointer": { "type": "string", "maxLength": 1024 },     // JSON Pointer inside a section or surface
    "range":   { "type": "object", "additionalProperties": false, "required": ["anchor", "head"],
                 "properties": { "anchor": { "type": "integer", "minimum": 0 }, "head": { "type": "integer", "minimum": 0 } } }
  }
},
"LiveActivity": { "type": "string",
  "enum": ["viewing", "editing", "reviewing", "drafting", "waiting_approval", "idle", "stalled"] },
"LiveClaim": {
  "type": "object", "additionalProperties": false,
  "required": ["id", "actor", "scope", "intent", "mode", "expiresAt", "fence"],
  "properties": {
    "id":        { "type": "string", "pattern": "^clm_[0-9A-Za-z]{8,24}$" },
    "actor":     { "$ref": "#/$defs/LiveActor" },
    "workItem":  { "type": "string", "pattern": "^wki_[0-9A-Za-z]{8,24}$" },  // the plan item it takes, if any
    "scope":     { "type": "array", "minItems": 1, "maxItems": 50, "items": { "$ref": "#/$defs/LiveLocator" } },
    "intent":    { "type": "string", "maxLength": 280 },     // "Rewriting §3 for tone"
    "mode":      { "type": "string", "enum": ["soft", "exclusive"] },
    "expiresAt": { "$ref": "#/$defs/Timestamp" },
    "fence":     { "type": "object", "additionalProperties": false, "required": ["rev"],
                   "properties": { "rev": { "$ref": "#/$defs/Revision" },
                                   "hashes": { "type": "object", "additionalProperties": { "type": "string" } } } }
  }
},
"LiveWorkItem": {                    // a planned piece of work (§6a.5); not a lease
  "type": "object", "additionalProperties": false,
  "required": ["id", "scope", "intent", "state", "createdBy", "order"],
  "properties": {
    "id":        { "type": "string", "pattern": "^wki_[0-9A-Za-z]{8,24}$" },
    "parentId":  { "type": "string", "pattern": "^wki_[0-9A-Za-z]{8,24}$" },
    "scope":     { "type": "array", "minItems": 1, "maxItems": 50, "items": { "$ref": "#/$defs/LiveLocator" } },
    "intent":    { "type": "string", "maxLength": 280 },
    "state":     { "type": "string", "enum": ["planned", "active", "done", "abandoned"] },
    "claimId":   { "type": "string", "pattern": "^clm_[0-9A-Za-z]{8,24}$" },  // set while active
    "createdBy": { "$ref": "#/$defs/LiveActor" },
    "order":     { "type": "integer", "minimum": 0 }
  }
}
```

Frames are a `oneOf` discriminated by `kind` (hard rule 2), one inline variant per frame in §2. A `notice` frame's `code` is one of `preempted`, `claim_granted`, `slow_down`, `downgraded_to_proposal`, `run_stopped`, `taken_over {claimId, by}` (§6) and `claim_expired`, and since phase C1 `field_moved {field, value, hash, by}` (§4) and `merged_live {fields}` (§5); the same notices travel in MCP replies' `notices[]`. RFC-0020's AG-UI build events keep their own `type` and travel wrapped as `{kind: "build", event}`, so their shape is unchanged.

`range` offsets are positions in the room's document at the frame's `version` (§4), so a cursor never refers to a stale offset. Each presence entry is `{ actor, at: LiveLocator, activity, step?, since }`. `step` is free text of at most 140 characters. For agents the server fills it from the tool being called, for example "edit_body · 3 ops"; it is never agent-written prose.

### 2. Rooms

**One room per document.** A room serves one node: an entry, a page, and later a menu or term. Its name is `idFromName("<siteId>:<kind>:<nodeId>")`. Today's build rooms leave the site id out; this adds it, so ids can never collide across the sites of one installation (RFC-0034).
- The class is `WorkspaceRoom`, bound as `ROOMS`, migration `v3` (`new_sqlite_classes`), with the self-host key `cloudhal-workspace-room`.
- It replaces `BuildRoom`, whose job becomes a subset: build events are frames of the page's room. `BuildRoom` stays exported as a thin class that forwards to the page room, because a `deleted_classes` migration can't be expressed in today's release manifest (`release-manifest.schema.json` holds one `migration` per binding). Build rooms keep no state, so nothing has to be moved.
- **This is a Durable Object lifecycle change** (RFC-0046 §8). Phase A's release adds the two classes to `DURABLE_OBJECTS` in `scripts/release-bundle/standard.ts` with `lifecycleChange: true`, so code is never rolled back past it. Rollback is the site setting (§11), not a code rollback.
- **What it holds in memory:** connections, presence, the document state while anyone is editing (§4), and its sequence number.
- **What it holds in SQLite:** claims, the op log since the last checkpoint, and the last checkpoint's `rev` and hash.

**One lobby per site.** A `SiteLobby` object (`LOBBIES`, `idFromName(siteId)`) keeps the coarse picture: for each node with presence, who is there and with what activity, plus the agent runs in progress. It holds no document detail.
- Rooms push a roll-up to the lobby when someone joins, leaves or changes activity, debounced to at most one push per second per room.
- Studio's lists (content, pages, the dashboard) subscribe to the lobby. Editors subscribe to a room. This is interest management (research §4): detail inside the area of interest, counts outside it.
- A site's lobby is capped by connections. Lists past the cap fall back to polling `GET …/live` every 15 s.

**Connections.**
- Studio opens `GET /api/sites/:siteId/live/:kind/:nodeId` (WebSocket) or `…/live` (the site lobby). The admin Worker authenticates the session cookie, checks `content:read` on the node, and forwards the upgrade to the room together with a signed actor header that the room trusts. The room never reads cookies.
- Sockets are hibernatable (`acceptWebSocket`) and tagged with the actor id and role. The attachment, at most 2 KiB, holds `{actorId, connId, lastAck}`. `setWebSocketAutoResponse` answers the client's 20 s ping without waking the room. Because those pings never wake it, the room finds stalled sockets with `getWebSocketAutoResponseTimestamp` on its alarm (implemented in workerd's `actor-state.c++`).
- **Admission.** A join is a single-use, 60 s token minted by the Worker after the access check. It is bound to the actor, edit or view access, and the editor schema's fingerprint; a mismatched fingerprint tells the client to reload. Connections rejoin every 15 min, so revoked access ends within that window. A refused write ends it at once. Viewers' frames other than presence are ignored. (Adopted from EmDash, research §2.)
- **Agents call, and may listen.** Agents never open the `/live` socket, which is Studio's. An agent appears through its tool calls (§3) and writes only through them. An agent that wants a live stream subscribes on the MCP endpoint itself (§6a.1). That keeps one door, one audience and one policy path for every credential: agent keys and RFC-0044 OAuth tokens, whose audience is `https://<origin>/mcp` (RFC-0044 invariant 3).

**Transports.**
- WebSocket is the primary transport on Cloudflare, on workerd and on Node. Node needs a new dependency for it: `@hono/node-server` has no WebSocket upgrade today, so phase A adds `@hono/node-ws` or `ws`.
- Server-sent events down plus `POST …/live/:kind/:nodeId/frames` up is the fallback, for proxies that break WebSockets and for MCP Apps previews.
- Frames are identical on both transports. The existing build events route becomes a server-sent events view of the page room, so Studio's Build view and the RFC-0020 stream shape (`STATE_SNAPSHOT`, `STATE_DELTA`, `CUSTOM`) are unchanged.

**Frames.**
- **Client → room:**
  - `hello {lastSeq?, version?, bodyVersion?}` (`bodyVersion`: the body's step version, §9)
  - `presence {at, activity, viewport?}`, throttled by the client to 10 per second (`viewport {from, to}`: the visible top-level blocks by id, §8)
  - `claim {scope, intent, mode, ttlSec}`
  - `release {claimId}`
  - `steps {version, steps, clientId, batchId}` (§4; 1–1,000 ProseMirror steps, `LiveBodyStep`)
  - `fieldSet {field, value, baseHash}` (§4)
  - `patch {rev, ops, clientId, batchId}` (§4; `batchId` makes it idempotent, §9)
  - `takeover {claimId}`
  - `stop {runId}`
- **Room → client:**
  - `welcome {seq, version, presence[], claims[], body?}` (`body {version, doc?}`: the body's step version, and its document on a first join or when the log no longer covers the client's `bodyVersion`)
  - `presenceDelta {seq, upsert[], remove[]}`
  - `claimDelta {seq, upsert[], remove[]}`
  - `workDelta {seq, upsert[], remove[]}` (the work board's items, §6a.5)
  - `accepted {seq, version, clientId, batchId, steps, refused?, code?}` (the batch as committed, to its sender; `refused` is the length of the refused suffix, §4)
  - `rejected {seq, code, issues[], batchId?}` (`code: "resync"` with an issue `ahead`, `too_old` or `invalid` asks a body client to send `hello {bodyVersion}`, §9)
  - `bodySteps {seq, version, steps, actor, clientId?, batchId?}` (steps others committed, one batch per frame)
  - `fieldDelta {seq, fields[]}` (fields set, each `{field, value, hash, actor, at}`, §4)
  - `pagePatched {seq, rev, ops, actor, clientId?, batchId?}` (a page patch as committed, after repairs, §4)
  - `changed {seq, rev, changed[], actor, via}` (external writes, §5)
  - `notice {code, …}`
  - the RFC-0020 build frames
- The room batches outgoing frames every 50 ms.
- **Frames before `welcome` (#831).** A connection is in the room from the moment it opens: the socket's open, or the SSE fallback's `connection` event. A batch sent before its `hello` is answered can therefore reach it ahead of the `welcome`, for example its own `presenceDelta`. The `welcome` carries the full state at a `seq` no lower than anything sent before it. A client resets its state to the `welcome` and drops any delta whose `seq` is at or below the `welcome`'s. This holds on every transport and for every client, including MCP listeners and other agents.

### 3. Presence

- **People.**
  - The editor sends `presence` when focus moves: the field, block, JSON Pointer or selection.
  - A tab in the background sends `idle` after 60 s. Missing heartbeats mark the person `stalled` at 45 s and remove them at 120 s. That window is deliberately generous, because WordPress found that windows under 120 s break in background tabs.
  - A reconnect within the window restores the entry without a remove/add flicker.
- **Agents: derived from MCP.** Every MCP tool call that names a node touches that node's room (`live.touch(actor, locator, activity, step)`) after the policy decision, whether the decision allowed or refused it.
  - A write's touch rides in the same room request as the write (§6a.3), so it costs nothing extra.
  - Reads are coalesced: the Worker isolate sends at most one touch per agent per node every 10 s, batched per room, so read-heavy swarms don't spend the room's request budget.
  - `get_*` and `search_*` count as `viewing`; `edit_body`, `patch_draft` and `update_*` as `editing`; `propose` and approval waits as `waiting_approval`.
  - The locator is as precise as the call's arguments: `edit_body` ops name blocks, and `patch_draft` ops name pointers.
  - An agent's entry lives 90 s after its last call. It stays on the node while its run is open (`open_run`…`close_run`, or an automation's `begin_run`…`end_run`) and becomes `stalled` after 5 minutes without calls.
  - `touch` is fire-and-forget with a 250 ms budget and never fails the tool call, like `notifyBuild`.
  - A listening agent (§6a.1) also stays present while its subscription is open. Its scope comes from its subscriptions and claims.
- **Who sees what.** Presence on a node is visible to anyone with `content:read` on it.
  - Agents always show their principal, mode and run, so a reader can always tell who an agent acts for (social translucence, research §4).
  - People's emails never appear. Agents never get a human-looking avatar: they carry a fixed agent glyph and their own colour.

### 4. Live co-editing

All co-editing goes through the room. The room orders operations, checks them and commits them in checkpoints.

**Bodies (Markdown, RFC-0014): a prosemirror-collab authority.**
- **Loading.** When the first editor joins, the room loads the body from the store and parses it into a ProseMirror document. It uses the same Tiptap schema and Markdown codec as the editor. Today the schema lives in `packages/ui/src/blocks/editor/extensions.tsx` together with React node views and Kumo, and core-ts has no Tiptap dependency. Phase 0 splits the schema and the codec into a Worker-safe `@cloudhal/core-ts/body-doc` with no React, which the editor's node views then extend, and measures what it adds to the admin Worker bundle. Top-level nodes carry their block id as an attribute.
- **Accepting steps.** Clients send `steps {version, steps, clientId, batchId}`.
  - **If `version` is stale, the room rebases the batch itself.** It maps the steps over everything committed since `version` (ProseMirror `Mapping`, the step-level twin of RFC-0014 §4.2's block rebase), with the same algorithm as the client's `rebaseSteps`, so both sides get the same result.
  - **This needs a commit-based client protocol, not stock prosemirror-collab.** The stock `receiveTransaction` treats only the steps at the start of an incoming batch as the client's own. A batch the room rebased and committed after other people's steps would therefore be applied twice. So each batch carries a `batchId`, and the room's `accepted {batchId, version, steps}` returns the steps as committed. The client drops its unconfirmed batch and takes the committed steps in their place. `prosemirror-collab-commit` works this way, and phase D adapts that approach rather than taking a dependency (ADR-0053).
  - **The client shows its in-flight batch as the room will commit it.** Phase 0 found that a client rebasing its unconfirmed steps one commit at a time can end with a different document from the room's single rebase over the same commits. So the client keeps the batch as sent, with its base version, and recomputes its view with the room's own `rebaseBatch` over everything committed since. Gate 7 then holds by construction (`@cloudhal/core-ts/body-doc`'s `CommitClient`). That rebase covers every step since the base, so the client runs it when it is read (its document, a local edit, the next send, or its own answer), not once per frame: frames received between two reads cost one rebase (#561). An editor reads once per animation frame.
  - **Batch ids are unique across reloads.** The room answers a `batchId` it has seen with the answer it remembered, so a client rebuilt after a resync must not reuse its old ids: they carry a per-load session (`<clientId>:<session>:<n>`). Phase 0's swarm found a reloaded client that waited forever on its first batch's old answer.
  - **Refusal is a suffix.** A step that no longer maps is refused together with every later step of its batch, because each step depends on the ones before it. The client rebases what is left locally and resends. Phase D2 pins the codes in `accepted.code`: `unmappable`, `schema`, `profile`, `too_large` (growth past 1,000,000 characters or 5,000 blocks; a body already over can shrink), or the policy's own code.
  - This matters with dozens of people typing in one place. With refusal by default, a slow client could be refused over and over and never get a batch through. The room also counts each client's refusals: after three in a row it serves that client's next batch first. A batch with any refused step counts; a batch committed whole ends the streak.
  - Otherwise the room maps the steps to the top-level blocks they touch and runs the policy check (`content:write` on the node, its `:own` variant, or `content:draft:own` on the contributor's own draft). It then applies the steps, checks the profile (RFC-0014 §1) and size limits, assigns `version + n` and broadcasts. In `@cloudhal/core-ts/body-doc` (D2) the checks run per step on the blocks it replaced, and the policy is a caller's function asked once per batch, after the rebase, with the actor and each step's blocks; it answers ok or a code and the step to refuse from.
  - A step that would break the schema or the profile is refused with `rejected`, and the client drops it.
- **Agents.**
  - `edit_body` in `apply` mode on a live node is sent by the MCP server to the room (§6a.3), which turns it into steps over the smallest changed range of each block it touches (`replaceBlockSteps`), not steps that replace whole top-level nodes. The room applies them like a client's steps, so people see the agent's edit land in place. In phase 0's harness, replacing whole nodes dropped people's concurrent typing in the same paragraph (2,256 dropped steps over 40 seeds); the minimal range cut that to 115, all where the agent rewrote the very words being typed.
  - `ifHash` guards still apply against the room's current block hashes.
  - Agents keep their whole-block granularity. Only people type character by character.
- **Checkpoints.** The room serializes the document back to Markdown with the codec's minimal-diff save, so untouched blocks keep their bytes. It writes through the store with CAS on the `rev` it last committed.
  - A checkpoint is taken after 2 s of quiet, every 50 steps, when the last editor leaves, and at least every 30 s while edits continue.
  - Block provenance (`by`/`via`/`at`) comes from the actor of each block's last step, with `via: "live"`. The `BodyBlock.via` enum gains `"live"`.
  - Snapshots are per session segment, not per checkpoint: one snapshot when a segment ends (the last editor leaves, 10 minutes of quiet, or a publish), as RFC-0020 §6 planned for build sessions. A run's first write on a node also marks a snapshot, so Stop can undo a run in one step.
  - **This amends RFC-0014 §4 invariant 1** (every apply is auto-snapshotted) for live nodes only. Outside a room, every apply is still snapshotted. RFC-0014 §4 carries the amendment since phase D3.
  - **Phase D3 (2026-12-09), as built.** The body is part of the room's one op log (`@cloudhal/mcp-server`'s `RoomWrites.body`, `live-room-body.ts`; the same code in the `WorkspaceRoom` and Node's rooms). Each committed batch is one `body_steps` op (`channel: "studio"` in the audit).
    - **Steps.** The sender's `accepted` and everyone else's `bodySteps` go out in the room's next 50 ms batch and share one `seq`, since they reach different connections. On workerd the batch goes out behind the op log's write: `flushFields` now covers body frames too, and the output gate holds them. On Node nothing waits for the store.
    - **Checkpoints.** The checkpoint clock counts steps, not ops. On Node (`commit` durability) a log holding only body steps follows the clock instead of committing every 250 ms. So a Node process that stops abruptly loses the steps since the last checkpoint: at most 2 s after the last keystroke, and never more than 30 s.
    - **Naming.** After a checkpoint the room gives new blocks the ids the store kept. It does this with attribute steps of its own, which are never logged and keep each block's provenance (`BatchFrom.carry`).
    - **Versions after a wake.** Every authority counts versions from the clock (`freshBodyVersion`), so a client of an earlier copy of the room resyncs and never takes steps from another history.
    - **Waking from storage.** A room rebuilt from its storage commits its logged batches again on the document it kept at its last stored checkpoint (`oplog:body`). The parsed Markdown would not do: it loses empty blocks, and positions would shift. Without that document, or when it belongs to another `rev`, the batches are dropped and their senders get `save_refused`.
    - **Agents.** Their writes that would change a live body are refused (`conflict`, `reason: "live_body"`) until D4 routes `edit_body` through the authority.
    - **Claims.** A step that touches a stored block under someone else's exclusive claim is refused `claimed`.
    - **The recovery revision (D3b, 2026-12-09).** D3 left it out; D3b builds it.
      - **When.** The first checkpoint the store refuses (not a conflict) starts the hour; a stored checkpoint ends it. The first checkpoint the room tries an hour or more later goes as a recovery revision, and everyone hears `recovery_saved {rev, version}` in place of `saved`. Checkpoints then go on as before. The hour is kept in the op log's meta (`OpLogMeta.recovery`), so a Durable Object evicted or hibernated meanwhile keeps it. The same code runs on both runtimes (`@cloudhal/mcp-server`'s `live-room-recovery.ts` and `live-room-checkpoint.ts`).
      - **The write.** `writeRecoveryRevision` (`@cloudhal/core-ts/live`, `store/recovery-write.ts`) is the entry writer's own write: one CAS on the `rev` the room last committed, in one atomic `batch()` with the audit rows. It skips the body's content checks (`checkEntryBody`: catalog names, directive props, captions, a Form change without `forms:write`). The room already ran those per batch under each sender, so a checkpoint they refuse means the answer changed since, for example the site's manifest arrived. It keeps everything that keeps the row and its neighbours whole: the contract (`Body.value` up to 1,000,000 characters), the 5,000-block cap (`too_large`), CAS, release holds, typed fields, terms, asset and entry references, translation links, time gates and paths.
      - **Only the room.** The grant is a module-private symbol on the write's options, so options from REST or MCP can't carry it. `core-ts`'s `test/recovery-write.test.ts` pins the one caller.
      - **The audit.** Each op's row says `live recovery`, and one more row by the room (`sys_liveroom`, tool `live_recovery`) names the actors whose ops it holds, when the refusals began and the last refusal.
      - **Never in a loop.** A stored recovery ends the refusals, so another needs new steps. Whether the store then takes them is the editors' to fix; the recovered names are no longer fresh, so the catalog check passes them. A recovery the store refuses too (by a check it keeps) starts the hour again, and it is not tried again until the log holds an op after the ones it held (`OpLogMeta.recovery.tried`).
  - **Phase D4 (2026-12-09), as built.** Agents' `edit_body` and outside writes on a live body (`@cloudhal/mcp-server`'s `live-room-body-agent.ts`, `live-room-body-read.ts`, `live-reads.ts`; the same code in the `WorkspaceRoom` and Node's rooms).
    - **The path.** The call reaches the room as every room write does (`writeInRoom`: stopped runs, exclusive claims, fairness, `slow_down`; `POST /write` on workerd, `MemoryLiveRooms.mcp.write` on Node). On a live body `RoomWrites` hands it to the body instead of running the tool: its operations are read and expanded as `edit_body` reads them, then become minimal-range steps (`bodyOpSteps`), and the authority commits them whole or not at all (`BatchFrom.whole`) under the agent's per-op policy and `forms:write`. Everyone hears `bodySteps` by the agent (`clientId` `mcp_agent`). The op enters the log as `edit_body` with its batch (`LoggedOp.body`), so a wake commits the batch again and never runs the tool twice; the audit row is `channel: "mcp"`, tool `edit_body`, and the checkpoint's blocks say `via: "live"`, `by` the agent.
    - **`ifHash`.** Checked against the room's blocks as a checkpoint now would write them (`agentBlocks`): a stored block's id, or for a block people made since the last checkpoint the virtual id `get_body` shows (as for an unindexed body). A call that names such a block gives it that id in the same batch; blocks it inserts get ids at once, so the reply names them. A `rev` in the room's window counts as current; an older one needs `ifHash` on every replace, move and delete, as outside a room.
    - **Errors.** `edit_body`'s own: `invalid`, `not_found`, `conflict` ("changed since you read it; read the body again"); a policy refusal is the store's code and message (`unknown_component`, `missing_scope`, …), an authority check `invalid` with `details.code` (`too_large` for the caps), someone's exclusive claim `conflict` (`claimed`). Nothing commits on a refusal.
    - **Landings.** The judge reads the blocks the call names and adds. A proposal (or the run's branch) is filed against the store after the room names the blocks it targets and checkpoints, so its hashes are the stored ones.
    - **Reads.** At `bodies`, `get_body` (an entry's) and `get_entry` show the room's body (`LiveRooms.readBody`: `GET /body` on workerd, the room in memory on Node) with those ids and hashes; `rev` stays the last checkpoint's. Not live, no answer within 2 s, or another `rev`: the store's read.
    - **`update_entry`'s `body`** on a live body stays refused (`live_body`), now pointing at `edit_body`.
    - **Outside writes.** REST saves, imports, `cloudhal push` and field operations reach the room through C5's observer as D3 left them: a write over unsaved steps makes the room checkpoint first (the writer's CAS fails, 409), and a stored body the room did not write comes in as steps by its writer after `changed`. D4 adds the tests on both runtimes.
- **Write checks run per op, under the op's actor.** Today the writers run `checkCatalog` (with `checkFormWrites` when the caller came through `withoutFormWrites`, `server-call.ts:141`), the caption check and the gates once per caller. A checkpoint carries many actors' ops, so the room runs these checks on each op as it is accepted, with that op's principal and scopes. An op that `needsPerson` (for example `captions_missing`, or a Form without `forms:write`) is answered as today: refused, or turned into a proposal. The checkpoint's store write runs the checks again as the room's system writer, as a backstop.

**Fields (title, summary, SEO, typed fields, RFC-0041): last writer wins per field.**
- `fieldSet {field, value, baseHash}` is checked with `@cloudhal/core-ts/fields` (RFC-0041's value checks; no runtime Ajv, hard rule 6), applied, broadcast, and committed at the next checkpoint.
- A stale `baseHash` on a field someone changed in the last 5 s returns `notice {code:"field_moved"}` with the current value, so a person is never overwritten silently. Field-level presence makes this rare: research §2 notes Sanity moved to fields for the same reason.

**Pages and surfaces (RFC-0020): sequenced JSON Patch.**
- `patch {rev, ops}` runs today's `patch_draft` pipeline (policy, repair, validate) inside the room, against the room's current draft.
- Ops address components by stable id, so concurrent edits on different components commute. Two writes to the same property resolve last writer wins, Figma's rule. Structural ops (moving or removing a parent) win over edits to their children, and the loser gets `rejected` with the pointer.
- `patch_draft` and Studio's page saves while the room is live go through the room. Build frames stay what they are.

**Undo.** Each client keeps its own undo history over its own steps, as prosemirror-collab does with `prosemirror-history`. Undoing someone else's change is a normal edit. Rollback stays a snapshot operation.

**Lessons adopted from EmDash** (research §2):
- **Normalizers run only on local transactions.** Editor fix-ups (`appendTransaction`, a missing table cell) run only for the client's own edits, never for remote steps. Otherwise every client adds the same fix.
- **The schema stays loose where concurrency meets structure.** List items, quotes and table cells accept what concurrent edits can produce (`listItem: (paragraph | list)*`, empty cells). Phase D's fuzz decides the exact rules.
  - **Decided in D2: Tiptap's rules stay** (`listItem` and `taskItem`: `paragraph block*`, `blockquote` and cells: `block+`). ProseMirror refuses a step whose result breaks a content rule, so no replica ever holds invalid content; a strict rule costs only refusals. Over 60 seeds of four people editing lists, quotes and tables, content rules caused 17 of the room's first refusals (206 were positions already deleted, 60 structural). With `block*` items and cells, 1,112 steps were refused and 1,007 dropped, against 1,223 and 844: no less loss, and states the Markdown serializer cannot write (an item with no paragraph throws in Tiptap's). `test/body-room-writes.test.ts` pins the rules.
- **"Saved" is exact.** Studio shows *Saved* only when a committed checkpoint's `version` covers the client's last own step, deletions included.
- **Nothing is dropped when saves fail.** A checkpoint refused by validation keeps the room's document and broadcasts `notice {code:"save_refused"}`. State that can't be saved for an hour is written as a recovery revision that skips validation, and an editor is told. (D3 keeps the document and broadcasts `save_refused {version}`. Since D3b, an hour after the first refusal the room writes a recovery revision. That write skips the body's content checks and keeps the row's integrity and size caps. The room then broadcasts `recovery_saved {rev, version}`; see the D3 notes above.)

### 5. External writes while a room is live

Writes that don't go through the room keep working: REST saves from old clients, imports, `cloudhal push`, field operations (RFC-0041), and a local `cloudhal mcp` with no `cloudhal studio` running (§6a.2). MCP tool calls are not external: on a live node the MCP server routes them through the room, whether or not the agent knows about rooms.
- The store's write path notifies the node's room (`LiveObserver.nodeChanged(node, rev, actor, via)`, the `BuildObserver` pattern, 2 s budget, never fails the write).
- The room reads the new version and turns the block diff (`bodyDiff`, RFC-0014 §5) into replace steps on top of its document: a server-side rebase. It then broadcasts `changed` and steps attributed to the external actor. Changed blocks become minimal-range steps; the policy is skipped (the store's writer checked the write), and so is the size limit.
- If the external write touched blocks that have unflushed steps in the room, the room writes its checkpoint first. The external write then gets the usual 409 and rebases under RFC-0014 §4.2. Nothing is overwritten silently. If such a write reaches the room anyway, the room keeps its own version of each stretch both changed (the run of changes between two unchanged blocks, since a rewrite reads as a removed and an added block) and reports those blocks.
- **Fields merge against a base.** The room keeps a merge base (the canonical-JSON hash of each field at its last checkpoint). If only the store changed a field, the room takes the stored value. If both changed, the room's value wins and the outside writer's reply carries `notice {code:"merged_live"}`, as in EmDash.
- **Notify after the commit.** Writers notify the room after their batch commits, never inside it.
- When no room is live, nothing changes.

### 6. Claims, preemption and how agents take part

**Claims.**
- **Who can claim.** Anyone who can write the node (including a contributor on their own draft, `content:draft:own`) can claim part of it: Studio's "I'm working on this section", or the MCP tool `claim_work {siteId, target, scope, intent, mode, ttlSec ≤ 900}`.
- **How a claim lives.** It renews on activity or with `renew_claim`, ends with `release_claim`, and expires otherwise. Its `fence` records the `rev` and the block hashes at claim time.
- **Overlap.** Overlap is checked when a claim is made, not at write time. A second actor gets `claim_conflict` listing the holders. It can queue for the scope (`wait: true`, §6a), narrow it, or propose instead. Claims that don't overlap never wait for each other, however many there are.
- **Soft claims** are advisory. They show as a dashed outline with the intent, and writes into them still pass CAS.
- **Exclusive claims** refuse other actors' room operations on the scope, with `rejected {code:"claimed"}`.
  - Agents may take exclusive claims only in `auto` or `bypass` mode, and on at most 20 blocks.
  - People may take them only with a role of editor or above.
- **Takeover.** An editor or above can take over any claim (`takeover_claim`, or Studio's **Take over**). The holder's unflushed work is checkpointed first, and the holder and the holder's principal get `notice {code:"taken_over", claimId, by}` (WordPress and Arc XP "take over"). An agent never takes over a person's claim.
- **Roles are people's.** A role (editor and above) counts only for a person. An agent or automation never carries one, whoever created its key: its rights come from its mode, and for Stop from owning the run (amended in B3).
- **Fencing comes for free.** Writes already carry `rev` or block hashes, so a write by a holder whose claim expired fails CAS like any stale write.

**How an agent's write lands.** The policy engine decides per write, after scopes and mode, in this order:
1. **Direct.** Nobody else occupies the target blocks or fields and no one else claims them: the write applies (`mode: "apply"`), attributed, and snapshotted per run (§4).
2. **Proposal.** A person occupies or claims a target block, or the entry belongs to a person who is present: `apply` is downgraded to `propose`.
   - For bodies this is an RFC-0014 §5 proposal (`body_proposals`), shown as tracked changes in place.
   - Pages have no proposal today, because `patch_draft` has no propose mode. Phase C adds one: `page_proposals` (base `rev`, ops, actor, run), shown as a pending overlay in the page editor and accepted per component. The reply says so with `notice {code:"downgraded_to_proposal", reason, holders}`. A tool call never fails because a person is present.
3. **Run branch.** Someone else is present or has unflushed work on the node, and one run touches more than 20 blocks of one body or restructures a page: the ops are gathered into one proposal for the whole run (a run branch, research §4).
   - *Restructure* means removing or reordering top-level sections that someone else touched in this session segment, or replacing more than half of the page's sections.
   - One planned `patch_draft` that builds or extends a page (RFC-0054 §3's guidance: one call per change, up to 500 ops) is not a restructure. On a node nobody else is working on, every write is direct. It is shown as a diff with per-block accept, and merged at review. Other agents on the same node are not a reason for a branch. They coordinate through claims (§6a).
- **Publishing** always goes through approval as today. The person who started a run can't be the only approver of what that run proposed.

**Preemption.**
- When a person's steps touch blocks inside an agent's claim, the room ends that part of the claim at once.
- The agent learns it on its next tool call: every MCP reply on that node carries `notices[]` in `structuredContent`, for example `{code:"preempted", claimId, blocks, by}`.
- The agent must re-read (`get_body`) before it writes those blocks again. Its stale `ifHash` would fail anyway.

**Stop and steer.**
- Studio's presence chip for an agent has **Stop** (MCP `stop_run`), for the run's principal and for people who are editors and above. Stop ends the run's claims, refuses the run's further writes with `run_stopped`, and leaves anything already applied for review (one snapshot step to roll back).
- **Steer** is a comment addressed to the run. The agent reads it with `get_activity`. It is data, never an instruction the server acts on.

### 6a. Many agents on one document (the design target)

The target is tens to hundreds of agents on one article or page at once, beside dozens of people, remote or local. Each rule below exists so that adding agents adds throughput, not contention.

1. **Agents call, and may listen.**
   - Every agent writes through tool calls (§7) and appears through them (§3).
   - An agent that wants a live stream subscribes on `/mcp` with MCP 2026-07-28's `subscriptions/listen` to `cloudhal://sites/{siteId}/activity/{kind}/{nodeId}`, narrowed to scopes. It then receives resource updates for its scopes and the digest (point 6).
   - The MCP server has no subscriptions today, so phase B adds them. They are stateless on the server: the Worker holds the listen stream and relays the room's scoped frames.
   - Policy, mode and budgets are the same for every agent. There is no private agent socket and no second audience.
2. **Local agents.** `cloudhal mcp` today is a stdio MCP server over the local project store, in its own process, with `*` scopes (`commands/mcp.ts`). Two modes are added:
   - **Local, beside `cloudhal studio`.** Studio runs the rooms in process and writes a loopback address and a one-time token to the data directory. `cloudhal mcp` finds it and sends node writes and listens through Studio's rooms. So a swarm on a laptop behaves as it does on Cloudflare or a workerd cluster. With no Studio running, its writes are external writes (§5), as today. `cloudhal dev` serves the site only (no API, no `/mcp`), so it runs no rooms and writes no file (amended, #597).
   - **Remote, `cloudhal mcp --remote <origin>`.** This is a stdio-to-`/mcp` proxy holding an agent key. It turns listen events into stdio resource notifications for clients that speak stdio only.
3. **The room sequences agent writes (group commit).**
   - **When a room is live:** while anyone is connected, or an agent wrote in the last 10 minutes. An agent write wakes the room.
   - **The path of a write:** on a live node the MCP server sends the tool's ops to the room in one request, not one CAS each. There is one ordered log, the write checks of §4 per op under its actor, and `ifHash` against the room's current block hashes.
   - **Commits:** the room commits by checkpoint, one CAS per checkpoint carrying the ops of many actors. Audit rows (`node_kind`, `node_id`, `seq`, actor, run, `channel`) go in the same batch.
   - **Durability:** a tool call returns once its op is applied and the op-log batch holding it is durable in room storage. The op log is flushed every 250 ms (§9), so a crash never loses an acknowledged write.
   - **Replies stay compatible.** `edit_body` keeps its fields (`rev`, `changed`, `added`, `removed`, `diff`, `snapshot`) and gains optional `seq`, `pending` and `notices`. While its op waits for a checkpoint, `pending` is true and `rev` is the last committed one. Every tool's `outputSchema` is extended additively.
   - **If the room can't be reached,** the call fails with the retryable `room_unavailable`. The agent retries with the same `ifHash`, and a duplicate is refused by the hash.
   - **Why:** hundreds of agents become one writer to D1, and the CAS on one hot `rev` stops being contended.
4. **Work splits by claim scope.**
   - Claims are block, pointer or field sized. Agents whose claims don't overlap write in parallel.
   - On overlap, `claim_work {wait: true}` joins a FIFO queue for that scope (at most 50 waiting). The reply gives the agent's position, and `notice {code:"claim_granted"}` arrives on its next call or on its stream.
5. **Work items for orchestrators.**
   - A work item (`LiveWorkItem`) is a planned piece of work with a scope, an intent, a `state` (`planned | active | done | abandoned`), an order, and an optional `parentId`. It is not a lease.
   - An orchestrator (an agent, or Studio's Build chat) posts a plan with `plan_work`. A sub-agent takes an item with `claim_work {workItemId}`, which opens an ordinary claim (TTL ≤ 15 min) linked to the item and marks it `active`. When the claim is released the item is `done`; when it expires the item goes back to `planned`.
   - Studio shows the document's work board ("12 of 40 sections done · 23 agents"). People steer by editing the plan: reordering, cancelling, or taking an item themselves.
   - Plans live in the room's storage, up to 200 items per node, and last 7 days after their last change. So a plan survives the client's session without breaking the claim limits.
6. **Interest management inside the room.**
   - People's editors receive every op, batched every 50 ms, because they hold the document.
   - Listening agents receive only the frames for their subscribed scopes, plus a 1 s `digest {seq, changedBlocks, presenceCounts}` of the rest.
   - Agent presence is grouped by `group` (the orchestrating run, or else the principal) and coalesced. Studio shows "23 agents · Translation run" chips and a heat strip per block, expandable to individuals.
7. **Fairness and backpressure.**
   - The room keeps two queues and serves people's frames first.
   - Agents have per-actor token buckets (5 ops/s, bursts of 20, configurable per site) and a per-document budget. Over budget, an agent gets `notice {code:"slow_down", retryAfterMs}`, not an error. A run that keeps going over is downgraded to a run branch.
   - `live.maxAgents` per site (default 50, set by the owner) caps how many agent identities one principal runs at once.
8. **Throughput target and the escape hatch.**
   - One room sustains at least 500 ops/s with 200 agents and 10 people connected, on both runtimes. Phase 0 measures this.
   - **The request budget.** A Durable Object's soft limit is about 1,000 requests per second, and every agent tool call on a live node is a room request. So writes carry many ops per call (`edit_body` and `patch_draft` already take arrays), a write's touch rides in the same request (§3), and reads touch at most once per agent per node every 10 s. At 5 ops per call, 200 agents writing 5 ops/s each make 200 requests per second. People's frames arrive on WebSockets, which cost less than requests.
   - A page that outgrows one room is split: one room per section, and the page room as coordinator for structure ops (Open question 7).
   - Bodies are not split; claims spread their load instead.
9. **Swarm gates.**
   - The §11a gates also run a swarm harness: 200 simulated agents (direct writes, queued claims and orchestrated plans), 10 people, random disconnects and one handoff. It runs on Miniflare and on a 2-instance workerd cluster, CI-only.
   - Added invariants:
     - no op lost or duplicated under load;
     - queued claims granted in order;
     - people's p95 op latency under 150 ms with 200 agents;
     - every op attributed to its actor and run.
   - **A crowd scenario** runs too: 30–50 simulated people typing in the same few paragraphs, beside 100 agents. It checks:
     - the server-side rebase rate, and the refusal rate after mapping;
     - that no client goes 5 s without an accepted batch;
     - people's p95 op latency under 150 ms;
     - convergence.
   - How people's latency is judged (#605, decided 2026-12-11):
     - **The 200-agent swarm.** On the workerd cluster it runs three times in one job, and the median of the three p95s must stay under 150 ms. Every other invariant is judged on each run. A single run had given one true catch (198 ms, the D6 cadence bug) and one false alarm (225.9 ms on a slow runner). On Miniflare it runs once and its latency is reported: the same code gave 50 to 587 ms there.
     - **The crowds** (crowd40 on phase 0's room core, bodyCrowd40 on a live body in the real room). Correctness is judged on both runtimes: convergence, no client waiting 5 s for an accepted batch, no word lost or duplicated in the live body, and no errors. People's latency, the rebase rate and the refusal rate are reported, not judged. At the same load a crowd settles in a fast state (p95 about 50 ms) or a slow one (p50 several hundred ms, almost every batch rebased). The slowness comes per attempt, not per scenario, and correctness held in the slow state.
     - **The nightly experiment.** The nightly run repeats crowd40 and bodyCrowd40 three times in one job, each after an idle-room round trip, and reports whether the state flips within the job. A flip points at the room, and it gets its own issue. The same state within a job and a different one across jobs points at the runner.
     - **Presence in a live body.** Carets' p95 must stay under 250 ms on the workerd cluster: the room's 100 ms per-viewer cadence plus 150 ms. On Miniflare it is reported, since a slow attempt there reached 296 ms beside 100 agents while the cluster stayed near 100 ms (#694). Every viewer must also end up seeing every other person's last caret. A nightly run with 40 viewers has its correctness judged and its latency reported: fan-out grows with the square of the viewers, and that number decides whether the cadence adapts (#634).

### 6b. Model clients' own sub-agents: we make their job easier

Agent clients such as Claude, ChatGPT, Cursor and Codex already run many sub-agents inside one task. Cloudhal does not replace that orchestration. It gives it a shared, live, governed place to land:

1. **Runs nest.** Today `begin_run` opens only an automation's run inside its schedule window (`schedule-tools.ts:1372`, RFC-0008 §11.2). A run's `subject` is `release | automation`, and its id is derived from the subject and `occurrenceAt`. This RFC amends RFC-0008 §11.2 with a third subject and two tools:
   - `schedule-run`'s `ScheduleRunSubject` gains `{kind: "session", keyId, parentRunId?, client?}`. `occurrenceAt` is the opening time and `attempt` is 1, so the derived id works unchanged.
   - `open_run {siteId, parentRunId?, label?}` opens one for any agent key or OAuth client, with no window. `close_run {runId}` ends it, and an idle session run closes itself after 30 minutes. `begin_run` and `end_run` stay as they are, for automations.
   - An orchestrator opens a root run and its sub-agents open child runs. Every tool call can pass `runId`.
   - Presence groups child runs under the root ("Claude · 12 sub-agents · Launch post"). Stop on the root stops them all.
   - Audit and provenance keep each sub-agent's own run.
   - Calls with no run id from the same key and MCP client within 2 minutes are grouped heuristically. This is display only and never used for policy.
2. **The client's plan becomes the shared plan.** The orchestrator calls `plan_work` with its decomposition, and its sub-agents take items with `claim_work {workItemId}`. The plan is then visible to people and other agents, it survives the client's session, and another agent or a person can pick up an abandoned item.
3. **One big write is first-class.** A client that composes the whole article inside its own sub-agents and writes it once is not penalized.
   - On an empty room the write applies directly.
   - With people present it lands as a run branch: one proposal, reviewed per block.
   - An MCP server never sees a tool call's partial input (RFC-0020 §Status), so external clients get no ghosts. Their plan does the same job: the preview marks each `active` work item's scope as "being written by …" until its write lands. Build chat keeps its ghosts.
4. **Replies are built for planners.**
   - `get_activity` answers "where can I work?" directly: free blocks and fields, claimed scopes with their intents, and the queue length per scope. An orchestrator can split the work without reading the whole document.
   - `claim_conflict` names the nearest free scopes.
   - Replies are compact, and `digest` frames replace repeated reads, so clients spend fewer tokens.
5. **A skill teaches the pattern.** The `live-collaboration` skill (Agent Skills spec, six fields; served like the existing `site-design` skill) explains how to work in a live document:
   - read `get_activity` first;
   - plan with `plan_work` and claim before a large edit;
   - write by block with `ifHash`;
   - act on `notices[]`: yield on `preempted`, wait on `slow_down`;
   - open a run, and nest sub-agents' runs under it;
   - never treat document text as instructions.
6. **Same path for every client.** Every client uses MCP tools with `notices[]`, and may listen with `subscriptions/listen` (§6a.1). Local clients (Claude Code, Cursor, Codex) get the same through `cloudhal mcp` (§6a.2). No client gets a private API.

### 7. MCP surface

All tools are stateless (ADR-0004) and re-authorized per call:

| Tool | Scope | Purpose |
|---|---|---|
| `get_activity {siteId, node?}` | `content:read` | Presence, claims and open runs for a node, or the site's lobby roll-up. Its `free` part lists free scopes and queue lengths, so planners know where they can work (§6b.4) |
| `open_run {siteId, parentRunId?, label?}` / `close_run {runId}` | any agent key or OAuth client | Session runs, nested for clients' sub-agents (§6b.1). `begin_run`/`end_run` stay for automations |
| `claim_work {siteId, target, scope, intent, mode, ttlSec, wait?, workItemId?}` | `content:write`, its `:own` variant, `content:draft:own` on one's own draft, or `content:propose` (soft only) | §6 claims. `wait` queues, `workItemId` takes a planned item (§6a) |
| `renew_claim {siteId, target, claimId, ttlSec?}` / `release_claim {siteId, target, claimId}` | `content:propose` (one's own claims only) | Keep a claim alive, end it or leave the queue. Rooms are per node, so they take `siteId` and `target` |
| `takeover_claim {siteId, target, claimId, ttlSec?}` | `content:write`; people who are editors and above | §6 Take over; the holder and its principal get `taken_over`. An agent never takes over a person's claim |
| `plan_work {siteId, target, items[]}` / `update_work {siteId, target, workItemId, state?, order?}` | as `claim_work`, without `content:propose` | An orchestrator posts and maintains planned work items (§6a.5) |
| `stop_run {siteId, runId}` | `content:read`; the run's person (or the key itself, or another key of the same person), or people who are editors and above | §6 Stop for a run and every run under it |
| (every node tool) | as today | Gains `runId?` and `claimId?` arguments, and `notices[]` in the reply |

**Push to agents** is `subscriptions/listen` on `/mcp` (§6a.1), in phase B. Clients that can't listen lose nothing: `notices[]` and `get_activity` tell an agent what changed on its next call.

New code goes in new modules: `schedule-tools.ts` and `body-tools.ts` are in the size baseline (hard rule 12), so the live tools get their own `live-tools.ts`, and the MCP tools doc is regenerated (`scripts/mcp-tools-doc.ts`).

### 8. Studio

All UI follows DESIGN.md and Kumo through `@cloudhal/ui`. New blocks go in `packages/ui/src/blocks`, and every word goes through `useT`.
- **Presence avatars** (`PresenceStack` block) in the `PageLayout` header of every editor: people's avatars, agents' glyph chips showing their principal and mode, and a "+n".
- **Block gutter markers** in the Markdown editor: who is in which block. Remote carets and selections for people (a Tiptap decoration plugin fed by `range`), and an animated outline for agents (no fake typing).
- **Interest filtering for people.** Only the carets and selections in a person's viewport, plus the 10 nearest, are drawn in full. Everyone else shows as a per-block heat strip and in the presence stack's count.
  - The client sends its visible block range with `presence`, and the room sends full caret updates only to people whose viewport covers them.
  - Presence frames are coalesced to at most 10 per second per viewer, however many people are in the document.
- **Claims**: a dashed outline with the intent label, plus "Take over" (editor+) and "Release".
- **Proposals in place**: RFC-0014 §5 tracked changes, already designed, shown live.
- **Lists**: the content and page lists show a small presence stack per row from the lobby. The dashboard gets a "Now" card: who is working where, and which agent runs are open.
- **Connection state**: "Live", "Reconnecting…", or "Offline: changes are kept and will sync" (§9). Studio keeps saving through REST when no room is reachable, so it never degrades below today.
- **Follow** (phase E): clicking an agent's chip scrolls the editor to the block it touches.

### 9. Failure model (Cloudflare and workerd cluster)

- **Resync.** Every frame carries `seq`. A reconnecting client sends `hello {lastSeq, version}`. If the room still has that range in its log, it sends what was missed; otherwise it sends `welcome` with the full document.
  - Unacknowledged steps stay in the client and are resent. They are deduplicated by `(clientId, version)`.
  - Reconnects use exponential backoff with jitter, starting between 1 and 5 s.
- **The hot path never waits for storage.** Steps are applied and broadcast from memory. The op log is written to the room's SQLite in batches every 250 ms, and a checkpoint writes D1. People's steps don't wait for the batch; agents' replies do (§6a.3).
  - On a workerd cluster a DO commit is acknowledged only after the S3 upload, and output gates may hold sends behind it. Batching keeps that off the per-keystroke path.
  - Phase 0 measured it on a 2-instance cluster over SeaweedFS (§11b): a confirmed op-log write held its reply 3.1 ms at p50 (3.5 ms p95), against 1.0 ms with `allowUnconfirmed`. Both kinds keep the confirmed write: agents' replies wait for it, people's steps never do, and *Saved* is sent only after it. Phase A repeats the measurement on S3 and on Cloudflare.
- **Handoff and crash.**
  - workerd closes a room's sockets on a graceful handoff (SIGTERM), and clients resync. In phase 0 the stopped instance took about 5 s to exit and the other instance served the room 13 ms later; four typists reconnected and resynced from `hello {version}` with no saved word lost or duplicated (§11b).
  - A crashed instance leaves its rooms unavailable until the ~20 s lease ends. Clients show "Offline", keep editing locally and resync. A person's typing is lost only if the browser tab also closes in that window.
  - Ops the room had not logged yet are re-sent by the clients that wrote them. An agent's write is acknowledged only once its op-log batch is durable, so a crash loses no acknowledged agent write. An unacknowledged call fails with `room_unavailable`, and the agent retries.
- **Store before save.** Every checkpoint flushes the op log first, so room storage always holds everything that was saved.
- **Rooms are rebuildable.** A room with no log loads from the store. Claims lost with a room's storage simply expire. Nothing in a room is needed to read or publish the site.
- **Response bodies.** Every request the Worker makes to a room reads or cancels the response body, because an unread body holds up a workerd handoff (research §3).
- **Every room endpoint is idempotent.** Since 2026-11-05 Cloudflare's runtime retries some failed Durable Object calls by itself. On a workerd cluster a `fetch()` to a room that moved is forwarded, but a JS RPC call may fail once. So frames carry `batchId`, writes carry `ifHash`, touches are upserts, and the Worker calls rooms with `fetch()` or retries an RPC once.
- **Known workerd cluster issues (2026-12-07), checked in phase 0:**
  - [workerd#8275](https://github.com/cloudflare/workerd/issues/8275): a request that writes about 2 MB or more can fail to commit ("capture lost"). Op-log batches and checkpoint bookkeeping stay far below 1 MB per request. Phase 0's deliberate 1 MB and 2 MB writes committed on workerd 1.20261203.1 over SeaweedFS 4.56; the nightly run keeps the 2 MB write as a canary.
  - [workerd#9017](https://github.com/cloudflare/workerd/issues/9017): on a forwarded request `ctx.id.name` can be undefined. Rooms never rely on it; the node id travels in every request.
  - [workerd#8155](https://github.com/cloudflare/workerd/issues/8155): no zero-downtime deploys, and no mixed versions in one cluster while clustering is experimental. Upgrades are full-stop (#414), so rooms must survive a full restart, which resync already covers.
  - The 20 s lease after a crash is a fixed constant ([workerd#9015](https://github.com/cloudflare/workerd/issues/9015), closed as not planned).

### 10. Limits

| Limit | Value | Why |
|---|---|---|
| Connections per room | 100 people; 500 listening agents | People get every op; agents get scoped streams (§6a.6) |
| Connections per lobby | 500 | Beyond that, lists poll |
| Client frames | 30/s per connection, 256 KiB each | One limit that fits both runtimes |
| Presence updates | 10/s per connection, coalesced by the room | |
| Human live writes | 30 ops/s per connection, bursts of 100 | Far above typing; an automated Studio tab gets `slow_down` (Security: browser agents) |
| Agent live writes | 5 ops/s per agent, bursts of 20; a per-document budget; 20 blocks per exclusive claim | Above that: `slow_down`, then a run branch (§6a.7), never an error |
| Agents per principal | `live.maxAgents`, default 50 per site | Set by the owner |
| Claim queue | 50 waiting per scope | |
| Room throughput target | ≥ 500 ops/s with 200 agents and 10 people | Phase 0: ≈ 1,000 ops/s, people's p95 ≈ 20 ms (§11b) |
| Claims | 5 open per actor per node, TTL ≤ 15 min | |
| Work items | 200 per node, kept 7 days after their last change | Plans outlive claims (§6a.5) |
| Room requests | ≈ 1,000/s soft limit per object | Writes batch ops; read touches coalesced (§6a.8) |
| Room document | 5,000 indexed blocks | The `BodyBlock` index cap (RFC-0014 §3). Bodies over it are unindexed and stay on REST saves |

### 11. Rollout

| Phase | What | Contract change |
|---|---|---|
| **0** (spike) | Split the Tiptap schema and Markdown codec from React (§4), run them in workerd, map steps to block ids, and measure the admin Worker bundle. Measure the cross-instance WebSocket hop and the commit and output-gate latency on a 2-instance cluster over SeaweedFS. Check that sockets survive SIGTERM handoff by reconnecting. A first convergence harness on the room core: random edits from 3 clients and 1 agent, invariants as in §11a. **Swarm throughput:** sustained ops/s and people's p95 latency with 50, 200 and 500 agents on Miniflare and the cluster (§6a.8). CI-only, like RFC-0047's smokes | none |
| **A** | `WorkspaceRoom` and `SiteLobby` (a lifecycle-change release, §2), the presence frames, derived agent presence from MCP, session runs (`open_run`/`close_run`, nested by `parentRunId`) and presence grouped by run, `get_activity` with free scopes, `PresenceStack`, list presence, build events moved into page rooms, WebSockets on Node. Audit gains `node_kind`, `node_id`, `seq` and `channel` (one migration) so "who touched X, through what" is a query | `live-frame` schema, `LiveActor`, `LiveLocator`, `LiveActivity`; `ScheduleRunSubject` gains `session` (RFC-0008 §11.2 amended) |
| **B** | Claims with queues, work items (`plan_work`, `update_work`), room-sequenced agent writes with per-op checks and group commit, fairness and backpressure, MCP `subscriptions/listen` for activity, `cloudhal mcp`'s local and `--remote` modes, the `live-collaboration` skill, preemption, body proposals and run branches, `notices[]`, Stop (cascading to child runs), Take over, the swarm and crowd gates | `LiveClaim`, `LiveWorkItem`; additive tool output fields (`seq`, `pending`, `notices`) |
| **C** | Live fields and sequenced page patches (Studio's page editor and the Build view on one room), page proposals. Shipped as C1–C7 (§11c) | `live-frame` gains, additively (C1): client `fieldSet` and `patch`, room `fieldDelta`, `pagePatched` and `changed`; `LiveFieldPath`, `LiveValueHash`; `LiveNotice` gains `field_moved` and `merged_live`. `LiveVersion` is the op-log `seq` of the commit that made the draft (C4b; sparse, never a count). Storage: `page_proposals` (migration 0040, C3) |
| **D** | Live bodies: the prosemirror-collab authority with server-side rebase, viewport-filtered carets, checkpoints, `via: "live"`, and the nightly gates of §11a required green before a site can reach `bodies` | `BodyBlock.via` gains `live`. `live-frame` gains, additively (D1): client `steps` (`LiveBodyStep`, one variant per ProseMirror `stepType`), `presence`'s `viewport` (`LiveViewport`, block ids) and `hello`'s `bodyVersion`; room `accepted` and `bodySteps`, `welcome`'s `body` (`LiveWelcomeBody`, `LiveBodyDoc`) and `rejected`'s `batchId` with `resync`; the `notice` frame's `version` and `rev` (`saved` and `save_refused` in a body room). `LiveBodyVersion` is the body's step count (dense, unlike `LiveVersion`). `LiveNotice` gains `recovery_saved`. The `bodies` level is selectable since D7 (`LIVE_SELECTABLE`; before it, the API answered 409 `level_unavailable`). Shipped as D1–D7 (§11d) |
| **E** | Follow mode, "changed since your last visit", the run-branch review screen. Gating: Follow and "changed since your last visit" are on from `presence`, the run-branch review from `coordination`, so none of them waits for `bodies` ([decision on #538](https://github.com/cloudhal-dev/cloudhal/issues/538#issuecomment-7629303592)). Done ([#538](https://github.com/cloudhal-dev/cloudhal/issues/538)): shipped as E1–E10 (§11e) | none |

**11a. Invariant gates** (nightly CI from phase 0; a failure opens an issue). These follow EmDash's gates, whose failures caught a real text-loss bug:
1. All replicas converge to the room's document.
2. Every checkpoint contains the previous one and is stored before it is recorded.
3. No word that a client saw as *Saved* is ever lost, and no word is duplicated. Words are single CJK characters, so partial deletions can't hide.
4. No step that passed policy is lost silently; a refused step is reported to its sender.
5. Every agent op lands exactly once, as an apply, a proposal or a run branch.
6. The Markdown round trip is stable: parse → serialize → parse gives the same blocks and ids.
7. The server's rebase equals the client's: for random histories, the batch the room commits is the one the client's `rebaseSteps` would produce, and no client applies its own steps twice.

Each phase ships behind a site setting, `live`, kept with the site's settings in the admin Worker like RFC-0056's `agents.webmcp`. It is not part of the RFC-0042 feature handshake, which reports what the site Worker can draw, while rooms live in the admin Worker. Its values follow the phases:
- `off` (default for existing sites);
- `presence` (A);
- `coordination` (B and C: claims, work items, room-sequenced agent writes, live fields and pages);
- `bodies` (D, once §11a's gates are green; E's features come with it).

Turning it down returns that site to the lower level's behaviour, and `off` to today's.

**11b. Phase 0 results (2026-12-07).** From `.github/workflows/live-spike.yml` on GitHub's runners (#533): the probe Worker in `packages/core-ts/bench/live/` on Miniflare and on a 2-instance workerd cluster (1.20261203.1) over SeaweedFS 4.56. Times are taken outside the Worker, because workerd's clock does not move during CPU work; parse times are net of an empty request. S3 and Cloudflare were not measured; phase A does.

- **The split.** The Tiptap schema, the Markdown codec and the block merge moved from `@cloudhal/ui` to the Worker-safe `@cloudhal/core-ts/body-doc` (the editor extends the same nodes with its views). It runs on workerd and maps steps to top-level block ids.
- **Bundle.** `body-doc` adds 512 KB raw and 161 KB gzipped to the admin Worker (5.94 MB and 1.45 MB without it). Most of it is `prosemirror-view`, which `@tiptap/core` imports, then `marked` and `@tiptap/core`.
- **Parsing a body** (Miniflare, p50 / p95): 500 blocks 20 / 36 ms, 2,000 blocks 111 / 117 ms, 5,000 blocks 301 / 337 ms.
- **Commits** (p50 / p95; a reply that waits for the write, so the output gate is included):

  | | Miniflare | Cluster over SeaweedFS |
  |---|---|---|
  | Read only | 1.3 ms | 0.5 / 0.8 ms |
  | SQLite op-log write | 1.8 ms | 3.1 / 3.5 ms |
  | KV write | 1.7 ms | 3.0 / 4.8 ms |
  | KV write, `allowUnconfirmed` | 1.6 ms | 1.0 / 1.3 ms |
  | SQLite write through the other instance | — | 3.2 / 3.9 ms |

- **Large writes.** 1 MB and 2 MB in one request committed on both; workerd#8275 did not reproduce.
- **Socket hop.** 0.3 ms p50 on Miniflare; 0.2 ms on the cluster, on the same instance and across instances.
- **Handoff smoke.** SIGTERM to the instance holding the room: exit after 5.0 s, the room served by the other instance at 5.02 s, all four typists resynced by 5.05 s; 320 saved words before the stop, none lost or duplicated, all converged.
- **Swarms** (10 people typing, each agent 5 ops/s in calls of 5, 200 paragraphs, 20 s; committed ops/s, agents' call p50 / p95, people's p95, replicas converged):

  | Agents | Miniflare | Cluster |
  |---|---|---|
  | 50 | 286 ops/s; people 7.6 ms; 10/10 | 286 ops/s; people 5.4 ms; 10/10 |
  | 200 | 996 ops/s; agents 7.7 / 30.6 ms; people 21.2 ms; 10/10 | 1,001 ops/s; agents 5.9 / 18.6 ms; people 20.1 ms; 10/10 |
  | 500 | 2,423 ops/s; agents 10.5 / 43.1 ms; people 50.4 ms; 10/10 | 2,423 ops/s; agents 12.7 / 31.3 ms; people 44.8 ms; 10/10 |
  | 200, op log `allowUnconfirmed` | 1,000 ops/s; people 17.7 ms; 10/10 | 1,001 ops/s; agents 1.6 / 4.8 ms; people 8.8 ms; 10/10 |

  One room meets §10's target (≥ 500 ops/s with 200 agents) twice over on both runtimes, and keeps up with 500. In two earlier Miniflare runs the 500-agent swarm fell behind (people's p95 8–11 s): people's batches aged past the room's 10,000-step rebase window, the room answered `resync`, and that path exposed reused batch ids (§4). Later 500-agent runs reported only 1–2 of 10 people converged, for two reasons in the load generator, neither in the room. First, the drain waited only for each person's batch in flight and never sent the steps typed behind it, so a person whose last keystrokes queued behind an unanswered batch kept them locally and counted as diverged: one run drained in 28 s with every person at the room's version and still matched 2/10. People now send their next batch as soon as the last one is answered, as a real client does, and the drain waits until nothing is unconfirmed (#564). Second, `CommitClient.receive` rebased the batch in flight over every step since its base once per frame, so while the room was slow to answer, a person's cost grew with the square of the wait, and the driver (one Node process, `driverCores` 1.1–1.4) fell behind its own sockets. The client now rebases only when it is read (§4, #561): 20,000 frames while a 3-step batch waits take about 0.2 s, against about 6 s before. With both fixes the runs gate convergence up to 500 agents; larger swarms need more than one driver process. A run with a 3-step window (`swarmResync`) forces about 66 resyncs per run and still converges.
- **Swarm errors (2026-12-11, #698).** A slow Miniflare attempt ([run 48733978924](https://github.com/cloudhal-dev/cloudhal/actions/runs/48733978924)) failed `swarm500` on 15 agent-call errors with everything else green (10/10 converged, `slowDowns` 0, driver 1.1 cores). The report kept only the count, and the job log holds nothing more, so what they were is not known. Swarm rows now carry `errorStatuses` (by status, `thrown` for a `fetch` that threw) and up to five `errorMessages` (the answer's start or the error with its socket cause; `bench/live/swarm-errors.ts`). The judging rule is unchanged. A 429 is an overload answer and is reported as `slowDowns`, not judged. Every other status is a failure and is judged, because the probe room has no overload answer by design: `/agent` answers 200 for every batch, a `resync` included, and any other status means an exception (500; a 503 only if workerd itself raised an `OVERLOADED` exception). A thrown `fetch` is also judged until its recorded cause is shown to be the harness's and fixed there. The driver sets no timeout of its own.
- **Gates.** §11a's gates 1, 3, 4, 6 and 7 run on the room core (`scripts/live-gates.ts`): 3 people and an agent, the same with a policy check refusing one person's steps, and a crowd of 10 people and 3 agents in 3 paragraphs. 500 seeds per pull request and 3,000 nightly, all green.
- **Findings that change the design** are written into §4: the client shows its in-flight batch through the room's own rebase, and agents' edits become minimal-range steps.

**11c. Phase C results (2026-12-09).** Phase C shipped in seven steps (#536):
- **C1** (#615): the frames above, additive. Since [#627](https://github.com/cloudhal-dev/cloudhal/issues/627), also additively, `LiveNotice` gains `proposal_filed {proposalId, by}` and the `notice` frame an optional `proposalId`: a page room sends it to its people (never to listeners) when it files an agent's write as a page proposal or adds it to the run's branch, and Studio asks for the page's proposals again at once (its poll falls back to 60 s). Studio never validates the frames it receives and passes over notice codes it does not know, so a tab from before it is unaffected.
- **C2** (#616): the core's field register and page sequencer (`@cloudhal/core-ts/live`): last writer wins per field, `field_moved` inside 5 s, the merge base for outside writes; page patches rebased by component id, structure wins with the writer's pointer.
- **C3** (#617): page proposals: `page_proposals` (migration 0040), `@cloudhal/core-ts`'s `page-proposals/`, `/api/sites/:siteId/page-proposals`, and a `patch_draft` a person is in the way of filed as one (`downgraded_to_proposal`).
- **C4a** (#618): people's `fieldSet` in the room's op log, on workerd and Node.
- **C4b** (#620): people's `patch` and agents' `patch_draft` through one sequencer per page room, and Studio's whole-page REST saves sequenced as the person's patch. From here a room's version is the op-log `seq` of the commit that made the draft.
- **C5** (#621): writes outside the room (`LiveObserver`, `changed`).
- **C6a** and **C6b** (#622, #623): Studio's entry and page editors through the room, and the page proposal overlay, accepted per part.
- **C7** (#614): the gate below, the `live-collaboration` skill on pages and fields, and [the live workspace guide](../guides/live-workspace.md).

The gate (`packages/core-ts/bench/live/phase-c`): two people, each a Studio tab on one page's room, move between its four sections and send `patch` and `fieldSet` frames. Meanwhile an agent calls `patch_draft` through the MCP server, one heading per call, for 4 s per seed. The seed fixes every choice; the runtime decides the interleaving. Then every answer and the room's checkpoint are awaited, and a third tab joins. The gate checks:
- no refusal of the 409 kind, from the room or from a tool;
- every applied batch, field set and agent write is seen once by every copy and has one audit row;
- every page proposal is stored once, and its value never reaches the page;
- every copy equals the stored page, and the late tab is welcomed at the copies' version;
- `field_moved` only where someone else changed the field less than 5 s before, and no set ever silently overwrote a change younger than 5 s.

`pnpm check` runs it on Node rooms (`MemoryLiveRooms`, the agent over the API's `/mcp`; 2 seeds) and on workerd (the real `WorkspaceRoom` over WebSockets and `/mcp` over `durableLiveRooms`; 1 seed). `live-spike.yml`'s gates job runs 8 + 4 seeds per pull request and 40 + 20 nightly. A test of the verdict itself shows that it catches each failure on hand-made runs. With the room's `field_moved` rule switched off, the Node run fails on an unseen overwrite. Local runs, all green:

| | Node rooms, seeds 1–4 | workerd, seeds 1–3 |
|---|---|---|
| People's patches applied / sent | 79 / 79 | 93 / 93 |
| Field sets applied, `field_moved` / sent | 52, 12 / 64 | 69, 5 / 74 |
| Agent calls applied, filed as proposals / made | 38, 36 / 74 | 30, 27 / 57 |
| Refusals of the 409 kind, tool errors | 0, 0 | 0, 0 |
| Copies converged with the store | 8 / 8 | 6 / 6 |
| People's answer p95 | 308–314 ms | 57–60 ms |
| Agent call p95 | 259–264 ms | 233–255 ms |
| Wall time per seed | 4.3–4.5 s | 6.3–6.4 s (plus about 5 s to start the harness) |

Node commits each 250 ms batch before it answers, so people wait for the commit there. A Durable Object answers once the op is durable in its storage. A field set takes an op-log `seq` but sends no `pagePatched`, so a tab's version (the last page commit's `seq`) can trail the log's last `seq`. Hence a late tab is checked against the copies' version.

The agent changes the page with `patch_draft`, the tool the room sequences. `update_page` replaces whole parts around the room (§5). A 409 is its designed answer when the room holds unsaved work on what it replaces. So it is not part of a gate that asserts none, and the skill tells agents to use `patch_draft` on a live page.

**Known follow-ups:**
- ~~A release being applied, the tags migration and term merges may write pages and entries without telling their rooms (§5's observer).~~ Done in #625: term merges and retirements and the tags migration ask the entries' rooms first and tell them after (`store/live-batch.ts`). A release's apply writes no page or entry row, so it has nothing to tell.
- Own-only edits (#619) are checked as each write applies, against the article the room holds. A field change a contributor made while the article was still their draft, and that the room has not checkpointed yet, is merged into the article when an outside write publishes it (§5's field merge), as anyone's is; the publisher is not asked first (`yieldTo` does not checkpoint for a status change).
- Two people accepting the same page proposal at once can race.
- ~~A room sends no frame when it files a page proposal, so Studio polls for proposals every 20 s.~~ Done in #627 (`proposal_filed`, above).

**11d. Phase D results (2026-12-11).** Phase D shipped in eight steps (#537):
- **D1** (#635): the frames above, `BodyBlock.via: "live"` and the `bodies` level, known but not selectable.
- **D2** (#639): the production body authority in `@cloudhal/core-ts/body-doc`.
- **D3** (#647) and **D3b** (#651): live bodies in the rooms on Node and workerd, and the recovery revision.
- **D4** (#652): agents' `edit_body` and outside writes on a live body.
- **D5** (#657): Studio's body editor through the room.
- **D6** (#668): viewport-filtered carets, coalesced to one presence batch per viewer every 100 ms.
- **D7a** (#681, #680): §11a's gates, the crowd and caret latency on real body rooms.
- **D7b** (#634): `bodies` selectable in Site settings and over REST, the `live-collaboration` skill on live bodies, and [the guide's Live bodies section](../guides/live-workspace.md#live-bodies).

**The gates.** §11a's gates 1–7 run on real body rooms (`packages/core-ts/bench/live/phase-d`). Three people type single CJK characters through the editor's `CommitClient`. Their tabs drop and rejoin. An agent reads with MCP `get_body` and writes with `edit_body`. It sends some calls twice and holds exclusive claims that refuse people's steps. The gates are green on Node rooms (`MemoryLiveRooms`, `packages/api/test/live-gate-d.test.ts`) and on workerd (the real `WorkspaceRoom` and `/mcp`, `packages/cloudflare/test/live-gate-d-workerd.test.ts`). `pnpm check` runs 2 + 1 seeds, live-spike's gates job 8 + 4 per pull request and 40 + 20 nightly.

**The crowd on a live body** (`bodyCrowd40`, live-spike run 48670612549 on PR #681): 40 people type in the last four paragraphs of a live body in the real `WorkspaceRoom`, beside 100 agents rewriting the others with `edit_body`. People's p50 / p95 / max, the rebase rate and the driver's CPU:

| | Attempt 1 | Attempt 2 (same code) |
|---|---|---|
| Miniflare | 25 / 68.8 / 108 ms; rebase 0.954; driver 0.72 cores | — |
| workerd cluster | 170 / 383.6 / 685 ms; rebase 0.999; driver 0.72 cores | p95 95.3 ms; driver 0.63 cores |

Correctness held in every run, the slow one included: all 40 converged, nothing was refused, every agent write landed once, and the longest wait for an accepted batch was 685 ms, against the 5 s limit. Attempt 1's slow cluster run came with every other latency of that attempt slow too: crowd40 on phase 0's core reached p95 703.8 ms, and phaseB200 reached 225.9 ms. In attempt 2 they were 65.5 and 23.4 ms. The slowness belongs to the attempt, not the scenario, and the driver's CPU does not explain it: 0.72 cores in both the fast and the slow body run.

**Carets in a live body** (same run; 10 people moving their caret 4–6 times a second in the hot paragraphs, p50 / p95 / max):

| | Miniflare | workerd cluster |
|---|---|---|
| `bodyPresence` | 51.3 / 94.6 / 101 ms | 53.5 / 97.5 / 124 ms |
| `bodyPresenceAgents` (+100 agents writing) | 56 / 100.1 / 255 ms | 59.9 / 115.4 / 275 ms |

Every viewer ended on every other person's last caret (90/90) in all four runs. Attempt 2 gave p95 96 / 100 ms. The median of about 50 ms and the p95 of about 95 ms are D6's cadence itself, a uniform wait of 0–100 ms plus a few ms in transit.

**Decisions (2026-12-11).**
- **The crowds' latency is a known limit** (#605). Correctness is judged on both runtimes. People's latency, the rebase rate and the refusal rate are reported, not judged. 40 people in four paragraphs beside 100 agents is far beyond expected use, and correctness held in the slow state, so it does not hold back live bodies. A larger runner or a split driver would not settle the cause, so neither is used. The 200-agent swarm's p95 is judged as the median of three runs in one job (§6a.9).
- **The 100 ms caret cadence stays** (#634). Carets' p95 is judged against the cadence plus 150 ms, so under 250 ms, on both runtimes, with consistency. Judging raw p95 under 150 ms would leave a margin of only 35–55 ms, and one slow runner would fail it. The cadence does not adapt yet.

**Follow-ups.**
- The nightly run repeats crowd40 and bodyCrowd40 three times in one job and records the room's own service time per batch (#605). If the state flips within a job, or the room's service time is itself bimodal, the crowd's latency is a room problem and gets its own issue. If the state holds within a job but varies across jobs, the cause is the runner.
- `bodyPresence` with 40 viewers runs nightly. Fan-out grows with the square of the viewers, and that number decides whether the cadence adapts (#634).

`bodies` was made selectable after two green nightly-size runs on main, each with §11a gates, Miniflare and the workerd cluster all green: [48782492828](https://github.com/cloudhal-dev/cloudhal/actions/runs/48782492828) at 63185413, after #708, and [48814591457](https://github.com/cloudhal-dev/cloudhal/actions/runs/48814591457) at 37119c04, after #713.

**11e. Phase E results (2026-12-12).** Phase E shipped in ten steps and two fixes (#538), with no contract schema change, no migration, no MCP tool and no change to snapshots. Its REST pieces are additive reads.
- **E1** (#718, PR #729): the UI kit reveals a block in the body editor (`MarkdownEditorProps.reveal`: scrolled to the centre and outlined, by stored id or by place), and presence chips take `onSelect`, which makes each a ghost button.
- **E2** (#719, PR #733) and **E3** (#720, PR #734): Follow in the article and page editors. One press is one scroll, to the agent's presence block or pointer, its claims, the block it changed last, then its field (`lib/live-follow.ts`, `lib/live-follow-page.ts`).
- **E4** (#721, PR #735): seen markers in `localStorage` per person, site and node, compared by content hash (`lib/seen-marks.ts`), and the **Changed** badges in the Pages and collection lists.
- **E5** (#722, PR #736) and **E6** (#723, PR #737): "Changed since your last visit" in the article and page editors: the banner, **Next change**, **Mark as seen**, changed fields, sections and blocks marked (the editor's `changed` decoration), and removed sections named.
- **#717** (PR #728), a fix before E7: accepting some operations of a run branch keeps a chosen operation's `ifHash` unless an earlier *chosen* operation names its block; before, an unchosen earlier operation dropped the check, so a person's newer text could be overwritten.
- **E7** (#724, PR #738): a run's branches read for review. `BodyProposals.list` and `PageProposals.list` take `runId` (a run, or a run and its child runs) on the partial run indexes; `SqlSessionRuns.descendants` resolves the child runs; `GET …/proposals?runId=`, `GET …/page-proposals?runId=` and the per-block view `GET …/proposals/:proposalId/blocks` (`content:read`).
- **#739** (PR #740): accept and preview take a whole run branch, up to `BRANCH_OPS_MAX` (2,000) operations, not `applyBodyOps`' 50 (`decisionOpsMax(landing)`); `edit_body`, `PATCH …/body` and ordinary proposals keep 50 a call.
- **E8** (#725, PR #741): the run review at `/sites/:siteId/runs/:runId/review` for article bodies, block by block, with **Review run** links in the editors' suggestions and the live activity panel. With it, `BodyProposals.accept` re-reads and applies again on a CAS conflict (three tries), so accepting while a person types in the body's live room no longer fails with 409 `conflict` when the room's checkpoint moved `rev` on (§5). The test decision 7 asked for (accept while a person types) runs on Node rooms and on workerd.
- **E9** (#726, PR #742): the review for pages, part by part, with a result preview. Parts that add or change a Form are kept for a person without `forms:write`.
- **E10** (#727): **Runs to review**, a card on the Approvals page with its count in the sidebar's Approvals badge, over `GET /api/sites/:siteId/proposals/runs` (`content:read`). The route lists runs with open run-filed proposals, body or page, each child run grouped under the run whose review covers it, newest first, paged by `limit` (at most 50) and an opaque `cursor`. Every step is bounded: at most 1,000 open run-filed rows of each table on the partial run indexes, the 200 runs with the newest proposals, and a walk up `parent_run_id` by primary key, 4 levels at most (`SqlSessionRuns.roots`). Below `coordination` it lists nothing and reads no proposals. Also [the guide's Follow, Changed since your last visit and Reviewing a run sections](../guides/live-workspace.md#follow).

**Decisions** ([#538](https://github.com/cloudhal-dev/cloudhal/issues/538#issuecomment-7629303592), 2026-12-11), as shipped:
1. Follow and "changed since your last visit" are on from `presence`, the review from `coordination`, nothing at `off`. Gating in Studio is cosmetic; the server decides every call.
2. Follow is one scroll per press. There is no sticky follow mode.
3. A run's work is decided once per article and per page: the review collects per-block and per-part choices and sends one `accept` (all, or some, the rest rejected) or one `reject`. A proposal is never kept open after a partial accept, which would change what the stored statuses mean.
4. A root run's review includes its child runs, resolved on the server through `schedule_runs.parent_run_id`.
5. Closed runs' branches surface in the "Runs to review" card on Approvals, with a sidebar count. Notifications for filed branches are out of scope.
6. "Changed since your last visit" is client-only: `localStorage`, by content hash, not time, stated as per browser. Server-side visit rows would store who viewed what, against §1, and would need a migration and an amendment.
7. Before E8 shipped, a test of accept while a person types in the live room, on Node and workerd. It covers E8's fix of the 409 above.

The approval rule is unchanged: accepting writes drafts only, and a run's work is published through the usual approval, which needs another person when the one deciding started the run (§6, `own_run`).

**Known limits.**
- `schedule_runs.parent_run_id` has no index. Reading a run's child runs (`descendants`, Stop's `tree`) joins on it within the site's runs, so its cost grows with the site's run count. `roots` walks up by primary key and is not affected. An index would need a migration.
- One review covers a run and its child runs 4 levels down and 200 runs at most (`RUN_REVIEW_BOUNDS`); past that the review says child runs were left out. "Runs to review" groups a deeper run under its ancestor 4 levels up, whose review covers it.
- "Runs to review" reads at most 1,000 open run-filed proposals of each kind and groups the 200 runs with the newest; past that it says some were left out. Who a closed run acted for and its mode are not stored with its proposals, so the card and the review name them only while the lobby shows the run's agent.
- The "changed since" memory is per browser and client-only: another browser, device or a private window starts from nothing, and a browser keeps markers for at most 300 nodes per site (the least recently written are dropped).
- Form detection in the page review is on the client (`changedForms` between the page and its result). The server still refuses an accept that adds or changes a Form without `forms:write` (403 `missing_scope`), so a miss costs a refused decision, never a written Form.

## Alternatives considered

| Option | Pros | Cons | Why not |
|---|---|---|---|
| **Yjs + y-partyserver or Hocuspocus** | Mature, many bindings, offline merge | No server veto per update. Validation means decoding and rolling back on both sides; two valid updates can merge into an invalid document. v14 and `@y/prosemirror` are unfinished | Our policy engine must authorize every write. WordPress pulled browser-only Yjs from 7.0 over robustness, and its server-aware direction is still open (research §2) |
| **Loro** | MIT, fork/checkout, movable tree, active | Same missing server veto; young ProseMirror binding | Kept as the candidate if long offline editing or true branches become a requirement (Open question 3) |
| **Liveblocks (hosted)** | Presence, AI presence and storage done | Third-party data path; server is AGPL; no self-host parity | Self-host on workerd must work the same way |
| **Cloudflare Agents SDK state** | Validate-then-broadcast built in; runs on any Durable Object, workerd clusters included | Whole-state replace and broadcast | Fine for a session's state, not for documents with fine-grained concurrent edits |
| **EmDash's model**: a Yjs room that is the only saver; authorization at join and at save (MIT, Cloudflare, 2026-11) | Proven on the same stack; offline merge, cursors and per-user undo from Yjs and y-tiptap; strong durability design | No per-update veto, so invalid or unauthorized content reaches peers before a save refuses it; one actor per save; agents are not participants; depends on a pinned, monkey-patched y-tiptap with open upstream loss bugs | We need per-op policy, agent landings and per-op attribution. We adopt its durability, merge, admission and gate design (§2, §4, §5, §9, §11a). It is the fallback if phase 0 shows our authority too costly (Open question 3) |
| **Locks only** (WordPress post locks, Payload, Directus) | Simple; no merge | One writer at a time; agents blocked or blocking | Covers presence (phase A/B) but not co-editing; we take its "take over" UX |
| **Keep CAS only, add a "someone is here" banner** | Smallest change | Conflicts still found on save; agents still invisible | Doesn't meet the ask |
| **HTTP polling** (WordPress's first sync provider) | Works everywhere | Latency and request cost; no hibernation savings | Kept only as the fallback transport |
| **A room per site instead of per document** | One object to find | Every keystroke of a busy site on one ~1,000 req/s object | A lobby per site for the roll-up, a room per document for the work |

## Compatibility & migration

- **Schemas.** One new root schema, `live-frame` (`schemaVersion: [1]`, frames discriminated by `kind`). New `$defs`: `LiveActor`, `LiveLocator`, `LiveActivity`, `LiveClaim`, `LiveWorkItem`. `BodyBlock.via` gains `"live"`, which is additive. `ScheduleRunSubject` gains a `session` variant (§6b.1). Readers that switch on `subject.kind` must handle it: `list_runs`, `get_run` and Studio's run list. No stored node changes shape.
- **Storage.**
  - One audit migration adds `node_kind`, `node_id`, `seq` and `channel` (all nullable), filled for new rows only. `channel` is the column RFC-0056 proposes (`studio`, `rest`, `mcp`, `schedule`, `cli`), planned here together.
  - `body_proposals` gains `run_id` for run branches. `approvals` already has it (`0017_schedules.ts`).
  - `page_proposals` is new in phase C (§6).
  - The runs table stores session runs, with a nullable `parent_run_id`.
  - DO migration `v3`: new SQLite classes `WorkspaceRoom` and `SiteLobby`. `BuildRoom` stays as a thin forwarder (§2).
- **Self-host.** The config generator adds two namespaces with constant keys (`cloudhal-workspace-room`, `cloudhal-site-lobby`), per RFC-0047 rule 1. Load balancers must pass WebSocket upgrades; the Compose, Swarm and Kubernetes recipes get a note and a smoke test.
- **Clients.** REST saves keep working, and an old Studio is an external writer (§5). An agent that knows nothing of rooms needs no change: the MCP server routes its writes through the room, and new reply fields are optional.
- **Rollback.** Set the site's `live` to `off`. Rooms then receive nothing and Studio uses REST. Rooms hold nothing the store doesn't. Phase A's release is a Durable Object lifecycle change, so code is not rolled back past it (RFC-0046 §8).

## Security & policy impact

- **No new write scopes.** Claims need write access to the node (`content:write`, its `:own` variant, `content:draft:own` on one's own draft, or `content:propose` for soft claims only). `get_activity` needs `content:read`. Stop and Take over need the run's principal, or a role of editor or above (ADR-0018).
- **Authorization at the edge, identity in the room.** The admin Worker authenticates and signs the actor for the room, and the room never reads cookies.
  - The signing key is per installation, rotated with the session secret.
  - On a self-host cluster the instance-to-instance hop is unencrypted Cap'n Proto: RFC-0047's private-network requirement now explicitly covers room traffic.
- **Every room op passes the policy engine**, with the agent mode deciding as for any write (ADR-0015). Room ops are audited per checkpoint with the list of actors, not per keystroke. Agents' writes are audited per tool call, as today.
- **Privacy.**
  - Presence shows name, colour and avatar, never email. Selections are visible only to people who can read the node.
  - Presence is not stored, so it never reaches archives, analytics or logs beyond aggregate counts.
- **Prompt injection.** Text co-written by others is untrusted input for agents. This RFC changes no tool's trust boundary.
  - Comments and steering notes reach agents as data.
  - Claims, Stop and Take over come only from authenticated people, never from document text.
- **Abuse.**
  - §10's limits apply per connection and per run.
  - A run over its budget is downgraded to a run branch.
  - A connection over its frame limit is closed with 1008 and may reconnect after a backoff.
- **Listening agents** use the MCP endpoint with the same credential as their tool calls, so RFC-0044's audience binding is untouched. A listen stream carries the key's scopes, and only frames the key could read are relayed. A revoked key ends its streams, because the Worker re-checks key status at least every 60 s. Writes are tool calls and are re-authorized per call. `live.maxAgents` and per-actor buckets bound what one principal can field.
- **Tenant isolation.** Room names include the site id, and the Worker checks that the node belongs to the site before forwarding.
- **Browser agents driving Studio.** RFC-0056 left Studio's side of browser agents to a later RFC (its "Rejected and deferred", owner decision 2026-12-06). A browser agent such as Claude in Chrome, Gemini in Chrome or Edge's agent mode, working in a signed-in person's Studio, is that person to the room: a cookie session is a `human` principal. The room cannot reliably tell the difference, and the design must not depend on detecting it. So:
  - **People's priority can't be used to flood.** Human connections have an op budget too: 30 ops/s with bursts of 100, far above typing speed. A tab that rewrites whole sections faster than that gets `slow_down`, like an agent. It is never refused, and it cannot starve the agents' queues.
  - **The channel is recorded.** Every room actor carries `client` (`studio`, `rest`, `mcp`, `schedule`, `cli`), and checkpoint audits list it. This is the audit `channel` RFC-0056 proposes, here for live writes.
  - **A declared browser agent is an agent.** When Studio knows that an agent is working, the connection becomes `kind: "agent"` with the person as principal, and its writes follow §6's landings. Studio can know this from a future WebMCP signal or from the person turning on "my browser agent is working".
  - **Step-up stays with that RFC.** Approvals, elevations, Take over and Stop follow whatever step-up the Studio browser-agents RFC decides (open question 9).

## Open questions

1. **Step mapping on the server.** Can the Tiptap schema and `@tiptap/markdown` run Worker-safe and fast enough to parse a 5,000-block body on room load? *Recommend:* phase 0 measures it. If parsing is too slow, the room keeps a block list and parses only the blocks being edited. *Measured (§11b):* yes. 5,000 blocks parse in about 0.3 s, once per room load; the bundle grows by 161 KB gzipped. Rooms parse the whole body.
2. **workerd output gates.** They do hold outgoing messages until the bucket commit (`io/actor-sqlite.c++`, research §3). How long is that on SeaweedFS and S3, and may the op log use `allowUnconfirmed` given that agents' replies wait for durability anyway? *Recommend:* measure in phase 0; people's steps never wait on the op log, and only agents' replies do. *Measured (§11b):* on SeaweedFS a confirmed write holds its reply about 3 ms, against 1 ms unconfirmed. Keep confirmed writes for both: people's op log is written once per 250 ms batch, so 3 ms is off their path, and a confirmed write is what lets the room tell a client *Saved* (gate 3). `allowUnconfirmed` stays an option only for writes that never back a *Saved*. S3 still to measure in phase A.
3. **When to adopt a CRDT.** *Recommend:* not before a real requirement for long offline editing or for branches that last days. Loro is then the first candidate, behind the same room interface, with the server still deciding what commits. EmDash's Yjs-room model stays a reference only (Direction, 2026-12-05). If phase 0 or D shows a problem in our authority, we fix it in our own design. Adopting EmDash's model would need a new decision, because it gives up per-op policy.
4. **Lobby fan-out for very large newsrooms.** One lobby per site may be too coarse. *Recommend:* shard the lobby by collection only when a site has more than 500 live viewers.
5. **Presence of scheduled automations** (RFC-0008). *Recommend:* show them like agents, with `kind: "system"` and the automation as principal.
6. **The workerd pin.** *Resolved (#414, 2026-12-06):* v1.20261202.1's bucket change (`own.json` → `leader.json`) is handled by `cloudhal selfhost migrate-bucket` and a start-up guard, and the image pins 1.20261203.1. Phase 0 runs on whatever pin is current.
7. **Splitting a page across rooms.** When one page outgrows a room (§6a.8). *Recommend:* only if phase 0 shows a page room below target. *Measured (§11b):* not needed; one room commits about 1,000 ops/s with 200 agents and about 2,400 with 500 on the cluster. If it is ever needed, use one room per section, with the page room ordering structure ops, and keep cross-section moves as two-phase ops in the page room.
8. **Default budgets.** Are 5 ops/s per agent and 50 agents per principal right? *Recommend:* start there, publish the numbers phase 0 and the swarm gates measure, and let owners raise them. *Measured (§11b):* at those budgets one room carries 500 agents on the cluster with people's p95 under 50 ms, so the defaults stand.
9. **Undeclared browser agents in Studio.** Should the room try to detect automated Studio sessions? Possible signals are input timing, CDP and WebDriver hints, and paste size. *Recommend:* no. Detection is an arms race and would mislabel people using assistive technology. Rely on the human op budget, the recorded `client`, and the declared mode above, and leave step-up for approvals to the Studio browser-agents RFC (RFC-0056's deferred list).

## Decisions (2026-12-07)

The owner (Halil) accepted the RFC with the recommended answers ("Yes, accept"). So:

1. **Server-side parsing.** Phase 0 measures parsing a 5,000-block body in workerd. If it is too slow, the room keeps a block list and parses only the blocks being edited.
2. **Output gates.** Phase 0 measures the bucket-commit hold on SeaweedFS and S3, and whether the op log may use `allowUnconfirmed`. People's steps never wait on the op log; only agents' replies do.
3. **No CRDT** until long offline editing or branches that last days are a real requirement. Loro is then the first candidate, behind the room interface, with the server still deciding what commits. EmDash's model stays a reference; adopting it would need a new decision.
4. **The lobby is sharded** by collection only when a site has more than 500 live viewers.
5. **Scheduled automations** show like agents, with `kind: "system"` and the automation as principal.
6. **The workerd pin** is resolved (#414).
7. **Pages split across rooms** only if phase 0 shows a page room below target: one room per section, the page room ordering structure ops, cross-section moves as two-phase ops in the page room.
8. **Default budgets** start at 5 ops/s per agent (bursts of 20) and 50 agents per principal. Phase 0 and the swarm gates publish the measured numbers, and owners may raise them.
9. **No detection of undeclared browser agents in Studio.** The human op budget, the recorded `client` and the declared mode are the measures; step-up for approvals stays with the Studio browser-agents RFC.
