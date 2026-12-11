/**
 * `@cloudhal/mcp-server/live-room`: the part of RFC-0058 §6a.3's room-sequenced writes that runs
 * inside a runtime's room (the `WorkspaceRoom` Durable Object, Node's in-process rooms): the op
 * log with its checkpoints (`RoomWrites`), the order of a write's checks (`writeInRoom`), and
 * people's live fields (§4, phase C4a: `fieldSetInRoom`, the batch's `fieldFrames`, a joining
 * tab's `unsavedFrames`) and pages (§4, phase C4b: `patchInRoom`, the batch's `pageFrames`, a
 * joining tab's `unsavedPageFrames`, and a whole-page save's request and answer), and writes
 * that did not go through the room (§5, phase C5: `externalInRoom`, `yieldTo`, `changedFrames`),
 * and live bodies (§4, phase D3: `stepsInRoom`, `readyBody`, the batch's `bodyFrames` and a
 * `welcome`'s `bodyHello`), the batch's `roomFrames` (all of the above, then #627's
 * `proposalFrames`: page proposals the room filed, told to its people), and the own checks of
 * people whose edit access rests on the article being theirs (#619: `ownRefusal`,
 * `ownClaimRefusal`, `isOwnRefusal`).
 */
export { landingOf, type RoomSide, writeInRoom } from "./live-room-apply.ts";
export { proposalFrames, type RoomFrame, roomFrames } from "./live-room-batch.ts";
export { ROOM_LIVE_ACTOR } from "./live-room-body.ts";
export type { NumberedBodyFrame } from "./live-room-body-frames.ts";
export {
  type LiveBodyBlock,
  type LiveBodyRead,
  parseLiveBodyRead,
} from "./live-room-body-read.ts";
export {
  type Changed,
  changedFrames,
  type ExternalAnswer,
  type ExternalChange,
  externalInRoom,
  listenedNode,
  liveActorOf,
  nodeChangedFrame,
  parseExternal,
  parseYield,
  type YieldAnswer,
  type YieldRequest,
} from "./live-room-external.ts";
export {
  type FieldSender,
  type FieldSetReply,
  fieldFrames,
  fieldSetInRoom,
  takesFieldSets,
  unsavedFrames,
} from "./live-room-field-set.ts";
export { isOwnRefusal, ownClaimRefusal, ownRefusal } from "./live-room-own.ts";
export {
  type PatchReply,
  pageFrames,
  patchInRoom,
  unsavedPageFrames,
} from "./live-room-patch.ts";
export {
  type PageSaveAnswer,
  type PageSaveRefusal,
  type PageSaveRequest,
  parsePageSave,
} from "./live-room-save.ts";
export {
  bodyFrameReaches,
  bodyFrames,
  bodyHello,
  readyBody,
  type StepsReply,
  type StepsSender,
  stepsInRoom,
  takesSteps,
} from "./live-room-steps.ts";
export { RoomWrites } from "./live-room-writes.ts";
export {
  type FieldSetAnswer,
  type FieldSetRequest,
  type KeptBody,
  NO_STORAGE,
  type OpLogStorage,
  type RoomWritesOptions,
} from "./live-room-writes-options.ts";
