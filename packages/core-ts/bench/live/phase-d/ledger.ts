/**
 * What phase D's gate remembers while it runs, for `checks.ts` to judge at the end: each person's
 * own committed batches and the `saved` notices they saw (gate 3's words seen as *Saved*), what
 * the store held each time the observer heard `saved` (gate 2), and the agent's calls with their
 * outcomes (gate 5).
 */

/** A person's batch the room answered with committed steps. */
export interface OwnBatch {
  actorId: string;
  clientId: string;
  batchId: string;
  /** The version after its steps (a `saved` at or past it covers them). */
  end: number;
  steps: number;
  /** The words its committed steps inserted. */
  words: string[];
}

/** What the store held when the observer heard `saved {version}` (or `recovery_saved`). */
export interface StoreSample {
  /** The version the notice said is stored. */
  version: number;
  rev: number;
  /** The stored body's block texts (`blockTexts`), and its words. */
  texts: string[];
  /** The order the samples were read in. */
  order: number;
}

export interface AgentCall {
  /** The word the call adds (unique per call; a retry repeats its call's word). */
  word: string;
  block: string;
  op: "replace" | "replaceText";
  /** The same arguments sent again, as after an answer lost on the way back. */
  retry: boolean;
  outcome:
    | { status: "applied" }
    | { status: "proposed"; id: string }
    | { status: "error"; code: string; text: string };
  ms: number;
}

export class Ledger {
  readonly own: OwnBatch[] = [];
  /** Per person, the highest `saved` version they heard. */
  readonly savedSeen = new Map<string, number>();
  /** Every `saved`/`recovery_saved` version the observer heard, in order. */
  readonly savedVersions: number[] = [];
  readonly samples: StoreSample[] = [];
  readonly calls: AgentCall[] = [];
  readonly notices: Record<string, number> = {};
  /** Rejections people got, by code. */
  readonly rejected: Record<string, number> = {};
  /** Steps a person lost to a reload (`resync`, or a welcome with a fresh document). */
  resyncedSteps = 0;
  reloads = 0;
  reconnects = 0;
  /** The person's batch answers: ms from send to `accepted` (reported, never judged). */
  readonly acks: number[] = [];
  /** §6a.9's crowd numbers: answered batches, those the room rebased, steps sent and refused. */
  readonly crowd = { batches: 0, rebased: 0, steps: 0, refused: 0 };
  /** Refused steps by the `accepted` frame's code (`unmappable`: after mapping). */
  readonly refusedBy: Record<string, number> = {};

  /** A person's batch was answered (`accepted`). */
  answered(a: { ms: number; rebased: boolean; steps: number; refused: number; code?: string }) {
    this.acks.push(a.ms);
    this.crowd.batches++;
    if (a.rebased) this.crowd.rebased++;
    this.crowd.steps += a.steps;
    this.crowd.refused += a.refused;
    if (a.refused > 0) {
      const code = a.code ?? "refused";
      this.refusedBy[code] = (this.refusedBy[code] ?? 0) + a.refused;
    }
  }

  notice(code: string): void {
    this.notices[code] = (this.notices[code] ?? 0) + 1;
  }

  reject(code: string): void {
    this.rejected[code] = (this.rejected[code] ?? 0) + 1;
  }
}
