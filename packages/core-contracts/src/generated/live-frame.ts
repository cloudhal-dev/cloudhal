/* eslint-disable */
/* biome-ignore-all lint: generated */
/**
 * GENERATED FILE — DO NOT EDIT.
 * Source: packages/core-contracts/schemas/*.schema.json  (run `pnpm gen`)
 */

/**
 * RFC-0058 §2: one frame a live room (a document's WorkspaceRoom or a site's SiteLobby) sends or accepts, on a WebSocket or on the server-sent events and POST fallback. A protocol message: nothing stores it. Phase A's frames: `hello` and `presence` from clients; `welcome`, `presenceDelta`, `notice` and `build` from rooms. Phase B's: `claim`, `release`, `takeover` and `stop` from clients; `claimDelta`, `workDelta`, `digest` and `rejected` from rooms, and `welcome`'s `claims` and `workItems`. Phase C's: `fieldSet` and `patch` from clients; `fieldDelta`, `pagePatched` and `changed` from rooms. Phase D's (live bodies): `steps` from clients, `presence`'s `viewport` and `hello`'s `bodyVersion`; `accepted` and `bodySteps` from rooms, `welcome`'s `body`, and `rejected`'s `batchId` with the `resync` code. Later phases add variants. Every outgoing frame carries the room's `seq`, so a reconnecting client can say what it saw last.
 */
export type LiveFrame =
  | LiveHelloFrame
  | LivePresenceFrame
  | LiveWelcomeFrame
  | LivePresenceDeltaFrame
  | LiveNoticeFrame
  | LiveBuildFrame
  | LiveClaimFrame
  | LiveReleaseFrame
  | LiveTakeoverFrame
  | LiveStopFrame
  | LiveFieldSetFrame
  | LivePatchFrame
  | LiveStepsFrame
  | LiveClaimDeltaFrame
  | LiveWorkDeltaFrame
  | LiveDigestFrame
  | LiveRejectedFrame
  | LiveFieldDeltaFrame
  | LivePagePatchedFrame
  | LiveChangedFrame
  | LiveAcceptedFrame
  | LiveBodyStepsFrame;
/**
 * Version of this contract. Readers reject unknown versions; migrations move documents forward one version at a time.
 */
export type SchemaVersion = 1;
/**
 * The room's frame sequence number, increasing per room.
 */
export type LiveSeq = number;
/**
 * The room's document version (RFC-0058 §4): the op-log `seq` of the commit that made the room's current draft. It only grows, but it is sparse (other ops, such as field sets, take seqs too), so it is not a count of steps: clients compare versions and never count from them.
 */
export type LiveVersion = number;
/**
 * Prefixed, URL-safe identifier, e.g. site_01HZX8K3Q9. The prefix names the entity kind; agents and the MCP server pass these as opaque handles.
 */
export type Id = string;
/**
 * RFC-0058 §2: the kinds of node a live room serves.
 */
export type LiveNodeKind = "entry" | "page" | "menu" | "term" | "site";
/**
 * BCP 47 language tag, e.g. en, tr, en-US.
 */
export type Locale = string;
/**
 * RFC-0058 §3: what someone is doing. People send `viewing`, `editing` and `idle`; the room derives `stalled`; agents' activity comes from the tool they called.
 */
export type LiveActivity =
  "viewing" | "editing" | "reviewing" | "drafting" | "waiting_approval" | "idle" | "stalled";
/**
 * A body block's id (RFC-0014 §3).
 */
export type LiveBlockId = string;
/**
 * Who performed an action. Humans and agents share one actor model so the policy engine treats them uniformly.
 */
export type ActorKind = "human" | "agent" | "system";
/**
 * RFC 3339 / ISO 8601 instant in UTC.
 */
export type Timestamp = string;
/**
 * RFC-0058 §1: a claim's id.
 */
export type LiveClaimId = string;
/**
 * RFC-0058 §6: what a claim or work item is for, in a few words ("Rewriting §3 for tone"). Shown to people as text, never acted on.
 */
export type LiveIntent = string;
/**
 * Monotonic per-node revision used for optimistic locking (compare-and-swap on write).
 */
export type Revision = number;
/**
 * RFC-0058 §1: a work item's id.
 */
export type LiveWorkItemId = string;
/**
 * RFC-0058 §4: a live body's version, prosemirror-collab's: how many steps the room has committed to the body. Dense, unlike a room's `LiveVersion`: a batch based on version `v` whose `n` steps are committed takes the body from `v` to `v + n`, and clients count from it. A room that loads the body from the store without its op log starts a new count, and a client ahead of it resyncs.
 */
export type LiveBodyVersion = number;
/**
 * A node or mark type of the body's schema (`paragraph`, `bulletList`, `bold`, …).
 */
export type LiveBodyTypeName = string;
/**
 * RFC-0058 §6: why an `apply` became a proposal: a person occupies (`occupied`) or claims (`claimed`) a target block, the entry's owner is present (`owner_present`), or the run's ops were gathered into one proposal (`run_branch`).
 */
export type LiveDowngradeReason = "occupied" | "claimed" | "owner_present" | "run_branch";
/**
 * RFC-0058 §6b.1: an agent run (a session run from `open_run`, or an automation's run).
 */
export type LiveRunId = string;
/**
 * RFC-0058 §4: a node's field a live room sets as a whole, last writer wins, named as `LiveLocator.field` names it: `title`, `summary`, `seo.description`, `fields.price`. One to three dot-separated keys, each a field key's shape (lower camel case, at most 40 characters).
 */
export type LiveFieldPath = string;
/**
 * RFC-0058 §4, §5: SHA-256 (lower-case hex) of a field value's canonical JSON (`canonicalJson`, absent as `null`).
 */
export type LiveValueHash = string;
/**
 * RFC 6902: one JSON Patch operation on a page, as `patch_draft` takes it: a JSON Pointer `path` under `/title`, `/sections` or `/seo`, `from` for `move` and `copy`, `value` for `add`, `replace` and `test`.
 */
export type LivePatchOp =
  LivePatchAdd | LivePatchRemove | LivePatchReplace | LivePatchMove | LivePatchCopy | LivePatchTest;
/**
 * A JSON Pointer (RFC 6901) into a page.
 */
export type LivePointer = string;
/**
 * RFC-0058 §4: the editor instance that sent a batch, chosen by the client.
 */
export type LiveClientId = string;
/**
 * RFC-0058 §4, §9: a client's batch, unique across reloads (`<clientId>:<session>:<n>`); the room answers a batch id it has seen with the answer it gave.
 */
export type LiveBatchId = string;
/**
 * RFC-0058 §4: one ProseMirror step as `Step.toJSON()` writes it, one variant per `stepType` (prosemirror-transform's registered steps). Positions are offsets in the body at the step's place in its batch. The room reads it with `Step.fromJSON` against the body's schema; one that does not fit answers `resync` (`invalid`).
 */
export type LiveBodyStep =
  | LiveBodyReplaceStep
  | LiveBodyReplaceAroundStep
  | LiveBodyAddMarkStep
  | LiveBodyRemoveMarkStep
  | LiveBodyAddNodeMarkStep
  | LiveBodyRemoveNodeMarkStep
  | LiveBodyAttrStep
  | LiveBodyDocAttrStep;
/**
 * A machine-readable code, lower snake case.
 */
export type LiveCode = string;
/**
 * RFC-0058 §5: the channel of a write that did not go through the room, from the store's writer (`BodyBlock.via`'s values; never `live`, which is the room's own).
 */
export type LiveWriteVia = "studio" | "mcp" | "api" | "import" | "ai-command" | "proposal";

/**
 * Client → room, first frame on a connection: what it saw last, if it is reconnecting.
 */
export interface LiveHelloFrame {
  schemaVersion: SchemaVersion;
  kind: "hello";
  lastSeq?: LiveSeq;
  version?: LiveVersion;
  /**
   * Phase D (§9): the body version the client holds. The room sends the `bodySteps` committed since, if its log still has them; otherwise `welcome`'s `body` carries the document.
   */
  bodyVersion?: number;
}
/**
 * Client → room: where the person is and what they are doing. Clients send at most 10 per second; the room coalesces. The room fills the actor and the time from the connection, never from the frame. Phase D (§8): `viewport` is the part of the body the person can see, so the room sends them full carets only there.
 */
export interface LivePresenceFrame {
  schemaVersion: SchemaVersion;
  kind: "presence";
  at: LiveLocator;
  activity: LiveActivity;
  viewport?: LiveViewport;
}
/**
 * RFC-0058 §1: where someone is, coarse to fine. `range` offsets are positions in the room's document at the frame's `version`.
 */
export interface LiveLocator {
  siteId: Id;
  node: {
    kind: LiveNodeKind;
    id: Id;
  };
  locale?: Locale;
  /**
   * The field: `title`, `summary`, `fields.price`, `body`, `sections`.
   */
  field?: string;
  block?: string;
  /**
   * A JSON Pointer inside a section or surface.
   */
  pointer?: string;
  range?: {
    anchor: number;
    head: number;
  };
}
/**
 * RFC-0058 §8: the top-level blocks of a body a person can see, from the first (`from`) to the last (`to`), by block id. Ids, not indexes: a presence frame carries no version, and an index shifts when someone inserts or removes a block above it while an id stays on its block. A block typed since the last checkpoint has no id yet, so the client names the nearest block with one outside the visible part: the range only grows, and a viewer may get a few carets more, never fewer. A client with no block ids in view leaves it out, and gets every caret.
 */
export interface LiveViewport {
  from: LiveBlockId;
  to: LiveBlockId;
}
/**
 * Room → client, the answer to `hello`: everyone present now, (phase B) the node's claims and work board, and (phase D) a body room's `body`. A lobby's entries are located at node level only.
 */
export interface LiveWelcomeFrame {
  schemaVersion: SchemaVersion;
  kind: "welcome";
  seq: LiveSeq;
  version?: LiveVersion;
  /**
   * @maxItems 1000
   */
  presence: LivePresence[];
  /**
   * @maxItems 1000
   */
  claims?: LiveClaim[];
  /**
   * The node's work board (§6a.5): at most 200 items per node.
   *
   * @maxItems 200
   */
  workItems?: LiveWorkItem[];
  body?: LiveWelcomeBody;
}
/**
 * RFC-0058 §1: one presence entry, one per actor per node. Ephemeral: never stored in D1, snapshots or archives.
 */
export interface LivePresence {
  actor: LiveActor;
  at: LiveLocator;
  activity: LiveActivity;
  /**
   * For agents, filled by the server from the tool being called ("edit_body · 3 ops"); never agent-written prose.
   */
  step?: string;
  since: Timestamp;
}
/**
 * RFC-0058 §1: who a live room shows, a person or an agent. Never an email. Signed by the server (an agent's comes from its credential, a person's from the session); clients never supply it. Agents always show their principal, mode and run.
 */
export interface LiveActor {
  kind: ActorKind;
  id: Id;
  name: string;
  color: string;
  /**
   * An asset URL for a person's avatar. Never shown for agents, which carry a fixed agent glyph.
   */
  avatar?: string;
  principal?: Actor;
  /**
   * Agents: the run the call belongs to (a session run from `open_run`, or an automation's run), so presence can be grouped by run.
   */
  runId?: string;
  /**
   * Agents: the agent mode the policy engine applied (ADR-0015).
   */
  mode?: "plan" | "manual" | "edits" | "auto" | "bypass";
  /**
   * The channel (`studio`, `rest`, `mcp`, `schedule`, `cli`), and for MCP the client's name after a space.
   */
  client?: string;
}
/**
 * Agents: the person or automation the agent acts for.
 */
export interface Actor {
  kind: ActorKind;
  id: Id;
  name?: string;
}
/**
 * RFC-0058 §1, §6: a lease on part of a node, held by a person or an agent. Overlap is checked when it is made; soft claims are advisory, exclusive claims refuse other actors' room operations on the scope. It renews on activity and expires at `expiresAt`. `fence` records the node's `rev` and the scope's block hashes at claim time.
 */
export interface LiveClaim {
  id: LiveClaimId;
  actor: LiveActor;
  /**
   * The work item this claim takes, if any (§6a.5).
   */
  workItem?: string;
  /**
   * @minItems 1
   * @maxItems 50
   */
  scope: [LiveLocator, ...LiveLocator[]];
  intent: LiveIntent;
  mode: "soft" | "exclusive";
  expiresAt: Timestamp;
  fence: {
    rev: Revision;
    /**
     * The scope's block hashes at claim time, by block id (lower-case hex SHA-256, as `BodyBlock.hash`).
     */
    hashes?: {
      [k: string]: string | undefined;
    };
  };
}
/**
 * RFC-0058 §6a.5: a planned piece of work on a node, posted by an orchestrator (`plan_work`). Not a lease: taking it opens an ordinary claim (`claimId`, set while `active`). A released claim marks it `done`; an expired one puts it back to `planned`.
 */
export interface LiveWorkItem {
  id: LiveWorkItemId;
  parentId?: LiveWorkItemId;
  /**
   * @minItems 1
   * @maxItems 50
   */
  scope: [LiveLocator, ...LiveLocator[]];
  intent: LiveIntent;
  state: "planned" | "active" | "done" | "abandoned";
  /**
   * RFC-0058 §1: a claim's id.
   */
  claimId?: string;
  createdBy: LiveActor;
  order: number;
}
/**
 * RFC-0058 §4, §9: a body room's body in `welcome`, at `version`. `doc` comes on a first join, and on a rejoin whose `bodyVersion` the room's log no longer covers: the client loads it and rebases what it has not had confirmed. Without `doc`, the steps since the client's `bodyVersion` follow as `bodySteps`.
 */
export interface LiveWelcomeBody {
  version: LiveBodyVersion;
  doc?: LiveBodyDoc;
}
/**
 * RFC-0058 §4: a body as a ProseMirror document (`Node.toJSON()`) in `@cloudhal/core-ts/body-doc`'s schema, its top-level blocks carrying their `blockId`. At most 5,000 top-level blocks (§10: bodies over it stay on REST saves).
 */
export interface LiveBodyDoc {
  type: "doc";
  attrs?: LiveBodyAttrs;
  /**
   * @minItems 1
   * @maxItems 5000
   */
  content: [LiveBodyNode, ...LiveBodyNode[]];
}
/**
 * A node's or mark's attributes by name, any JSON each (`blockId` is `null` on a block typed since the last checkpoint).
 */
export interface LiveBodyAttrs {
  [k: string]: unknown | undefined;
}
/**
 * One ProseMirror node as `Node.toJSON()` writes it: a type, its attributes, its children, its marks, and a text node's `text`. The room checks it against the body's schema when it reads a step (`Step.fromJSON`); this contract checks its shape.
 */
export interface LiveBodyNode {
  type: LiveBodyTypeName;
  attrs?: LiveBodyAttrs;
  /**
   * @maxItems 10000
   */
  content?: LiveBodyNode[];
  /**
   * @maxItems 50
   */
  marks?: LiveBodyMark[];
  text?: string;
}
/**
 * One ProseMirror mark as `Mark.toJSON()` writes it (`bold`, `link` with its `href`, …).
 */
export interface LiveBodyMark {
  type: LiveBodyTypeName;
  attrs?: LiveBodyAttrs;
}
/**
 * Room → client: entries that appeared or changed, and actors that left. Batched every 50 ms.
 */
export interface LivePresenceDeltaFrame {
  schemaVersion: SchemaVersion;
  kind: "presenceDelta";
  seq: LiveSeq;
  /**
   * @maxItems 1000
   */
  upsert: LivePresence[];
  /**
   * Entries that ended, by actor and node (a lobby's entries span nodes).
   *
   * @maxItems 1000
   */
  remove: LivePresenceKey[];
}
export interface LivePresenceKey {
  actorId: Id;
  node: {
    kind: LiveNodeKind;
    id: Id;
  };
}
/**
 * Room → client: something the client must act on, by code. Phase A's codes: `live_off` (the site turned live off; use REST), `reload` (the editor schema changed), `rejoin` (the join is about to expire), `slow_down` (over a frame limit), `full` (the room or lobby is at its connection cap; poll instead). Phase B's codes are `LiveNotice`'s (`preempted`, `claim_granted`, `slow_down`, `downgraded_to_proposal`, `run_stopped`, `taken_over`, `claim_expired`, and since B4b `save_refused`) with the same fields, so every `LiveNotice` with `schemaVersion`, `kind` and `seq` added is a notice frame. Phase C adds `LiveNotice`'s `field_moved` (`field`, `value` as any JSON, `hash`, `by`) and `merged_live` (`fields`). Phase D (§4), in a body room: `saved` with `version` (a stored checkpoint holds every step of the body up to it, so *Saved* shows once it covers the client's last own step); `save_refused` with `version` (the store refused the checkpoint at that version; the room keeps its document and tries again) and, when the store named them, `blocks`; and `LiveNotice`'s `recovery_saved` (`rev`, `version`). Since #627, a page room tells its people `LiveNotice`'s `proposal_filed` (`proposalId`, `by`) when it files an agent's write as a page proposal or adds it to the run's branch; listeners never hear it. Later phases add codes.
 */
export interface LiveNoticeFrame {
  schemaVersion: SchemaVersion;
  kind: "notice";
  seq?: LiveSeq;
  code: string;
  retryAfterMs?: number;
  claimId?: LiveClaimId;
  /**
   * @minItems 1
   * @maxItems 1000
   */
  blocks?: [LiveBlockId, ...LiveBlockId[]];
  by?: LiveActor;
  reason?: LiveDowngradeReason;
  /**
   * @minItems 1
   * @maxItems 50
   */
  holders?: [LiveActor, ...LiveActor[]];
  runId?: LiveRunId;
  /**
   * @minItems 1
   * @maxItems 1000
   */
  seqs?: [number, ...number[]];
  dropped?: boolean;
  field?: LiveFieldPath;
  value?: unknown;
  hash?: LiveValueHash;
  /**
   * @minItems 1
   * @maxItems 100
   */
  fields?: [LiveFieldPath, ...LiveFieldPath[]];
  version?: LiveBodyVersion;
  rev?: Revision;
  proposalId?: Id;
}
/**
 * Room → client: an RFC-0020 build event (AG-UI `STATE_SNAPSHOT`, `STATE_DELTA`, `CUSTOM`) for the page's Build view, wrapped unchanged.
 */
export interface LiveBuildFrame {
  schemaVersion: SchemaVersion;
  kind: "build";
  seq?: LiveSeq;
  /**
   * The build event as RFC-0020 defines it; its `type` names the event.
   */
  event: {
    [k: string]: unknown | undefined;
  };
}
/**
 * Client → room (phase B): claim part of the node (§6). Overlap is checked now; the answer is a `claimDelta` with the claim, or `rejected` (`claim_conflict`, with the holders). The room fills the actor, the expiry and the fence.
 */
export interface LiveClaimFrame {
  schemaVersion: SchemaVersion;
  kind: "claim";
  /**
   * @minItems 1
   * @maxItems 50
   */
  scope: [LiveLocator, ...LiveLocator[]];
  intent: LiveIntent;
  mode: "soft" | "exclusive";
  /**
   * How long the claim lives without activity, at most 15 minutes.
   */
  ttlSec: number;
}
/**
 * Client → room (phase B): end one's own claim.
 */
export interface LiveReleaseFrame {
  schemaVersion: SchemaVersion;
  kind: "release";
  claimId: LiveClaimId;
}
/**
 * Client → room (phase B): an editor or above takes over someone else's claim (§6). The holder's unflushed work is checkpointed first and its principal is told.
 */
export interface LiveTakeoverFrame {
  schemaVersion: SchemaVersion;
  kind: "takeover";
  claimId: LiveClaimId;
}
/**
 * Client → room (phase B): Stop an agent run (§6), for the run's principal and editors and above. The run's claims end and its further writes are refused with `run_stopped`.
 */
export interface LiveStopFrame {
  schemaVersion: SchemaVersion;
  kind: "stop";
  runId: LiveRunId;
}
/**
 * Client → room (phase C, §4): set one field (title, summary, SEO, a typed field) to `value` (any JSON; `null` clears it), last writer wins. `baseHash` is the hash of the value the client last saw; when it is stale and someone else changed the field in the last 5 seconds, nothing is set and the room answers `notice {code: "field_moved"}` with the current value. The room checks the value (RFC-0041), broadcasts it in a `fieldDelta` and commits it at the next checkpoint.
 */
export interface LiveFieldSetFrame {
  schemaVersion: SchemaVersion;
  kind: "fieldSet";
  field: LiveFieldPath;
  value: unknown;
  baseHash: LiveValueHash;
}
/**
 * Client → room (phase C, §4): RFC 6902 operations on a page draft, as `patch_draft` takes them, run through its pipeline (policy, repair, validate) against the room's draft. `rev` is the draft the client based them on. The room answers a `batchId` it has seen with the answer it gave (§9). Committed ops come back to everyone as `pagePatched`; refused ones as `rejected` with the pointer.
 */
export interface LivePatchFrame {
  schemaVersion: SchemaVersion;
  kind: "patch";
  rev: Revision;
  /**
   * @minItems 1
   * @maxItems 500
   */
  ops: [LivePatchOp, ...LivePatchOp[]];
  clientId: LiveClientId;
  batchId: LiveBatchId;
}
export interface LivePatchAdd {
  op: "add";
  path: LivePointer;
  value: unknown;
}
export interface LivePatchRemove {
  op: "remove";
  path: LivePointer;
}
export interface LivePatchReplace {
  op: "replace";
  path: LivePointer;
  value: unknown;
}
export interface LivePatchMove {
  op: "move";
  from: LivePointer;
  path: LivePointer;
}
export interface LivePatchCopy {
  op: "copy";
  from: LivePointer;
  path: LivePointer;
}
export interface LivePatchTest {
  op: "test";
  path: LivePointer;
  value: unknown;
}
/**
 * Client → room (phase D, §4): a batch of ProseMirror steps on the body, made on the body at `version`. One batch is in flight per client; the room rebases a stale batch itself, commits the prefix that maps and passes its checks, and answers with `accepted` (the batch as committed), or `rejected {code: "resync"}`. A `batchId` it has answered gets the same answer again (§9). At most 1,000 steps, and the frame at most 256 KiB (§10), measured before it is read: a client with more sends the rest in its next batch.
 */
export interface LiveStepsFrame {
  schemaVersion: SchemaVersion;
  kind: "steps";
  version: LiveBodyVersion;
  /**
   * @minItems 1
   * @maxItems 1000
   */
  steps: [LiveBodyStep, ...LiveBodyStep[]];
  clientId: LiveClientId;
  batchId: LiveBatchId;
}
export interface LiveBodyReplaceStep {
  stepType: "replace";
  from: number;
  to: number;
  slice?: LiveBodySlice;
  structure?: boolean;
}
/**
 * The content a replace step inserts (`Slice.toJSON()`): nodes, and how deep the slice is open at each end. ProseMirror leaves an empty slice out of the step.
 */
export interface LiveBodySlice {
  /**
   * @maxItems 10000
   */
  content: LiveBodyNode[];
  openStart?: number;
  openEnd?: number;
}
export interface LiveBodyReplaceAroundStep {
  stepType: "replaceAround";
  from: number;
  to: number;
  gapFrom: number;
  gapTo: number;
  insert: number;
  slice?: LiveBodySlice;
  structure?: boolean;
}
export interface LiveBodyAddMarkStep {
  stepType: "addMark";
  mark: LiveBodyMark;
  from: number;
  to: number;
}
export interface LiveBodyRemoveMarkStep {
  stepType: "removeMark";
  mark: LiveBodyMark;
  from: number;
  to: number;
}
export interface LiveBodyAddNodeMarkStep {
  stepType: "addNodeMark";
  pos: number;
  mark: LiveBodyMark;
}
export interface LiveBodyRemoveNodeMarkStep {
  stepType: "removeNodeMark";
  pos: number;
  mark: LiveBodyMark;
}
export interface LiveBodyAttrStep {
  stepType: "attr";
  pos: number;
  attr: string;
  value: unknown;
}
export interface LiveBodyDocAttrStep {
  stepType: "docAttr";
  attr: string;
  value: unknown;
}
/**
 * Room → client (phase B): claims made or changed, and claims that ended, by id.
 */
export interface LiveClaimDeltaFrame {
  schemaVersion: SchemaVersion;
  kind: "claimDelta";
  seq: LiveSeq;
  /**
   * @maxItems 1000
   */
  upsert: LiveClaim[];
  /**
   * @maxItems 1000
   */
  remove: LiveClaimId[];
}
/**
 * Room → client (phase B): work items posted or changed, and items removed, by id (§6a.5).
 */
export interface LiveWorkDeltaFrame {
  schemaVersion: SchemaVersion;
  kind: "workDelta";
  seq: LiveSeq;
  /**
   * @maxItems 200
   */
  upsert: LiveWorkItem[];
  /**
   * @maxItems 200
   */
  remove: LiveWorkItemId[];
}
/**
 * Room → listening agent (phase B, §6a.6): every second, what changed outside its subscribed scopes: the blocks changed since the last digest and how many are present.
 */
export interface LiveDigestFrame {
  schemaVersion: SchemaVersion;
  kind: "digest";
  seq: LiveSeq;
  /**
   * @maxItems 1000
   */
  changedBlocks: LiveBlockId[];
  presenceCounts: {
    people: number;
    agents: number;
  };
}
/**
 * Room → client (phase B): the client's last operation was refused, by code (`claimed`, `claim_conflict`, `run_stopped`, …), with what it concerned in `issues`. `batchId` names the `patch` or `steps` batch it answers. `resync` (phases C and D): the room cannot take the batch where it stands; nothing of it was applied. For a body batch the issue's code says why: `ahead` (the room does not know `version`), `too_old` (`version` is past its rebase window) or `invalid` (a step does not fit the body's schema). The client sends `hello {bodyVersion}` and resends what it still holds.
 */
export interface LiveRejectedFrame {
  schemaVersion: SchemaVersion;
  kind: "rejected";
  seq: LiveSeq;
  code: LiveCode;
  /**
   * @maxItems 100
   */
  issues: LiveIssue[];
  batchId?: LiveBatchId;
}
/**
 * One thing a `rejected` frame concerns: a block, a JSON Pointer, a field or a claim, and for a conflict the actors holding it.
 */
export interface LiveIssue {
  code: LiveCode;
  block?: LiveBlockId;
  /**
   * A JSON Pointer inside a section or surface.
   */
  pointer?: string;
  field?: string;
  claimId?: LiveClaimId;
  /**
   * @maxItems 50
   */
  holders?: LiveActor[];
}
/**
 * Room → client (phase C, §4): fields set, each with its new value, the value's hash, who set it and when. Batched every 50 ms; a field set twice in a batch appears once, with its last value.
 */
export interface LiveFieldDeltaFrame {
  schemaVersion: SchemaVersion;
  kind: "fieldDelta";
  seq: LiveSeq;
  /**
   * @minItems 1
   * @maxItems 100
   */
  fields: [LiveFieldChange, ...LiveFieldChange[]];
}
/**
 * RFC-0058 §4: a field's new value in a `fieldDelta` (any JSON; `null` when it was cleared), its hash (the next `fieldSet`'s `baseHash`), who set it and when.
 */
export interface LiveFieldChange {
  field: LiveFieldPath;
  value: unknown;
  hash: LiveValueHash;
  actor: LiveActor;
  at: Timestamp;
}
/**
 * Room → client (phase C, §4): a page patch the room committed, as applied after repairs, and the draft's `rev` it made. `clientId` and `batchId` name the `patch` frame it answers; a patch from an agent's `patch_draft` has none.
 */
export interface LivePagePatchedFrame {
  schemaVersion: SchemaVersion;
  kind: "pagePatched";
  seq: LiveSeq;
  rev: Revision;
  /**
   * @minItems 1
   * @maxItems 500
   */
  ops: [LivePatchOp, ...LivePatchOp[]];
  actor: LiveActor;
  clientId?: LiveClientId;
  batchId?: LiveBatchId;
}
/**
 * Room → client (phase C, §5): a write that did not go through the room (a REST save, an import, `cloudhal push`, a field operation) committed `rev`. `changed` locates what it changed; the room has taken it into its document, and steps or a `fieldDelta` attributed to `actor` follow.
 */
export interface LiveChangedFrame {
  schemaVersion: SchemaVersion;
  kind: "changed";
  seq: LiveSeq;
  rev: Revision;
  /**
   * @minItems 1
   * @maxItems 1000
   */
  changed: [LiveLocator, ...LiveLocator[]];
  actor: LiveActor;
  via: LiveWriteVia;
}
/**
 * Room → the client that sent a `steps` batch (phase D, §4): the batch as committed. `steps` start at `version` (they take the body to `version` plus their count) and are the batch rebased over what others committed since it was made; the client drops its own steps and takes these in their place, so nothing is applied twice. `refused` steps at the end of the batch were not committed (each step depends on the ones before it), for `code`: `unmappable` (they no longer apply), `schema` or `profile` (a step would break the body's schema or RFC-0014's profile), `too_large` (it would grow the body past its limits), or the code of the room's policy under the sender (`refused` when it gives none). A batch refused whole has no `steps`. Everyone else gets the steps as `bodySteps`.
 */
export interface LiveAcceptedFrame {
  schemaVersion: SchemaVersion;
  kind: "accepted";
  seq: LiveSeq;
  version: LiveBodyVersion;
  clientId: LiveClientId;
  batchId: LiveBatchId;
  /**
   * @maxItems 1000
   */
  steps: LiveBodyStep[];
  /**
   * How many steps at the end of the batch were refused; absent or 0 when none were.
   */
  refused?: number;
  code?: LiveCode;
}
/**
 * Room → client (phase D, §4): steps others committed to the body, starting at `version`, by `actor`: a person's batch (with its `clientId` and `batchId`), an agent's `edit_body` as minimal-range steps, or a write from outside the room (§5, after a `changed`). A client whose version is not `version` has missed steps and sends `hello {bodyVersion}`.
 */
export interface LiveBodyStepsFrame {
  schemaVersion: SchemaVersion;
  kind: "bodySteps";
  seq: LiveSeq;
  version: LiveBodyVersion;
  /**
   * @minItems 1
   * @maxItems 1000
   */
  steps: [LiveBodyStep, ...LiveBodyStep[]];
  actor: LiveActor;
  clientId?: LiveClientId;
  batchId?: LiveBatchId;
}
/**
 * RFC-0058 §6, §6a: something about a node an agent or a client must act on, by `code`. MCP replies on a live node carry these in `structuredContent.notices[]`; a room sends the same fields in a `notice` frame. Filled by the server only, never agent-written prose.
 */
export type LiveNotice =
  | LivePreemptedNotice
  | LiveClaimGrantedNotice
  | LiveSlowDownNotice
  | LiveDowngradedNotice
  | LiveRunStoppedNotice
  | LiveTakenOverNotice
  | LiveClaimExpiredNotice
  | LiveSaveRefusedNotice
  | LiveFieldMovedNotice
  | LiveMergedLiveNotice
  | LiveRecoverySavedNotice
  | LiveProposalFiledNotice;
/**
 * RFC-0058 §6: the notices an MCP reply on a live node carries in `structuredContent.notices[]` (phase B4a).
 *
 * @maxItems 50
 */
export type LiveNotices = LiveNotice[];
/**
 * A person's steps touched blocks inside the agent's claim; that part of the claim ended. Re-read before writing those blocks again.
 */
export interface LivePreemptedNotice {
  code: "preempted";
  claimId: LiveClaimId;
  /**
   * @minItems 1
   * @maxItems 1000
   */
  blocks: [LiveBlockId, ...LiveBlockId[]];
  by: LiveActor;
}
/**
 * A queued claim (`claim_work {wait: true}`) was granted (§6a.4).
 */
export interface LiveClaimGrantedNotice {
  code: "claim_granted";
  claimId: LiveClaimId;
}
/**
 * Over a frame limit or the agent's op budget (§6a.7): wait `retryAfterMs` before the next write. Not an error.
 */
export interface LiveSlowDownNotice {
  code: "slow_down";
  retryAfterMs: number;
}
/**
 * An `apply` became a proposal (§6), for `reason`. `holders` are the people (or the others present) it gave way to.
 */
export interface LiveDowngradedNotice {
  code: "downgraded_to_proposal";
  reason: LiveDowngradeReason;
  /**
   * @minItems 1
   * @maxItems 50
   */
  holders: [LiveActor, ...LiveActor[]];
}
/**
 * Someone pressed Stop on the run (§6): its claims ended and its further writes are refused. What it already applied stays for review.
 */
export interface LiveRunStoppedNotice {
  code: "run_stopped";
  runId: LiveRunId;
  by?: LiveActor;
}
/**
 * An editor or above took over the claim (§6): it ended, and `by` holds its scope now. Sent to the holder and its principal. Re-read before writing that scope again.
 */
export interface LiveTakenOverNotice {
  code: "taken_over";
  claimId: LiveClaimId;
  by: LiveActor;
}
/**
 * The claim expired without activity; a work item it took is `planned` again.
 */
export interface LiveClaimExpiredNotice {
  code: "claim_expired";
  claimId: LiveClaimId;
}
/**
 * RFC-0058 §4, §6a.3: the room could not save some of the agent's ops (`seqs`, their places in the room's log). `dropped`: an outside write changed what they wrote, so they are gone; read the node again and redo them. Otherwise the store refused the checkpoint and the room keeps them and tries again.
 */
export interface LiveSaveRefusedNotice {
  code: "save_refused";
  /**
   * @minItems 1
   * @maxItems 1000
   */
  seqs: [number, ...number[]];
  dropped: boolean;
}
/**
 * RFC-0058 §4: a `fieldSet`'s `baseHash` was stale and `by` changed the field in the last 5 seconds, so nothing was set. `value` (any JSON, `null` when the field has none) and `hash` are the field's current value and its hash; set it again from them.
 */
export interface LiveFieldMovedNotice {
  code: "field_moved";
  field: LiveFieldPath;
  value: unknown;
  hash: LiveValueHash;
  by: LiveActor;
}
/**
 * RFC-0058 §5: a write from outside the room changed `fields` that the room had changed too since its last checkpoint. The room's values won for those fields; the write's other changes were taken. Read the node again to see them.
 */
export interface LiveMergedLiveNotice {
  code: "merged_live";
  /**
   * @minItems 1
   * @maxItems 100
   */
  fields: [LiveFieldPath, ...LiveFieldPath[]];
}
/**
 * RFC-0058 §4: the store refused the room's checkpoints of a body for an hour, so the room wrote its document as revision `rev` without validation (a recovery revision), holding every step up to `version`. Nothing was dropped; an editor fixes what validation refuses, or rolls back to an earlier snapshot.
 */
export interface LiveRecoverySavedNotice {
  code: "recovery_saved";
  rev: Revision;
  version: LiveBodyVersion;
}
/**
 * RFC-0058 §6 (#627): the room filed `by`'s write to its page as page proposal `proposalId`, or added it to the run's branch there. Sent to the people in the room, so their list of the page's proposals is asked again; agents hear `downgraded_to_proposal` in their reply instead.
 */
export interface LiveProposalFiledNotice {
  code: "proposal_filed";
  proposalId: Id;
  by: LiveActor;
}
/**
 * How a write reached the server, as the server saw it (RFC-0061): a person's session, the REST API with a key, an MCP client, a scheduled run, or the deployment token. Never client-supplied.
 */
export type AuditChannel = "studio" | "rest" | "mcp" | "schedule" | "cli";
