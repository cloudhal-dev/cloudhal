/**
 * A live room's session segment snapshots (RFC-0058 §4): one when a segment starts (made by its
 * first write that snapshots, or before the first checkpoint of a segment only people wrote in:
 * the state to roll back to, carried as `snapshot` in replies) and one when it ends (10 minutes
 * without a write, after the last checkpoint). The opening snapshot's id is kept in the op log's
 * meta, so a room rebuilt from its storage goes on with the same segment.
 */
import type { Actor } from "@cloudhal/core-contracts";
import {
  type SiteGraphStore,
  type SnapshotHeader,
  type SnapshotInput,
  SnapshotSquashedError,
} from "@cloudhal/core-ts";

/** The system actor a room's segment snapshots are written as. */
const ROOM_ACTOR: Actor = { kind: "system", id: "sys_liveroom", name: "Live room" };

/** The opening snapshot of a segment no tool call snapshotted (people's field sets and patches). */
const OPENING: SnapshotInput = {
  actor: ROOM_ACTOR,
  reason: "manual",
  label: "Live room: session started",
};

export class SegmentSnapshots {
  readonly #store: SiteGraphStore;
  readonly #saved: () => void;
  #id: string | undefined;
  #snapshot: SnapshotHeader | undefined;

  /** `saved` writes the op log's meta (which holds the opening snapshot's id). */
  constructor(store: SiteGraphStore, saved: () => void) {
    this.#store = store;
    this.#saved = saved;
  }

  /** The opening snapshot's id, if the segment has one. */
  get id(): string | undefined {
    return this.#id;
  }

  /** The id kept in storage (a room rebuilt from its op log). */
  restore(id: string | undefined): void {
    this.#id = id;
  }

  /** The segment's opening snapshot, made by its first caller. */
  async opening(siteId: string, input: SnapshotInput): Promise<SnapshotHeader> {
    if (this.#snapshot) return this.#snapshot;
    if (this.#id) {
      // A room open longer than the squash's age may find it folded (RFC-0059 §4.4): a new one.
      const kept = await this.#store.getSnapshot(this.#id).catch((e: unknown) => {
        if (e instanceof SnapshotSquashedError) return undefined;
        throw e;
      });
      if (kept) {
        const { nodes: _, ...header } = kept;
        this.#snapshot = header;
        return header;
      }
    }
    const made = await this.#store.recordOwn(siteId, input);
    this.#snapshot = made;
    this.#id = made.id;
    this.#saved();
    return made;
  }

  /**
   * The opening snapshot of a segment only people wrote in, before its first checkpoint. A refused
   * one refuses that checkpoint, which waits before the next try (#984: the room used to ask again
   * at once, without end). It is never a `ConflictError` here: the room's node did not move.
   */
  async openPeoples(siteId: string): Promise<void> {
    try {
      await this.opening(siteId, OPENING);
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      throw new Error(`no opening snapshot: ${why}`, { cause: e });
    }
  }

  /** The segment is over: its closing snapshot when it had an opening one. */
  async end(siteId: string): Promise<void> {
    const opened = this.#id;
    this.#snapshot = undefined;
    this.#id = undefined;
    this.#saved();
    if (!opened) return;
    await this.#store.recordOwn(siteId, {
      actor: ROOM_ACTOR,
      reason: "agentMutation",
      label: "Live room: agents' session ended",
    });
  }
}
