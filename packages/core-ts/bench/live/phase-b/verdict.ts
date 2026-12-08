/**
 * What fails a run for RFC-0058 §6a.9's phase B gates, beside phase 0's `problems` (driver.ts):
 * - `phaseB*` entries (the swarm on the real room, `scenario.ts`): any invariant failure it lists
 *   (ops lost or duplicated, grants out of queue order, misattributed ops, people's p95 ≥ 150 ms,
 *   no takeover) or an error;
 * - `crowd*` entries (30–50 people typing in a few paragraphs beside 100 agents, on the room core):
 *   replicas that did not converge, people's p95 op latency ≥ 150 ms, a person who waited 5 s or
 *   more for a batch, or errors. The rebase and refusal rates are reported, not judged.
 */

/** §6a.9: people's p95 op latency limit, and the longest a person may wait for a batch. */
export const PERSON_P95_MS = 150;
export const BATCH_WAIT_MS = 5_000;

const converged = (s: unknown) => typeof s === "string" && s.split("/")[0] === s.split("/")[1];

function crowdProblems(name: string, v: Record<string, unknown>): string[] {
  const out: string[] = [];
  if (!converged(v.converged)) out.push(`${name}: converged ${String(v.converged)}`);
  const p95 = Number((v.personOp as { p95?: number } | undefined)?.p95);
  if (!(p95 < PERSON_P95_MS)) out.push(`${name}: people's p95 op latency ${p95} ms`);
  const wait = Number((v.crowd as { maxBatchWaitMs?: number } | undefined)?.maxBatchWaitMs);
  if (!(wait < BATCH_WAIT_MS)) out.push(`${name}: a person waited ${wait} ms for a batch`);
  if (Number(v.errors) > 0) out.push(`${name}: ${v.errors} errors`);
  return out;
}

export function phaseBProblems(report: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const [name, value] of Object.entries(report)) {
    const v = value as Record<string, unknown> | undefined;
    if (!v || typeof v !== "object" || !(name.startsWith("phaseB") || name.startsWith("crowd")))
      continue;
    if ("error" in v) {
      out.push(`${name}: ${String(v.error)}`);
      continue;
    }
    if (name.startsWith("crowd")) out.push(...crowdProblems(name, v));
    else for (const f of (v.failures as string[] | undefined) ?? []) out.push(`${name}: ${f}`);
  }
  return out;
}
