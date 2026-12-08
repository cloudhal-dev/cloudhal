/**
 * RFC-0058 §6a.1 in the process (B5, #588): the agents listening to one `MemoryRoom` over MCP
 * `subscriptions/listen`. People's connections still get every batch; a listener gets only its
 * scopes' frames (`listenerBatch`: presence without carets, claims and work items in scope, its
 * own notices) plus a `digest` at most once a second for the rest. A room keeps at most
 * `ROOM_LISTENER_CAP` listeners; past it `open` answers `full`.
 */
import type { LiveFrame, LiveLocator } from "@cloudhal/core-contracts";
import {
  type Coordination,
  type ListenedNode,
  listenerBatch,
  listenerWelcome,
  type PresenceRoom,
  RoomListeners,
} from "@cloudhal/core-ts/live";
import type { RoomListen, RoomListenRequest } from "@cloudhal/mcp-server/tools";

type Sink = RoomListenRequest["sink"];

export class MemoryListeners {
  readonly #listeners = new RoomListeners();
  readonly #sinks = new Map<string, Sink>();
  readonly #changed: () => void;

  /** `changed`: the room's own wake (a listener left, so the room may be done). */
  constructor(changed: () => void) {
    this.#changed = changed;
  }

  get size(): number {
    return this.#listeners.size;
  }

  /** Adds a listener and sends its scoped `welcome`; `full` past the cap. */
  open(core: PresenceRoom, coord: Coordination, request: RoomListenRequest): RoomListen {
    const id = request.listenerId;
    const view = this.#listeners.add({
      id,
      actorId: request.actor.id,
      scopes: request.scopes,
    });
    if (!view) return { status: "full" };
    this.#sinks.set(id, request.sink);
    this.#send(id, [listenerWelcome(view, core, coord)]);
    return { status: "open", close: () => this.remove(id) };
  }

  remove(id: string): void {
    if (!this.#sinks.delete(id)) return;
    this.#listeners.remove(id);
    this.#changed();
  }

  /** Blocks a write changed (the digest's `changedBlocks` for listeners not scoped to them). */
  changed(blocks: readonly string[], at: Pick<LiveLocator, "siteId" | "node">): void {
    if (this.#listeners.size > 0 && blocks.length > 0) this.#listeners.changed(blocks, at);
  }

  /** One tick's batch for every listener. */
  flush(input: {
    core: PresenceRoom;
    coord: Coordination;
    frames: readonly LiveFrame[];
    now: number;
    /** The room's node and stored `rev` (C5's summaries of the document's changes). */
    node?: ListenedNode | undefined;
  }): void {
    if (this.#listeners.size === 0) return;
    const batch = listenerBatch({ listeners: this.#listeners, room: input.core, ...input });
    for (const [id, frames] of batch) this.#send(id, frames);
  }

  /** When the next digest is due. */
  nextWake(): number | undefined {
    return this.#listeners.nextWake();
  }

  /** Ends every stream (the room or the server is stopping). */
  stop(reason: string): void {
    const sinks = [...this.#sinks.values()];
    this.#sinks.clear();
    for (const view of this.#listeners.views()) this.#listeners.remove(view.spec.id);
    for (const sink of sinks) sink.end(reason);
  }

  #send(id: string, frames: LiveFrame[]): void {
    try {
      this.#sinks.get(id)?.frames(frames);
    } catch {
      this.remove(id);
    }
  }
}
