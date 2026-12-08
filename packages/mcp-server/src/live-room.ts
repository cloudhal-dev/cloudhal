/**
 * `@cloudhal/mcp-server/live-room`: the part of RFC-0058 §6a.3's room-sequenced writes that runs
 * inside a runtime's room (the `WorkspaceRoom` Durable Object, Node's in-process rooms): the op
 * log with its checkpoints (`RoomWrites`), the order of a write's checks (`writeInRoom`), and
 * people's live fields (§4, phase C4a: `fieldSetInRoom`, the batch's `fieldFrames`, a joining
 * tab's `unsavedFrames`).
 */
export { landingOf, type RoomSide, writeInRoom } from "./live-room-apply.ts";
export {
  type FieldSender,
  type FieldSetReply,
  fieldFrames,
  fieldSetInRoom,
  takesFieldSets,
  unsavedFrames,
} from "./live-room-field-set.ts";
export {
  type FieldSetAnswer,
  type FieldSetRequest,
  NO_STORAGE,
  type OpLogStorage,
  RoomWrites,
  type RoomWritesOptions,
} from "./live-room-writes.ts";
