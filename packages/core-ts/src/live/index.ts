/**
 * `@cloudhal/core-ts/live`: RFC-0058 phase A's room core without a runtime. Presence for one
 * document's room, agents' presence derived from their tool calls, grouping by run, and the
 * site lobby's roll-up. Worker-safe; every clock is injected. The Durable Objects and the Node
 * rooms add sockets, storage and alarms around it.
 */
export { ACTOR_COLORS, actorColor } from "./color.ts";
export { DeltaQueue, keyOf, presenceKey } from "./deltas.ts";
export { type EntryState, entryState, nextChange, presenceOf, type RoomEntry } from "./entry.ts";
export {
  type FrameProblem,
  type LiveClientFrame,
  type ParsedFrame,
  parseClientFrame,
} from "./frames.ts";
export * from "./limits.ts";
export { type LobbyOptions, LobbyRollup } from "./lobby.ts";
export {
  type FlushResult,
  PresenceRoom,
  type PresenceRoomOptions,
  type ReceiveResult,
  type RoomProblem,
} from "./presence-room.ts";
export { type NodeRollup, nodeLevel, RollupSchedule } from "./rollup.ts";
export { groupByRun, groupSize, type LiveRun, type PresenceGroups, type RunGroup } from "./runs.ts";
export type { RestoredConn, SavedEntry, SavedRoom } from "./saved.ts";
export { activityOfTool, isToolName, stepOf, type ToolCall } from "./steps.ts";
