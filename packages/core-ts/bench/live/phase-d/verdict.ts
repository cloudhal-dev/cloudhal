/**
 * What fails a run for RFC-0058 phase D's measurements (#680), beside phase 0's and phase B's
 * verdicts: only correctness, never latency.
 * - `bodyCrowd*` (`crowd.ts`): an error, a failure it lists (a word lost or duplicated in the
 *   stored body, a client's accounts off, a stalled wait), tabs that did not converge, or a person
 *   who went 5 s or more without an answered batch;
 * - `bodyPresence*` (`presence.ts`): an error, a failure it lists, or a viewer that never saw
 *   another person's last caret.
 * Rebase and refusal rates, people's batch answers, presence delivery and the driver's CPU are
 * reported in the JSON and printed by `phaseDNotes`, never judged.
 */
import { BATCH_WAIT_MS } from "../phase-b/verdict.ts";

const both = (s: unknown) => typeof s === "string" && s.split("/")[0] === s.split("/")[1];

const entries = (report: Record<string, unknown>, prefix: string) =>
  Object.entries(report)
    .filter(([name, v]) => name.startsWith(prefix) && v && typeof v === "object")
    .map(([name, v]) => [name, v as Record<string, unknown>] as const);

function common(name: string, v: Record<string, unknown>): string[] {
  const out = ((v.failures as string[] | undefined) ?? []).map((f) => `${name}: ${f}`);
  if (Number(v.errors) > 0) out.push(`${name}: ${v.errors} errors`);
  return out;
}

export function phaseDProblems(report: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const [name, v] of entries(report, "bodyCrowd")) {
    if ("error" in v) {
      out.push(`${name}: ${String(v.error)}`);
      continue;
    }
    out.push(...common(name, v));
    if (!both(v.converged)) out.push(`${name}: converged ${String(v.converged)}`);
    const wait = Number(v.maxBatchWaitMs);
    if (!(wait < BATCH_WAIT_MS)) out.push(`${name}: a person waited ${wait} ms for a batch`);
  }
  for (const [name, v] of entries(report, "bodyPresence")) {
    if ("error" in v) {
      out.push(`${name}: ${String(v.error)}`);
      continue;
    }
    out.push(...common(name, v));
    if (!both(v.consistent)) out.push(`${name}: last carets seen ${String(v.consistent)}`);
  }
  return out;
}

/** The latency numbers, one line each (reported, not judged). */
export function phaseDNotes(report: Record<string, unknown>): string[] {
  const q = (v: unknown) => {
    const s = v as { p50?: number; p95?: number } | undefined;
    return `p50 ${s?.p50} ms, p95 ${s?.p95} ms`;
  };
  const crowd = entries(report, "bodyCrowd")
    .filter(([, v]) => !("error" in v))
    .map(
      ([name, v]) =>
        `${name}: people's batches ${q(v.personOp)}, rebase ${v.rebaseRate}, refused ${v.refusalRate}, driver ${v.driverCores} cores (reported, not judged)`,
    );
  const presence = entries(report, "bodyPresence")
    .filter(([, v]) => !("error" in v))
    .map(
      ([name, v]) =>
        `${name}: carets ${q(v.presenceMs)}, driver ${v.driverCores} cores (reported, not judged)`,
    );
  return [...crowd, ...presence];
}
