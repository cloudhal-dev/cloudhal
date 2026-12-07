/**
 * What a room remembers of a session segment for RFC-0058 §6's landing decision: the blocks of
 * each body every run touched (a run past 20 blocks of one body, with someone else present, lands
 * as a run branch) and who touched each top-level page section (a restructure removes or moves
 * sections someone else touched). Forgotten when the segment ends (`reset`), and with the room's
 * memory: a room rebuilt after an eviction counts from zero, which can only make a later write
 * land directly where it would have been a run branch, never the reverse.
 *
 * Bounded: past `TALLY_KEYS` runs × bodies (or sections) the oldest are dropped. Pure.
 */

/** Runs × bodies, and sections, a tally keeps before it drops the oldest. */
export const TALLY_KEYS = 10_000;
/** Blocks one run × body keeps (far past the 20 that make a run branch). */
const BLOCKS_KEPT = 1_000;

const keyOf = (run: string, body: string) => `${run}\n${body}`;

function capped<K, V>(map: Map<K, V>): void {
  while (map.size > TALLY_KEYS) {
    const [oldest] = map.keys();
    if (oldest === undefined) return;
    map.delete(oldest);
  }
}

export class RunTally {
  readonly #blocks = new Map<string, Set<string>>();
  readonly #sections = new Map<string, Set<string>>();

  /** The blocks of `body` the run touched in this segment, `blocks` included. */
  count(run: string, body: string, blocks: readonly string[]): number {
    const seen = this.#blocks.get(keyOf(run, body));
    if (!seen) return new Set(blocks).size;
    let extra = 0;
    for (const id of new Set(blocks)) if (!seen.has(id)) extra++;
    return seen.size + extra;
  }

  /** The run's write touched these blocks of `body`. */
  record(run: string, body: string, blocks: readonly string[]): void {
    if (blocks.length === 0) return;
    const key = keyOf(run, body);
    const seen = this.#blocks.get(key) ?? new Set<string>();
    for (const id of blocks) if (seen.size < BLOCKS_KEPT) seen.add(id);
    this.#blocks.delete(key);
    this.#blocks.set(key, seen);
    capped(this.#blocks);
  }

  /** The actor's write touched these top-level sections. */
  touched(actorId: string, sections: readonly string[]): void {
    for (const id of sections) {
      const by = this.#sections.get(id) ?? new Set<string>();
      by.add(actorId);
      this.#sections.delete(id);
      this.#sections.set(id, by);
    }
    capped(this.#sections);
  }

  /** Sections someone other than `actorId` touched in this segment. */
  touchedByOthers(actorId: string): string[] {
    const out: string[] = [];
    for (const [id, by] of this.#sections)
      if (by.size > 1 || (by.size === 1 && !by.has(actorId))) out.push(id);
    return out;
  }

  /** The segment ended. */
  reset(): void {
    this.#blocks.clear();
    this.#sections.clear();
  }
}
