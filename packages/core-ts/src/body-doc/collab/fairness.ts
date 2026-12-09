/**
 * Fairness between clients (RFC-0058 §4): with refusal by default, a slow client could be refused
 * over and over and never get a batch through. The authority counts each client's refusals in a
 * row (a batch with any step refused counts; a batch committed whole ends the streak), and after
 * `REFUSAL_STREAK` of them serves that client's next batch first among those waiting.
 */
import { REFUSAL_STREAK, STREAKS_KEPT } from "./limits.ts";

export class RefusalStreaks {
  readonly #streaks = new Map<string, number>();
  readonly #max: number;

  constructor(max = STREAKS_KEPT) {
    this.#max = max;
  }

  /** A batch of `clientId` was answered: some steps refused, or none. */
  note(clientId: string, refused: boolean): void {
    if (!refused) {
      this.#streaks.delete(clientId);
      return;
    }
    const n = (this.#streaks.get(clientId) ?? 0) + 1;
    // Re-inserted, so the oldest streak is evicted first when the map is full.
    this.#streaks.delete(clientId);
    this.#streaks.set(clientId, n);
    if (this.#streaks.size > this.#max) {
      const oldest = this.#streaks.keys().next().value as string;
      this.#streaks.delete(oldest);
    }
  }

  /** Refusals in a row of `clientId` (0: none, or its last batch was committed whole). */
  of(clientId: string): number {
    return this.#streaks.get(clientId) ?? 0;
  }

  /** The order to serve waiting batches in: clients on a streak first, otherwise as they came. */
  order<T extends { batch: { clientId: string } }>(waiting: readonly T[]): T[] {
    const first: T[] = [];
    const rest: T[] = [];
    for (const item of waiting)
      (this.of(item.batch.clientId) >= REFUSAL_STREAK ? first : rest).push(item);
    return [...first, ...rest];
  }
}
