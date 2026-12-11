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
 *
 * Phase C4b: people's `patch` frames go to the page's sequencer the same way (`patchInRoom`), and
 * their `pagePatched` goes out once in the store; a whole-page REST save is sequenced as a patch
 * (`save`).
 *
 * Phase C5: writes that did not go through the room are folded in (`external`) after the store
 * asked it first (`yieldTo`); their `changed` frames go out first in the next batch.
 *
 * #627: a page proposal the room filed for an agent goes out to its people as
 * `notice {code: "proposal_filed"}` in the next batch (`frames`); listeners never hear it.
 *
 * Phase D3: in an entry's room at `bodies`, people's `steps` go to the room's body (`steps`): the
 * sender's `accepted` and everyone else's `bodySteps` go out in the next batch without waiting
 * for the store (§9: people never wait for it), and while only body steps wait, checkpoints follow
 * the clock (2 s quiet, 50 steps, 30 s) instead of every flush.
 */

import type {
  LiveFieldSetFrame,
  LiveFrame,
  LiveHelloFrame,
  LivePatchFrame,
  LiveStepsFrame,
  LiveWelcomeBody,
} from "@cloudhal/core-contracts";
import type { SiteGraphStoreOptions } from "@cloudhal/core-ts";
import type {
  Coordination,
  LiveNotice,
  PresenceRoom,
  RoomWriteAnswer,
  RoomWriteRequest,
} from "@cloudhal/core-ts/live";
import {
  bodyFrames,
  bodyHello,
  type ExternalAnswer,
  type ExternalChange,
  externalInRoom,
  type FieldSender,
  type FieldSetReply,
  fieldSetInRoom,
  listenedNode,
  NO_STORAGE,
  type NumberedBodyFrame,
  type PageSaveAnswer,
  type PageSaveRequest,
  type PatchReply,
  patchInRoom,
  RoomWrites,
  readyBody,
  roomFrames,
  type StepsReply,
  type StepsSender,
  stepsInRoom,
  takesSteps,
  unsavedFrames,
  unsavedPageFrames,
  writeInRoom,
  type YieldAnswer,
  type YieldRequest,
} from "@cloudhal/mcp-server/live-room";
import type { LiveRoomRef } from "./hub.ts";
import { type MemoryConn, Wakeup } from "./memory-conns.ts";

/** A connection as the sender of body steps (D3), field sets and patches; its own grant (#619). */
export const stepsSender = (conn: MemoryConn, connId: string): StepsSender => ({
  actor: conn.actor,
  connId,
  access: conn.access,
  coordination: conn.coordination,
  formsWrite: conn.formsWrite,
  bodies: conn.bodies,
  own: conn.own,
});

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

  /** A person's page `patch` (C4b); the reply is the sender's alone. */
  patch(
    room: PresenceRoom,
    coord: Coordination,
    sender: FieldSender & { formsWrite: boolean },
    frame: LivePatchFrame,
  ): Promise<PatchReply | undefined> {
    return patchInRoom({ room, coord, writes: this.writes, at: this.#at() }, sender, frame);
  }

  /** A person's body `steps` (D3); the reply is the sender's alone, `accepted` goes in a batch. */
  steps(
    room: PresenceRoom,
    coord: Coordination,
    sender: StepsSender,
    frame: LiveStepsFrame,
  ): Promise<StepsReply | undefined> {
    return stepsInRoom({ room, coord, writes: this.writes, at: this.#at() }, sender, frame);
  }

  /** An editor joined an entry's room (D3): its body is loaded and made live when it can be. */
  readyBody(sender: StepsSender): Promise<boolean> {
    return readyBody(this.writes, sender);
  }

  /**
   * A `hello` in an entry's room at `bodies` (D3): the `welcome`'s `body` and the `bodySteps`
   * that follow it; an editor's body is loaded first.
   */
  async hello(
    hello: LiveHelloFrame,
    sender: StepsSender,
    nextSeq: () => number,
  ): Promise<{ body?: LiveWelcomeBody; frames: LiveFrame[] }> {
    if (!this.writes.body.live && takesSteps(sender)) await readyBody(this.writes, sender);
    return bodyHello(this.writes, hello, nextSeq);
  }

  /** The batch's body frames, numbered, each with who gets it (D3). */
  bodyFrames(nextSeq: () => number): NumberedBodyFrame[] {
    return bodyFrames(this.writes, nextSeq);
  }

  /** A person's whole-page save while the room is live (C4b). */
  save(request: PageSaveRequest): Promise<PageSaveAnswer> {
    return this.writes.pages.save(request);
  }

  /** C5: an outside write committed (`present`: people or listeners are in the room). */
  external(change: ExternalChange, present: boolean): Promise<ExternalAnswer> {
    return externalInRoom({ writes: this.writes, at: this.#at(), present, change });
  }

  /** C5: an outside write about to commit; the room checkpoints first when it must. */
  yieldTo(request: YieldRequest): Promise<YieldAnswer> {
    return this.writes.external.yieldTo(request);
  }

  /** The room's node and stored `rev`, for its listeners' summaries. */
  listened() {
    return listenedNode(this.writes, this.#at());
  }

  /**
   * The batch's frames: outside writes' `changed`, field changes now in the store, the fields
   * saved, page commits, then the page proposals the room filed (#627).
   */
  frames(nextSeq: () => number): LiveFrame[] {
    return roomFrames(this.writes, nextSeq);
  }

  /** A joining tab's unsaved field values and draft, after its `welcome`. */
  unsaved(nextSeq: () => number): LiveFrame[] {
    return [...unsavedFrames(this.writes, nextSeq), ...unsavedPageFrames(this.writes, nextSeq)];
  }

  /** True when the room may go: no op waiting, no open segment. */
  get idle(): boolean {
    return this.writes.idle;
  }

  stop(): void {
    this.#wakeup.stop();
  }
}
