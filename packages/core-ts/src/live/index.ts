/**
 * `@cloudhal/core-ts/live`: RFC-0058 phase A's room core without a runtime. Presence for one
 * document's room, agents' presence derived from their tool calls, grouping by run, and the
 * site lobby's roll-up. Phase B adds the claim book, the work plan, buckets and the landing
 * decision (§6, §6a), and B4a the op log and the checkpoint clock of room-sequenced writes (§6a.3).
 * Phase C2 adds live fields (`FieldRegister`, §4–§5) and sequenced page patches (`PageSequencer`,
 * §4). Phase D3b adds the store's recovery revision (`writeRecoveryRevision`, §4), for the live
 * room alone. Worker-safe; every clock is injected. The Durable Objects and the Node
 * rooms add sockets, storage and alarms around it.
 */

export {
  type RecoveryWriteOptions,
  type RecoveryWriter,
  writeRecoveryRevision,
} from "../store/recovery-write.ts";
export {
  EDITOR_SCHEMA_FINGERPRINT,
  FRAME_STRIKES,
  FrameRate,
  type FrameVerdict,
  JOIN_TOKEN_TTL_MS,
  JOIN_TTL_MS,
  joinDue,
  joinWake,
  REJOIN_NOTICE_MS,
  ReplayCache,
} from "./admission.ts";
export {
  type AdmitResult,
  Buckets,
  type BucketsOptions,
  type Rate,
  runKey,
  type SpendResult,
} from "./buckets.ts";
export {
  type CheckpointReason,
  type CheckpointState,
  checkpointDue,
  checkpointWake,
  seededIds,
} from "./checkpoint.ts";
export type { WaitingClaim } from "./claim-queue.ts";
export {
  type ClaimProblem,
  exclusiveProblem,
  isEditorOrAbove,
  isLiveRole,
  type LiveRole,
  roleOfActor,
  scopeProblem,
  shapeProblem,
  takeoverProblem,
  validTtl,
} from "./claim-rules.ts";
export type {
  ClaimBookOptions,
  ClaimEndReason,
  ClaimEvent,
  ClaimRequest,
  ClaimResult,
  ExclusiveCheck,
  RenewResult,
  SavedClaims,
  TakeoverResult,
} from "./claim-types.ts";
export { ClaimBook } from "./claims.ts";
export { ACTOR_COLORS, actorColor } from "./color.ts";
export {
  Coordination,
  type CoordinationFlush,
  type CoordinationOptions,
  type FrameContext,
  type FrameSender,
  MAILBOX_KEEP_MS,
  MAILBOX_PER_ACTOR,
  STOPPED_KEEP_MS,
} from "./coordination.ts";
export { CANDIDATES_MAX, parseCoordRequest } from "./coordination-parse.ts";
export {
  type ClaimFence,
  type ClaimView,
  type CoordAnswer,
  type CoordCaller,
  type CoordOp,
  type CoordProblem,
  type CoordRequest,
  type CoordResult,
  type CoordTouch,
  type RoomState,
  runTree,
  type SavedCoordination,
} from "./coordination-types.ts";
export { DeltaQueue, keyOf, presenceKey } from "./deltas.ts";
export { type EntryState, entryState, nextChange, presenceOf, type RoomEntry } from "./entry.ts";
export { changedParts, touchesUnflushed } from "./external-parts.ts";
export { FairQueue, type Lane } from "./fair-queue.ts";
export {
  type ExternalMerge,
  FieldRegister,
  type FieldRegisterOptions,
  type FieldSetAllResult,
  type FieldSetInput,
  type FieldSetResult,
  type FieldWrite,
  type LiveFieldState,
} from "./field-register.ts";
export {
  type FieldRefusal,
  type FieldRules,
  fieldRefusal,
  type LiveFieldNode,
  type LiveFieldValues,
  liveFieldsOf,
  valueHash,
  withLiveFields,
} from "./field-values.ts";
export {
  type FrameProblem,
  isEditFrame,
  type LiveClaimClientFrame,
  type LiveClientFrame,
  type LiveEditClientFrame,
  type LivePresenceClientFrame,
  type ParsedFrame,
  parseClientFrame,
} from "./frames.ts";
export {
  isRestructure,
  type Landing,
  type LandingInput,
  landWrite,
  type PageChange,
} from "./landing.ts";
export {
  type Admission,
  LandingDesk,
  type LandingRoute,
  type PlannedWrite,
  routeOf,
  type WriteKind,
} from "./landing-desk.ts";
export { RunTally, TALLY_KEYS } from "./landing-tally.ts";
export * from "./limits.ts";
export { type ListenedNode, listenedFrames, viaOf } from "./listener-changes.ts";
export {
  changedBlocksOf,
  type ListenerSpec,
  ListenerView,
  listenerBatch,
  listenerWelcome,
  type PresenceCounts,
  presenceCounts,
  RoomListeners,
} from "./listeners.ts";
export { type LobbyOptions, LobbyRollup } from "./lobby.ts";
export type {
  AddressedNotice,
  LiveClaimExpiredNotice,
  LiveClaimGrantedNotice,
  LiveDowngradedNotice,
  LiveFieldMovedNotice,
  LiveMergedLiveNotice,
  LiveNotice,
  LivePreemptedNotice,
  LiveRunStoppedNotice,
  LiveSaveRefusedNotice,
  LiveSlowDownNotice,
  LiveTakenOverNotice,
} from "./notices.ts";
export { type NonEmpty, nonEmpty, noticeFrame, rejectedFrame } from "./notices.ts";
export { OpLog } from "./op-log.ts";
export { isOwnGrant, type LiveOwnGrant, ownGrantOf } from "./own-grant.ts";
export { pageChangeOf, type SectionChanges, sectionChanges } from "./page-change.ts";
export { type PageDiff, pageDiff } from "./page-diff.ts";
export { mapPointer, type RebaseConflict, rebaseOps } from "./page-rebase.ts";
export {
  type PageApplyResult,
  type PageCommit,
  type PagePatchInput,
  type PagePlanResult,
  type PageRefusal,
  PageSequencer,
  type PageSequencerOptions,
  pagePatchedFrame,
} from "./page-sequencer.ts";
export {
  type PageShape,
  type StructureChanges,
  shapeOf,
  structureChanges,
} from "./page-shape.ts";
export {
  type FlushResult,
  PresenceRoom,
  type PresenceRoomOptions,
  type ReceiveResult,
  type RoomProblem,
} from "./presence-room.ts";
export { type BlockPlaces, PresenceViews, type ViewerState } from "./presence-views.ts";
export { type NodeRollup, nodeLevel, RollupSchedule } from "./rollup.ts";
export { applyInRoom, receiveInRoom, stopInRoom } from "./room-coordination.ts";
export { groupByRun, groupSize, type LiveRun, type PresenceGroups, type RunGroup } from "./runs.ts";
export type { RestoredConn, SavedEntry, SavedRoom } from "./saved.ts";
export {
  blockLocator,
  blocksOf,
  fieldOf,
  isBlockSized,
  isNodeLevel,
  nearestFree,
  overlaps,
  pointersOverlap,
  scopeOf,
  scopesOverlap,
} from "./scopes.ts";
export {
  isLiveActor,
  type JoinClaims,
  type LiveAccess,
  type LivePurpose,
  liveId,
  liveKey,
  lobbyKey,
  mintJoin,
  readJoin,
  roomKey,
  SIGNED_ACTOR_TTL_MS,
  type SignedActor,
  signActor,
  verifyActor,
} from "./signing.ts";
export { activityOfTool, isToolName, stepOf, type ToolCall } from "./steps.ts";
export {
  type PlanItemInput,
  type PlanResult,
  type SavedWork,
  type TakeRequest,
  type UpdateResult,
  type WorkChange,
  WorkPlan,
  type WorkPlanOptions,
  type WorkProblem,
} from "./work-plan.ts";
export { parseRoomWrite } from "./write-parse.ts";
export {
  BODY_STEPS_OP,
  FIELD_SET_OP,
  isRoomWriteTool,
  type LoggedOp,
  type LoggedTool,
  type OpLogMeta,
  PAGE_PATCH_OP,
  ROOM_WRITE_TOOLS,
  type RoomWriteAnswer,
  type RoomWriteError,
  type RoomWriteRequest,
  type RoomWriter,
  type RoomWriteTool,
} from "./write-types.ts";
