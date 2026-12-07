/**
 * Changes to things kept by id (claims, work items), batched until the runtime flushes, as
 * `DeltaQueue` does for presence: an item changed twice is sent once with its last state; one
 * removed and back inside a batch is sent as an upsert only.
 */
export interface IdDeltaBatch<T> {
  upsert: T[];
  remove: string[];
}

export class IdDeltas<T> {
  readonly #upserts = new Map<string, () => T | undefined>();
  readonly #removes = new Set<string>();

  get pending(): boolean {
    return this.#upserts.size > 0 || this.#removes.size > 0;
  }

  /** Marks an item changed; `read` is called at flush time (nothing then: it is removed). */
  upsert(id: string, read: () => T | undefined): void {
    this.#removes.delete(id);
    this.#upserts.set(id, read);
  }

  remove(id: string): void {
    this.#upserts.delete(id);
    this.#removes.add(id);
  }

  /** The batch in chunks of at most `max` entries each. */
  flush(max: number): IdDeltaBatch<T>[] {
    const upsert: T[] = [];
    const remove = [...this.#removes];
    for (const [id, read] of this.#upserts) {
      const item = read();
      if (item === undefined) remove.push(id);
      else upsert.push(item);
    }
    this.#upserts.clear();
    this.#removes.clear();
    const out: IdDeltaBatch<T>[] = [];
    for (let u = 0, r = 0; u < upsert.length || r < remove.length; ) {
      const ups = upsert.slice(u, u + max);
      const rms = remove.slice(r, r + max - ups.length);
      u += ups.length;
      r += rms.length;
      out.push({ upsert: ups, remove: rms });
    }
    return out;
  }
}
