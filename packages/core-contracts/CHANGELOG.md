# @cloudhal/core-contracts

## 0.21.1

No changes in this release.

## 0.21.0

No changes in this release.

## 0.20.0

No changes in this release.

## 0.19.0

### Minor Changes

- 49c355e: Opt-in snapshot squash (RFC-0059 §4.4, #677): `Site.history.squash` (`{ "after": "P30D" }`, off by default) folds the automatic snapshots of an agent's session or run into its last one once they are older than `after`. Folded snapshots keep their header, with `squashedInto`; snapshots that were published, named, or taken by a person, and any an approval or a release names, are never folded. Only a person with `site:settings` can set it: MCP tools, imports and pushes leave a site's own setting alone. The `snapshots.squash` job runs on the admin Worker, on self-host and in `cloudhal studio`. Migration `0053_snapshot_squash`. Snapshots from before this version are never folded, because nothing recorded whether they had been live.
  
  A folded snapshot is still listed, with `squashedInto`. Whatever needs its content (publish, diff, refs, a preview link, MCP's `diff_snapshots` and `diff_node`) answers `snapshot_squashed` (409) and names the snapshot it went into. A rollback to one does too, until the call confirms that id: `{ "confirmSquashedInto": "snap_…" }` on `POST …/snapshots/:id/rollback`, or the same input on MCP's `rollback` (refused for a snapshot that was not folded). Exports leave folded snapshots out, in both bundle formats, and keep the parent chain whole.

## 0.18.0

No changes in this release.

## 0.17.0

### Minor Changes

- adf4ea9: Every audit row that current code writes now names its channel (RFC-0061 phase 1, ADR-0062). The channel is a contract: `AuditChannel` in `common.schema.json`, emitted in TypeScript and Rust; `AUDIT_CHANNELS` in `@cloudhal/agent-runtime` takes its type from it.
  
  - **The scheduler:** its own `release.publish` row records `schedule`.
  - **No principal:** a request with no verified principal records `rest`. That covers a server without auth (`cloudhal studio --no-auth`) and the public invite and reset-link routes.
  - **MCP:** the MCP logs of the admin Worker, `cloudhal studio` and `cloudhal mcp` default to `mcp`.
  - **Site build:** the `cloudhal` process's site-build log records `cli`.
  
  The channel still comes only from the route and the verified principal, never from a header, the query, the body, a tool argument or MCP `clientInfo`.

## 0.16.0

No changes in this release.

## 0.15.0

### Minor Changes

- ad4e395: RFC-0058 (#627): a page room tells its people when it files a page proposal. `LiveNotice` gains `proposal_filed {proposalId, by}`, and the `notice` frame gains an optional `proposalId`. Both are additive. When a room files an agent's `patch_draft` as a page proposal, or adds it to the run's branch on the page, the room's next batch carries the notice to everyone in the room, on Node and on workerd. Listeners never hear it, and the agent still gets `downgraded_to_proposal` in its reply. `@cloudhal/mcp-server/live-room` exports `roomFrames`, the batch's frames from the room's writes, which both runtimes now send, and `proposalFrames`. Studio's page editor asks for the page's proposals again as soon as the notice arrives. Its poll is now a 60 s fallback instead of 20 s.
- 4dedce6: The Snapshot contract now has two versions, phase 1c-1 of RFC-0059 (#688).
  
  `snapshot.schema.json` is a `oneOf` on `schemaVersion`:
  - `1` is today's shape, with `nodes` inline.
  - `2` names the node refs by a tree, `refs: { format: "tree/1", root, count, bytes }`, and can carry `squashedInto`.
  
  `reason` and `label` are now the shared `SnapshotReason` and `SnapshotLabel`. The generated type `Snapshot` is `SnapshotV1 | SnapshotV2`. Code that reads `nodes` narrows on `schemaVersion` or uses `SnapshotV1`. Rust gets an untagged `Snapshot` enum.
  
  `snapshotV1ToV2` (core-ts) is the first forward migration. It builds the tree with the format the store writes, and refuses a ref whose body size it was not given.
  
  **Nothing writes or serves version 2 yet.** The store, the REST API, MCP and archives still produce version 1. So this release changes no stored data, and rolling back past it is safe (RFC-0046 §8).
  
  Version 2 starts in 1c-2 (REST and MCP headers) and 1c-3 (archives `@2`). That opens RFC-0059's one-minor window for version 1 responses.

## 0.14.0

### Minor Changes

- e91447a: Reader forms as browser-agent tools (RFC-0056 phase B). A browser with WebMCP lists a published Form as a tool that the reader's agent can fill. The reader still reviews the form and sends it.
  
  - **The setting.** `Site.agents.webmcp` (new, optional). New sites (`seedStarterSite`, language editions) are created with it on. Existing sites have no setting and follow the deployment's default, `cloudhal.json` `agents.webmcp` (written on the site Worker as `CLOUDHAL_WEBMCP`; absent means off). A site's own setting wins, and it takes effect at the next publish. Previews never offer tools.
  - **Headers.** A published page of a site with the setting on sends `Permissions-Policy: tools=(self)` (the view marks it with the internal `x-cloudhal-tools`, which `addToolsPolicy` turns into the policy and removes). Previews, unpublished pages and status pages keep `tools=()`.
  - **The attributes.** With the setting on and forms taking posts, a Form draws `toolname` (its component id, unique on the page, at most 30 characters), `tooldescription` (its first Heading, a platform sentence for its purpose naming the site, and that the reader sends it; at most 500) and, on each field, `toolparamdescription` (help, else label; at most 150). `toolautosubmit` is platform-decided (`formAutoSubmits` in `@cloudhal/core-ts/surfaces`): never with a consent box, a personal-data field or a `redirect`, and for none of RFC-0053's purposes. Without the setting the markup is unchanged.
  - **The trap.** A Form's `website` trap is now drawn after the `<form>` (`data-ch-trap-for`), so it is never one of the form's controls or a tool parameter. The form module adds it to a post only after trusted input in the form.
  - **`form.2.js`.** The form module sends `_agent: "1"` for a submit a browser agent invoked (`SubmitEvent.agentInvoked`), `_consent: "1"` for a ticked consent box (`input[data-ch-consent]`, never named), and answers the agent through `respondWith` with the outcome (`sent`, `error`, `busy`), the page's own note and, for field problems, the field names. It never returns a submitted value. `form.1.js` serves the new code.
  - **The endpoint.** `_agent` is an envelope key, and a post with `_agent=1` is delivered with the label `agent`. `FormSubmission.labels` gains `agent` (at most 3 labels). A body may hold 38 keys (30 fields and every envelope key).
  - **Catalog.** Inside a Form a field's help is at most 150 characters (the agent's budget). The `forms` prompt topic and the Form's docs say it is also a browser-agent tool.
- 2fd11bf: Reader forms carry posts, they don't keep them: the contracts, the settings store and the delivery model (RFC-0053 stage B as amended by RFC-0057, P7a). Nothing reads or writes these tables yet, and forms stay off.
  - **Contracts.**
    - The new root `FormSubmission` is the document a form destination receives for one post. It is never stored. Its values are typed `text`, `personal` (email or tel), `number`, `date`, `choices` or `flag`. It carries the page the Form was on, and labels `links` and `no-script`. Its `id` is also the `Cloudhal-Delivery-Id` header.
    - `Site.forms` holds the privacy page and a versioned notice per purpose (`FormsSettings`, `FormNotice`).
  - **Storage.** Migration `0036_forms` adds `form_settings` (with the destinations and the per-minute rate) and `form_secrets`. No table holds a submitted value. Deleting a site deletes its form rows.
  - **`@cloudhal/forms`** (new, Worker-safe):
    - Keys: `deriveFormKeys` (HKDF under `cloudhal/forms/<purpose>/v1` for `pow`, `secrets`, `rl` and `webhook`), and `formKeyring` with an optional previous key for rotation.
    - Destinations: `FormDestination`, and `FORM_PROVIDERS`, the presets `mailbox`, `webhook`, `sheet-script`, `form-endpoint` and `worker` over three transports (`email`, `webhook`, `service`).
      - `checkDestination`/`checkDestinations` check them: https, a public DNS name, port 443, never the deployment's own hosts, reviewed hosts for the presets, at most five.
      - `destinationsFor` picks a Form's destinations; `isDelivered` judges an answer.
    - Delivery: `signDelivery` and `verifyDeliverySignature` (`Cloudhal-Signature: t=…,v1=…`, five-minute tolerance), and `DELIVERY_HEADERS`.
    - Settings: the settings model, off by default.
    - `@cloudhal/forms/sql`'s `SqlFormStore`: settings with CAS on `rev`, sealed secrets (opened with the previous key after a rotation), and `rotateWebhookSecret`, which shows a destination's signing secret once.
    - `@cloudhal/forms/testing` is its conformance suite.
- 1c8f1bc: Reader forms on a deployment (RFC-0057 P7d-3). The admin Worker serves the form settings (`adminForms`), sealing the Turnstile and webhook signing secrets with `CLOUDHAL_FORMS_KEY`. A settings change that alters how Forms draw (`enabled`, `protection`, the Turnstile site key, `allowWithoutScript`) purges the site and the audit row records the purge. `cloudhal deploy` generates `CLOUDHAL_FORMS_KEY` for both Workers (attached site Workers share it), self-host takes it as an optional secret (`selfhost secrets` generates it), and the release manifest's `SecretName` gains it: verifiers before this version refuse newer manifests (RFC-0046 amendment).
- abace72: Newsletter Forms with double opt-in and no table (RFC-0057 §8, P8c): the `newsletter` purpose and its notice, the platform's consent box, a sealed 48-hour confirmation link mailed through `FORMS_CONFIRM_EMAIL`, and `GET`/`POST /__cloudhal/forms/confirm`; nothing reaches a destination until the reader confirms.
- 2077754: RFC-0058 phase D1: the contracts live bodies travel in. Nothing acts on them yet.
  - **Shared definitions.** `BodyBlock.via` gains `live` (a live room's checkpoint). `LiveBodyVersion` is a body's step version, prosemirror-collab's: dense, unlike a room's `LiveVersion`, so clients count from it. `LiveNotice` gains `recovery_saved {rev, version}` (the store refused a body's checkpoints for an hour, so the room wrote a recovery revision without validation). `LiveWriteVia` stays without `live`: it names writes outside the room.
  - **Client frames.** `steps {version, steps, clientId, batchId}` with 1–1,000 `LiveBodyStep`s, one variant per ProseMirror `stepType` (`replace`, `replaceAround`, `addMark`, `removeMark`, `addNodeMark`, `removeNodeMark`, `attr`, `docAttr`) over closed node, mark and slice shapes. `presence` gains `viewport {from, to}`: the visible top-level blocks, by block id. `hello` gains `bodyVersion`.
  - **Room frames.** `accepted {seq, version, clientId, batchId, steps, refused?, code?}` (the batch as committed, to its sender; `refused` is the refused suffix's length) and `bodySteps {seq, version, steps, actor, clientId?, batchId?}` (steps others committed). `welcome` gains `body {version, doc?}` (`LiveBodyDoc`, at most 5,000 top-level blocks). `rejected` gains `batchId`; `code: "resync"` with an issue `ahead`, `too_old` or `invalid` is a body's resync. The `notice` frame gains `version` and `rev`, for a body room's `saved`, `save_refused` and `recovery_saved`.
  - **`@cloudhal/core-ts`.** `LIVE_LEVELS` gains `bodies` at the end, so a site a later release put there reads as `bodies` (which includes `coordination`). `LIVE_SELECTABLE` and `isSelectableLevel` say which levels a save may ask for; `bodies` is not among them until phase D7, and `LiveSettingsStore.update` refuses it with `unavailable` (a site already at it may keep it). `parseClientFrame` reads `steps`, and `PresenceRoom.receive` answers it `not_yet`.
  - **`@cloudhal/api`.** `PUT /api/sites/:siteId/live/settings` answers 409 `level_unavailable` for `bodies`; `GET` lists the selectable levels.
- 197fc9e: RFC-0058 phase B1: the contracts claims, work items, digests and notices travel in. Nothing acts on them yet.
  - **Shared definitions.** `LiveClaim` (`clm_` id, the actor, an optional `wki_` work item, a `scope` of 1–50 `LiveLocator`s, an `intent` of at most 280 characters, `soft` or `exclusive`, `expiresAt`, and a `fence` of the `rev` and block hashes) and `LiveWorkItem` (`wki_` id, optional `parentId`, `scope`, `intent`, `state` `planned | active | done | abandoned`, `claimId` while active, `createdBy`, `order`), as RFC-0058 §1 writes them. `LiveNotice` is what MCP replies on a live node will carry in `notices[]`: one variant per closed `code` (`preempted`, `claim_granted`, `slow_down`, `downgraded_to_proposal`, `run_stopped`, `claim_expired`), each with only its own fields, and server-written codes only (`LiveDowngradeReason`), never prose.
  - **Frames.** Clients may send `claim {scope, intent, mode, ttlSec ≤ 900}`, `release {claimId}`, `takeover {claimId}` and `stop {runId}`. Rooms send `claimDelta` and `workDelta` (`{seq, upsert[], remove[]}`), `digest {seq, changedBlocks, presenceCounts}` and `rejected {seq, code, issues[]}`. `welcome` gains optional `claims[]` and `workItems[]`, and the `notice` frame gains `LiveNotice`'s optional fields (`claimId`, `blocks`, `by`, `reason`, `holders`, `runId`), so a notice wrapped in a frame's envelope is a notice frame. Its `code` stays open for the room's own codes.
  - **`@cloudhal/core-ts/live`.** `parseClientFrame` reads the four new client frames (`LiveClaimClientFrame`; `LiveClientFrame` is now both phases). `PresenceRoom.receive` answers them with the new problem `not_yet`.
- 753cca5: RFC-0058 phase C1: the contracts that live fields, sequenced page patches and external writes travel in. Nothing acts on them yet.
  - **Shared definitions.** `LiveFieldPath` (one to three dot-separated field keys, as `LiveLocator.field` names them: `title`, `seo.description`, `fields.price`) and `LiveValueHash` (SHA-256 hex of a value's canonical JSON). `LiveNotice` gains `field_moved {field, value, hash, by}` (a stale `baseHash` on a field someone changed in the last 5 s; `value` is any JSON) and `merged_live {fields}` (an outside write's fields where the room's values won).
  - **Client frames.** `fieldSet {field, value, baseHash}`, with `value` any JSON, and `patch {rev, ops, clientId, batchId}`, whose 1–500 `ops` are RFC 6902 operations (`LivePatchOp`, one variant per `op`, on `/title`, `/sections` and `/seo` as `patch_draft` takes them).
  - **Room frames.** `fieldDelta {seq, fields[]}` (each `{field, value, hash, actor, at}`), `pagePatched {seq, rev, ops, actor, clientId?, batchId?}` and `changed {seq, rev, changed[], actor, via}`: 1–1,000 `LiveLocator`s and `LiveWriteVia`, the store writer's channels (`BodyBlock.via`'s values, without the room's own `live`). The `notice` frame gains `field`, `value`, `hash` and `fields`, so the two new notices wrapped in a frame's envelope are notice frames. `rejected` issues already name a JSON Pointer (`pointer`).
  - **`@cloudhal/core-ts/live`.** `parseClientFrame` reads `fieldSet` and `patch` (`LiveEditClientFrame`, `isEditFrame`); `PresenceRoom.receive` counts them as a heartbeat and answers the new problem `not_yet`.
- 09fbdd3: RFC-0058 phase A1: the `LiveFrame` contract (`hello`, `presence`, `welcome`, `presenceDelta`, `notice`, `build`) with the shared `LiveActor`, `LiveLocator`, `LivePresence`, `LiveActivity` and `LiveNodeKind` definitions, and a `session` subject on `ScheduleRunSubject` (`parentRunId`, `label`) for runs agents open themselves (RFC-0008 §11.2 amended).
- c2319ec: RFC-0058 phase B4b: landings, preemption and fairness in live rooms.
  
  - `@cloudhal/core-contracts`: a closed `LiveNotice` variant `save_refused {seqs, dropped}` (a checkpoint could not save an agent's ops; `dropped` when the replay left them out), also on the `notice` frame.
  - `@cloudhal/storage`: migration `0039_live_landings`: `body_proposals.run_id` and `landing` (with an index on a run's open proposals), `live_settings.max_agents`.
  - `@cloudhal/core-ts`: `LandingDesk` (admission against `live.maxAgents`, the token buckets, the run tally, `landWrite` and `routeOf`), `FairQueue` (people's jobs before agents'), `RunTally`, `sectionChanges`/`pageChangeOf`, `Buckets.retain`, the coordination op `preempt` (people only) and `Coordination.tell`. `BodyProposals.land` files a proposal or appends to the run's branch (one open proposal per run per body, appended by CAS, up to 2,000 operations); proposals carry `runId` and `landing`. `LiveSettings.maxAgents` (default 50, 1–1,000) and `LiveSettingsStore.update`. §11a gate 5's harness `runLandings`.
  - `@cloudhal/mcp-server`: a room write a person is in the way of lands as a proposal or the run's branch (`edit_body`), or is refused `conflict` with the reason (`patch_draft`, `update_entry`: no proposals before phase C). Over budget answers `slow_down` and goes on; one agent past `live.maxAgents` on a node is refused `too_many_agents`. Every reply of a tool on a node may carry `notices` (the agent's waiting ones, through the touch); a checkpoint that could not save an agent's ops tells it `save_refused`. `LiveRooms.touch` may answer `{notices}`.
  - `@cloudhal/api`: a person's PUT or PATCH of an entry or page preempts agents' claims over the blocks it changed; `live.maxAgents` on the live settings route (Owner only); RFC-0058 §6's publish rule: a pending `publish` request that carries a run's work (its audit rows with a `run_id` on the nodes the publish changes, or its accepted proposals, since the live snapshot) is not approved by the person who started that run (403 `cannot_decide`, `details.code: "own_run"`; they may deny it). Accepting a run's proposals is unchanged.
  - `@cloudhal/cloudflare`: `WorkspaceRoom` answers a touch with the agent's waiting notices, tells agents about refused checkpoints, and `writeRoom` accepts `proposed` answers.
- f0ed39a: RFC-0058 phase B4a: at `coordination`, live rooms sequence agents' node writes and commit them together.
  
  - `@cloudhal/core-contracts`: the live-frame module now declares `LiveNotice`, its seven variants and `LiveNotices` (gen-ts emits listed `$defs` nothing in the root references, `EMIT_DEFS`).
  - `@cloudhal/core-ts`: `OpLog` (a room's ordered log: flushed, checkpointed, duplicates by actor and digest), the checkpoint clock (`checkpointDue`/`checkpointWake`: 2 s quiet, 50 ops, 30 s), `seededIds`, `RoomWriteRequest`/`RoomWriteAnswer`/`LoggedOp` and `parseRoomWrite`, `Coordination.noticesFor`. Store writes take `keepIndex` (keep the block index a room sent when it fits the body) and `anchored` (statements in the write's batch, anchored on the new hash); a page write's `dryRun` returns the planned page. `LiveNotice` types come from the contract. `openLocalStore` returns its store `options`.
  - `@cloudhal/mcp-server`: `edit_body` (apply), `patch_draft` and `update_entry` (field changes) go through the node's room when the site is at `coordination` and the runtime's rooms take writes (`LiveRooms.write`); the room runs the tool itself on its copy of the node, so the checks and refusals are the tool's. Their replies gain optional `seq`, `pending` and `notices` (`LiveNotices`); a room that does not answer fails the call with the retryable `room_unavailable`. New subpath `@cloudhal/mcp-server/live-room`: `RoomWrites` (op log, durability, checkpoints with one audit row per op in the same batch, replay after a restart or an outside write, session-segment snapshots) and `writeInRoom` (the order of a write's checks, with `landingOf` as phase B4b's seam).
  - `@cloudhal/api`: `MemoryLiveRooms` takes the store's options and then sequences writes on Node, committing every 250 ms batch (answers carry `pending: false`).
  - `@cloudhal/cloudflare`: `WorkspaceRoom` answers `POST /write`: the op log in its storage every 250 ms, answers once the batch is durable, checkpoints to D1 with the store the admin Worker registers (`setRoomStore`), and applies its log again after an eviction. `durableLiveRooms.write` sends one request per write, retried once with the same `requestId`.
  - `@cloudhal/cli`: `cloudhal studio`'s rooms sequence agents' writes on the project's store.
- d18c2fc: RFC-0058 phase B3: `LiveNotice` gains `taken_over {claimId, by}`, sent to a claim's holder and its principal when an editor or above takes the claim over (§6). Additive; a notice frame carries the same fields.

### Patch Changes

- bfbb0e9: Agents acting for a person are a crawler class of their own in analytics (RFC-0056 phase D, ADR-0058).
  - New class `agent` (`CrawlerClass`). `UA_TABLE_VERSION` is 2: ChatGPT-User, Claude-User and Perplexity-User, which fetch a page because a person just asked, move from `ai` to `agent`. The class is looked up by the stored name, so older rows of these three show as agents too.
  - On Cloudflare, `verifiedSignalOf(request.cf)` reads the verified-bot signals (`botManagement.verifiedBot`, `botManagement.signedAgent`, `verifiedBotCategory`) and `classifyUserAgent`, `buildRenderEvent` (`verified`) and the beacon handler classify by them before the user agent. A signed agent or the "AI Assistant" category is `agent`; other categories map to `search`, `ai`, `social`, `monitor` or `other`. A verified client whose user agent names no crawler of the same class is stored as `signed-agent` or `verified-*`. A beacon from a verified bot or agent is not counted as a page view (reason `bot` or `agent`); the reply is the same `204`.
  - The signals are read for analytics only: no answer, access check or proof step depends on them (invariant 7). The site Worker's render events pass them on; nothing else reads them.
  - `analytics-event`'s `AnalyticsCrawlerName` description says the name can come from the verified-bot signals (no shape change).
- aebdcc3: RFC-0058 phase D2: the production body authority in `@cloudhal/core-ts/body-doc`. No room runs it yet (D3).
  - **Refusal is a suffix.** `BodyAuthority.receive` checks every step after it applies, on the blocks it replaced: `schema` (ProseMirror's `check()`, store block ids, heading levels 1–6), `profile` (the block's markdown stays one block, links and images pass `allowedHref`), `too_large` (growth past 1,000,000 characters or 5,000 blocks; past 1,000 steps a batch's rest). A refused step takes the rest of its batch; `accepted.code` says why. `rebaseBatch`'s `accept` now runs after the step applies and answers a refusal code.
  - **Policy hook.** `policy({actor, batch, steps, ids, fresh, doc})` is asked once per batch, after the rebase and the checks, with each step's top-level blocks (`stepBlocks`); it answers ok, or a code and the step to refuse from. `receive(batch, {actor, external})` takes the batch's actor. The `check` option is gone.
  - **Fairness.** `receiveMany` serves clients with three refusals in a row first (`RefusalStreaks`, `streak()`).
  - **Remembered answers** are kept per client and batch id (bounded), and `restore` takes each logged batch's actor, time and refusal.
  - **Checkpoints.** `checkpoint()` writes the codec's minimal-diff markdown, with each block's id and provenance (`by`/`via: "live"`/`at` from its last step's actor; untouched blocks keep the store's), and compares the next checkpoint against it. `loadBodyAuthority` loads a stored body with its index. `blockTexts()` gives each block's markdown as a checkpoint would write it.
  - **Outside writes** (`externalSteps`, `receiveExternal`): a stored body that changed outside the room becomes steps on the room's document from `bodyDiff`, under the outside actor; a stretch both sides changed stays the room's and is reported.
  - **Agents' ops** (`bodyOpSteps`, `agentBatch`): `edit_body` ops become minimal-range steps, `ifHash` checked against the room's block hashes (`BodyStepError`).
  - **Client.** `CommitClient.send` splits at 1,000 steps and 256 KiB of frame, one batch in flight (`batchLength`); `normalize` runs fix-ups on the client's own edits only.
  - **Codec.** `bodyCodec()` is the shared codec. A block Tiptap's serializer cannot write (an empty ordered item, `1.`) loads as source instead of throwing.
  - **Schema.** The structure fuzz kept Tiptap's content rules for list items, quotes and table cells (RFC-0058 §4).
  - **`@cloudhal/core-contracts`.** `LiveAcceptedFrame`'s description lists the refusal codes.
- 1d09c70: RFC-0058 C7: `LiveVersion`'s description says what a room's version is since C4b, the op-log `seq` of the commit that made the draft: increasing but sparse, not a count of steps. Documentation only; the type is unchanged.

## 0.13.0

### Minor Changes

- c2ee0b1: New root contract `catalog-manifest` (RFC-0051 §3): what a site Worker's `GET /__cloudhal/catalog` answers — `catalogVersion`, a `hash` (hex SHA-256), an optional `theme.name`, the `primitives` it draws, the theme's `omit` list, and the theme's `blocks` as full block type data (`name`, `title`, `where`, `stability`, `props`, plus the optional `description`, `icon`, `category`, `content`, `example` and `overlaysHeader`; words as per-locale maps). TypeScript types `CatalogManifest`, `CatalogManifestBlock` and `CatalogText`, precompiled validator, Rust type and fixtures.
- c9b03e4: New root contract `ownership-manifest` (RFC-0049): `cloudhal.ownership.json` records which released starter a site project was copied from (`starter.name`, `starter.version`, optional `starter.source`). TypeScript type `OwnershipManifest`, precompiled validator, Rust type and fixtures.
- 15ac095: RFC-0051 §5: `$defs.CatalogVersion` (`<major>.<minor>`, no leading zeros) and an optional `catalogVersion` on `SurfaceSection` and `ComponentSection`. The store stamps it on sections a write changes; content without it counts as catalog 1.0.

## 0.12.0

### Minor Changes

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
- fd496b4: RFC-0048 rollout step 5 finishes agents' signed upload links on every host.
  
  - **Compatibility (`@cloudhal/release-verify`, `@cloudhal/core-contracts`):** verifiers before 0.12 refuse 0.12+ manifests; update the verifier with the CLI. The release manifest's `SecretName` gains `CLOUDHAL_UPLOAD_SECRET`, which 0.12+ manifests list for the admin Worker, and an older verifier rejects the unknown value. The new schema still verifies older bundles. Portable copies of the schema need the new `release-manifest` fingerprint (RFC-0046, amended).
  - **`CLOUDHAL_UPLOAD_SECRET`:**
    - `cloudhal deploy` generates it once into `.cloudhal/deploy/secrets.json` (0600) and gives it to the admin Worker. It signs upload tickets and agents' upload links ahead of the preview secret, so it can rotate on its own.
    - The release manifest's `SecretName` gains it, an additive contract change.
    - On self-host it is optional, with `_FILE` supported. `cloudhal selfhost secrets` generates it for new installations; when unset, the preview secret signs; a value shorter than 32 characters stops the image at start. The compose file passes it through.
  - **`cloudhal.json` `media.agentUploads: false`** turns the links off, and **`media.agentUploadBytes`** caps a file (25 MB by default, at most 100 MB).
    - They become the admin Worker's vars `CLOUDHAL_AGENT_UPLOADS` and `CLOUDHAL_AGENT_UPLOAD_BYTES`. Self-host takes the same vars from its environment, and `cloudhal studio` reads them from the project.
    - The release key table classes both as `deploy` keys, so `deploy --release` accepts any value.
  - **Studio's Activity** labels `create_upload`, `complete_upload` and `asset.upload-received` in every language. Languages other than English are drafts awaiting review.
  - **A guide**, `docs/guides/agent-uploads.md`, covers the flow, the settings, the secret and its rotation, keeping `?sig=` out of proxy access logs and `wrangler tail`, and body size limits. The self-host guide and the threat model now list the new settings and the mitigations.

## 0.11.0

No changes in this release.

## 0.10.1

No changes in this release.

## 0.10.0

### Patch Changes

- 61825b8: Signed key and yank lists for release bundles (RFC-0046 §9, #226).
  
  `@cloudhal/core-contracts` gains the `release-keys` root (`keys.json`, signed by an offline root) and the `release-yank-list` root (`yanked.json`, signed by a yank key and expiring 30 days after it is issued).
  
  `@cloudhal/release-verify` gains:
  - `verifyKeys`, which checks a pinned root's signature and that the list is fresh (`expires` at most 13 months after `issuedAt`);
  - `verifyYanked`, which checks a signature by an active yank key that `keys.json` lists, and refuses a stale list with `stale-yank-list`;
  - `rememberYanks` and the `memory` option of `verifyKeys` and `verifyYanked`, for consumers that keep state: they refuse a rolled-back or pruned yank list, a replayed older `keys.json`, and a revoked or replaced yank key. A `keys.json` may list at most one active yank key;
  - `mergeTrust`, which only reduces trust in the pinned keys: it revokes, marks retiring, and narrows a key's validity window, and it never adds a key.
  
  `verifyRelease` now enforces each key's validity window. A statement's `createdAt` must lie within its key's `[notBefore, notAfter]`. After `notAfter`, a key verifies only while a fresh `keys.json` lists it as retiring; otherwise the release is refused with `key-expired`. `verifyRelease` also refuses a yanked version (`yanked`). `PINNED_KEYS` now carries each key's window.

## 0.9.0

### Patch Changes

- 3b8e846: Two new contract roots for signed release bundles (RFC-0046), with golden fixtures and the matching Rust types (`ReleaseManifest`, `ReleaseStatement`):
  
  - **`release-manifest`** (`cloudhal.release-manifest@1`): the manifest of a release bundle. It lists every built Worker module and static asset by size and SHA-256, with the binding templates, feature levels, migration range and rollback facts a remote deployer needs before it uploads anything. `signing.signature` is `release-statement.sig` for project releases; `manifest.sig` is a legacy form for development keys only.
  - **`release-statement`** (`cloudhal.release-statement@1`): the small canonical document a release signs (Ed25519, at most 4096 bytes). It names the version, channel, commit and key id, and pins the SHA-256 and size of `manifest.json` and of the tarball.
  
  Both roots reference `common.schema.json` only for `SchemaVersion` and `Timestamp`, so a deployer can keep an identical copy under its own `$id`. The package root exports only the release-specific types `ReleaseManifest`, `WorkerArtifact`, `BindingTemplate`, `ReleaseStatement` and `StatementAsset`. The local definitions of the two roots stay local: generic names such as `SiteId` or `Capability` mean something else in the rest of the contracts. A test pins their fingerprints. The release signing key and the steps for verifying a release by hand are in `docs/security/release-signing-keys.md`. Nothing changes for existing contracts.

## 0.8.0

### Minor Changes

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

## 0.7.3

No changes in this release.

## 0.7.2

No changes in this release.

## 0.7.1

No changes in this release.

## 0.7.0

No changes in this release.

## 0.6.5

No changes in this release.

## 0.6.4

No changes in this release.

## 0.6.3

No changes in this release.

## 0.6.2

No changes in this release.

## 0.6.1

No changes in this release.

## 0.6.0

### Minor Changes

- 321e8be: Collections stage 3 contract and pure core (RFC-0042 step 1, ADR-0044). `CollectionSettings` gains optional `listFields` (up to 4 field keys), `expiry` (`{ field, action: "unlist" | "hide", afterMinutes? }`) and `structuredData` (`{ type: "Event" | "JobPosting" | "Product" | "Recipe", properties }`, each property sourced by `kind`: `field`, `entry`, `site` or a plain-text `text` constant); `contentList` sections gain `where` (up to 4 `FieldCondition`s) and `orderBy` (`FieldOrder`), both new in `common.schema.json`. New `@cloudhal/core-ts/structured-data`: the closed preset table, `checkStructuredData` (save-time mapping check) and `structuredDataFor` (an entry's JSON-LD, none when a required value is missing, capped at 32 KB). `@cloudhal/core-ts/fields` adds the listing evaluator (`checkFieldQuery`, `parseFieldQuery`, `matchesFieldQuery`, `compareByField`) and the derived expiry gate (`fieldGateInstant`, `expiryInstant`, `effectiveUntil`, `dayStartIn`). Nothing reads them yet: no behaviour change.

## 0.5.0

### Minor Changes

- 672b993: Typed custom fields, step 1 (RFC-0041 / ADR-0043). `Site.collections.<key>.fields` takes an ordered list of 1–30 field definitions in nine types (`text`, `richText`, `number`, `boolean`, `date`, `datetime`, `url`, `image`, `select`), discriminated by `type`, each with per-locale labels, `localized` and (except `boolean`) `requiredToPublish`. The new `@cloudhal/core-ts/fields` subpath (Worker-safe, eval-free) checks definitions (reserved keys, unique keys and options, 30 per collection, 200 per site, 256 KB of collection settings, the plain-edit guard), checks values through ADR-0030's `validateProps` (only changed values; unknown keys refused once a collection has definitions; 256 KB per entry), checks `requiredToPublish`, emits the JSON Schema agents receive (strict-mode safe), and resolves values across translations (`resolveFields`). Nothing reads it yet: the store, API, MCP, Studio and renderer adopt it in later steps, so nothing changes for existing sites.

## 0.4.0

### Minor Changes

- c287a09: First-class collections, step 1 (RFC-0040 / ADR-0042). `Site.collections.<key>` takes optional `labels` (singular and plural per locale), `icon`, `feed`, `sitemap` and `sort` next to `permalink`, with at most 50 collections per site. `SiteGraphStore.listCollections(siteId)` returns the registry: declared collections, those inferred from existing entries, and `posts`, with entry counts per status. The new `@cloudhal/core-ts/collections` subpath adds `collectionLabel` and `collectionSettings` for themes. Nothing changes for existing sites.

## 0.3.13

No changes in this release.

## 0.3.12

No changes in this release.

## 0.3.11

### Patch Changes

- 55deb41: RFC-0038 step 1: `Site.collections.<key>.permalink` in the contracts (a template, `/blog/{slug}`; v1 is fixed segments plus `{slug}`), and `entryPath(site, entry)` / `entryAt(site, path)` in `@cloudhal/core-ts` (also `@cloudhal/core-ts/permalinks`). Every entry URL in the renderer, starter, API, MCP server, CLI and Studio now comes from them; with no `collections` set, every URL is the same as before. The renderer's one-argument `entryPath(entry)` is replaced by core's `entryPath(site, entry)` (re-exported from `@cloudhal/astro-renderer/routing`); themes pass the site, or `MediaContext.permalinks`.

## 0.3.10

No changes in this release.

## 0.3.9

No changes in this release.

## 0.3.8

No changes in this release.

## 0.3.7

No changes in this release.

## 0.3.6

No changes in this release.

## 0.3.5

No changes in this release.

## 0.3.4

No changes in this release.

## 0.3.3

No changes in this release.

## 0.3.2

No changes in this release.

## 0.3.1

No changes in this release.

## 0.3.0

No changes in this release.

## 0.2.0

No changes in this release.

## 0.1.1

No changes in this release.

## 0.1.0

Initial public release. See the [README](https://github.com/cloudhal-dev/cloudhal#readme) and the [docs](https://github.com/cloudhal-dev/cloudhal/tree/main/docs).
