/**
 * RFC-0058 §6a.3's room-sequenced writes in a Node room (`MemoryLiveRooms`): the room's
 * `RoomWrites` with a `setTimeout` clock.
 *
 * Durability is `commit`: every 250 ms flush is a checkpoint, and a call is answered once its op
 * is in the store (`pending: false`). On Node the room and the store share one process and one
 * SQLite file, so the only storage that outlives the process is the store itself; a second op log
 * on disk would add a migration and a second write per batch for no write it could save that the
 * store does not. Ops not yet committed when the process stops were never answered, so no
 * acknowledged write is lost. The batching is the same: many agents' ops, one CAS per flush.
 *
 * Phase C4a: people's `fieldSet` frames go through the same log (`fieldSetInRoom`). With `commit`
 * a field change is durable once it is in the store, so its `fieldDelta` goes out with the room's
 * first batch after the commit (`frames`): a stopped process never showed a set it lost.
 */

import type { LiveFieldSetFrame, LiveFrame } from "@cloudhal/core-contracts";
import type { SiteGraphStoreOptions } from "@cloudhal/core-ts";
import type {
  Coordination,
  LiveNotice,
  PresenceRoom,
  RoomWriteAnswer,
  RoomWriteRequest,
} from "@cloudhal/core-ts/live";
import {
  type FieldSender,
  type FieldSetReply,
  fieldFrames,
  fieldSetInRoom,
  NO_STORAGE,
  RoomWrites,
  unsavedFrames,
  writeInRoom,
} from "@cloudhal/mcp-server/live-room";
import type { LiveRoomRef } from "./hub.ts";
import { Wakeup } from "./memory-conns.ts";

export interface MemoryWritesInput {
  ref: LiveRoomRef;
  store: SiteGraphStoreOptions;
  now: () => number;
  /** After every tick: the room checks whether it may go. */
  ticked: () => void;
  log?: ((line: string) => void) | undefined;
  /** `save_refused` (B4b) for the op's actor, through the room's coordination. */
  notify?: (actorId: string, notice: LiveNotice) => void;
  /** Field frames wait (C4a): the room sends its next batch soon. */
  fieldsReady?: () => void;
}

export class MemoryRoomWrites {
  readonly writes: RoomWrites;
  readonly #wakeup: Wakeup;
  readonly #ref: LiveRoomRef;

  constructor(input: MemoryWritesInput) {
    this.#ref = input.ref;
    this.#wakeup = new Wakeup(() => {
      void this.writes.tick().then(input.ticked);
    }, input.now);
    this.writes = new RoomWrites({
      siteId: input.ref.siteId,
      node: { kind: input.ref.kind, id: input.ref.nodeId },
      store: input.store,
      storage: NO_STORAGE,
      durability: "commit",
      now: input.now,
      wake: (at) => this.#wakeup.at(at),
      ...(input.log ? { log: input.log } : {}),
      ...(input.notify ? { notify: input.notify } : {}),
      ...(input.fieldsReady ? { fieldsReady: input.fieldsReady } : {}),
    });
  }

  /** One write through the room's checks (`writeInRoom`). */
  write(
    room: PresenceRoom,
    coord: Coordination,
    request: RoomWriteRequest,
  ): Promise<RoomWriteAnswer> {
    return writeInRoom({ room, coord, writes: this.writes, at: this.#at() }, request);
  }

  #at() {
    return { siteId: this.#ref.siteId, node: { kind: this.#ref.kind, id: this.#ref.nodeId } };
  }

  /** A person's `fieldSet` (C4a); the reply is the sender's alone. */
  fieldSet(
    room: PresenceRoom,
    coord: Coordination,
    sender: FieldSender,
    frame: LiveFieldSetFrame,
  ): Promise<FieldSetReply | undefined> {
    return fieldSetInRoom({ room, coord, writes: this.writes, at: this.#at() }, sender, frame);
  }

  /** The batch's field frames: changes now in the store, then the fields saved. */
  frames(nextSeq: () => number): LiveFrame[] {
    return fieldFrames(this.writes, nextSeq);
  }

  /** A joining tab's unsaved field values, after its `welcome`. */
  unsaved(nextSeq: () => number): LiveFrame[] {
    return unsavedFrames(this.writes, nextSeq);
  }

  /** True when the room may go: no op waiting, no open segment. */
  get idle(): boolean {
    return this.writes.idle;
  }

  stop(): void {
    this.#wakeup.stop();
  }
}
