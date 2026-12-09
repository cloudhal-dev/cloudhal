/**
 * What phase C's gate sent and what it was told, per writer: people's patches and field sets with
 * their answers, the agent's calls with theirs. `checks.ts` judges it against the copies and the
 * store.
 */
import type { GateField } from "./page.ts";

export interface SentPatch {
  actorId: string;
  batchId: string;
  rev: number;
  path: string;
  value: string;
  sentAt: number;
  /** `applied` with the commit's version, `rejected` with its code; unanswered when absent. */
  answer?: { status: "applied"; rev: number; ms: number } | { status: "rejected"; code: string };
}

export interface SentSet {
  actorId: string;
  field: GateField;
  value: string;
  baseHash: string;
  sentAt: number;
  answer?:
    | { status: "applied"; at: number; ms: number }
    | {
        status: "moved";
        by: string;
        hash: string;
        value: unknown;
        receivedAt: number;
      }
    | { status: "rejected"; code: string };
}

export interface AgentCall {
  value: string;
  path: string;
  ms: number;
  outcome:
    | { status: "applied"; seq: number; pending: boolean }
    | { status: "proposed"; id: string; reason?: string }
    | { status: "error"; code: string; text: string };
  notices: string[];
}

export class Ledger {
  readonly patches: SentPatch[] = [];
  readonly sets: SentSet[] = [];
  readonly calls: AgentCall[] = [];
  /** Frames people received that the gate counts but no writer expects (codes). */
  readonly rejected: { actorId: string; code: string }[] = [];
  readonly notices: Record<string, number> = {};

  notice(code: string): void {
    this.notices[code] = (this.notices[code] ?? 0) + 1;
  }
}
