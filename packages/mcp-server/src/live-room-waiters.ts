/**
 * What a live room's callers wait for (RFC-0058 §6a.3, §9): an op durable (in room storage on a
 * Durable Object, in the store on Node), or an op stored by a checkpoint (a REST save through the
 * room, phase C4b, answers with the stored page and its `rev`).
 */
import type { Page } from "@cloudhal/core-contracts";

export class RoomWaiters {
  #durable: { seq: number; resolve: () => void }[] = [];
  #stored: { seq: number; resolve: (page: Page | undefined) => void }[] = [];

  /** Callers still waiting. */
  get size(): number {
    return this.#durable.length + this.#stored.length;
  }

  /** Resolves once `released` reaches `seq`. */
  durable(seq: number): Promise<void> {
    return new Promise((resolve) => this.#durable.push({ seq, resolve }));
  }

  /** Ops up to `through` are durable. */
  released(through: number): void {
    const ready = this.#durable.filter((w) => w.seq <= through);
    this.#durable = this.#durable.filter((w) => w.seq > through);
    for (const w of ready) w.resolve();
  }

  /**
   * Resolves once a checkpoint holding `seq` was tried: with the page as stored, or `undefined`
   * when the store refused it (the op waits in the room for the next one).
   */
  stored(seq: number): Promise<Page | undefined> {
    return new Promise((resolve) => this.#stored.push({ seq, resolve }));
  }

  /** A checkpoint of the ops up to `through` landed as `page`, or was refused (`undefined`). */
  checkpointed(through: number, page: Page | undefined): void {
    const ready = this.#stored.filter((w) => w.seq <= through);
    this.#stored = this.#stored.filter((w) => w.seq > through);
    for (const w of ready) w.resolve(page);
  }
}
