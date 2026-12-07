/**
 * The outgoing side shared by a room and the lobby (RFC-0058 §2): the room's `seq`, and the
 * entries that changed or ended since the last batch, sent as `presenceDelta` frames (the runtime
 * flushes every 50 ms). An entry that changed twice is sent once; one that ended and came back
 * inside a batch is sent as an upsert only, so clients never see it flicker.
 */
import type {
  LivePresence,
  LivePresenceDeltaFrame,
  LivePresenceKey,
  LiveWelcomeFrame,
} from "@cloudhal/core-contracts";
import { FRAME_ITEMS } from "./limits.ts";

/** One presence entry's key: who, on which node. */
export const presenceKey = (key: LivePresenceKey): string =>
  `${key.node.kind}:${key.node.id}:${key.actorId}`;

export const keyOf = (entry: LivePresence): LivePresenceKey => ({
  actorId: entry.actor.id,
  node: { kind: entry.at.node.kind, id: entry.at.node.id },
});

export class DeltaQueue {
  #seq = 0;
  readonly #upserts = new Map<string, () => LivePresence | undefined>();
  readonly #removes = new Map<string, LivePresenceKey>();

  /** The last `seq` sent. */
  get seq(): number {
    return this.#seq;
  }

  /**
   * Continues the sequence after the runtime lost its memory (a Durable Object woken from
   * hibernation): `seq` never goes back for clients still connected. Lower values are ignored.
   */
  resume(seq: number): void {
    if (Number.isSafeInteger(seq) && seq > this.#seq) this.#seq = seq;
  }

  /**
   * Takes the next `seq` for a frame sent outside this queue (claims, work items, notices),
   * so every frame of the room is numbered in one sequence.
   */
  next(): number {
    this.#seq += 1;
    return this.#seq;
  }

  /** True when a flush would send something. */
  get pending(): boolean {
    return this.#upserts.size > 0 || this.#removes.size > 0;
  }

  /**
   * Marks an entry changed. `read` is called at flush time, so only the entry's last state is
   * sent; if it returns nothing then, the entry has ended and is sent as removed.
   */
  upsert(key: LivePresenceKey, read: () => LivePresence | undefined): void {
    const k = presenceKey(key);
    this.#removes.delete(k);
    this.#upserts.set(k, read);
  }

  /** Marks an entry ended. */
  remove(key: LivePresenceKey): void {
    const k = presenceKey(key);
    this.#upserts.delete(k);
    this.#removes.set(k, key);
  }

  /** The batch as frames of at most `FRAME_ITEMS` entries each, one `seq` per frame. */
  flush(): LivePresenceDeltaFrame[] {
    const upsert: LivePresence[] = [];
    const remove: LivePresenceKey[] = [...this.#removes.values()];
    for (const [k, read] of this.#upserts) {
      const entry = read();
      if (entry) upsert.push(entry);
      else {
        const [kind, id, actorId] = k.split(":") as [
          LivePresenceKey["node"]["kind"],
          string,
          string,
        ];
        remove.push({ actorId, node: { kind, id } });
      }
    }
    this.#upserts.clear();
    this.#removes.clear();
    const frames: LivePresenceDeltaFrame[] = [];
    for (let u = 0, r = 0; u < upsert.length || r < remove.length; ) {
      const ups = upsert.slice(u, u + FRAME_ITEMS);
      const rms = remove.slice(r, r + FRAME_ITEMS - ups.length);
      u += ups.length;
      r += rms.length;
      this.#seq += 1;
      frames.push({
        schemaVersion: 1,
        kind: "presenceDelta",
        seq: this.#seq,
        upsert: ups,
        remove: rms,
      });
    }
    return frames;
  }

  /** The `welcome` for a (re)connecting client: everyone present, at the current `seq`. */
  welcome(presence: readonly LivePresence[], version?: number): LiveWelcomeFrame {
    const frame: LiveWelcomeFrame = {
      schemaVersion: 1,
      kind: "welcome",
      seq: this.#seq,
      presence: presence.slice(0, FRAME_ITEMS),
    };
    if (version !== undefined) frame.version = version;
    return frame;
  }
}
