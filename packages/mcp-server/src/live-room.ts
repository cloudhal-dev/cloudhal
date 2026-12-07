/**
 * `@cloudhal/mcp-server/live-room`: the part of RFC-0058 §6a.3's room-sequenced writes that runs
 * inside a runtime's room (the `WorkspaceRoom` Durable Object, Node's in-process rooms): the op
 * log with its checkpoints (`RoomWrites`) and the order of a write's checks (`writeInRoom`).
 */
export { landingOf, type RoomSide, writeInRoom } from "./live-room-apply.ts";
export {
  NO_STORAGE,
  type OpLogStorage,
  RoomWrites,
  type RoomWritesOptions,
} from "./live-room-writes.ts";
