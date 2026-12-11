/**
 * What fails a run for RFC-0058 phase D's measurements (#680), beside phase 0's and phase B's
 * verdicts (decided in #605 and #634, 2026-12-11):
 * - `bodyCrowd*` (`crowd.ts`): an error, a failure it lists (a word lost or duplicated in the
 *   stored body, a client's accounts off, a stalled wait), tabs that did not converge, or a person
 *   who went 5 s or more without an answered batch. People's latency is reported, never judged;
 *   the nightly run repeats the crowd to see whether its slow state flips within one job
 *   (`../bistability.ts`);
 * - `bodyPresence*` (`presence.ts`): an error, a failure it lists, a viewer that never saw
 *   another person's last caret (`consistent`), or carets' p95 of `PRESENCE_P95_MS` (250 ms) or
 *   more: the room's 100 ms per-viewer cadence (`PRESENCE_GAP_MS`) plus §6a.9's 150 ms, judged on
 *   the workerd cluster and reported on Miniflare (`presenceLatency: "report"`), whose slow
 *   attempts reached 296 ms beside 100 agents while the cluster's stayed near 100 ms (#694). A p95
 *   near 100 ms is the cadence itself, so only the excess over it is judged.
 *   `bodyPresence40` (40 viewers, nightly) has its correctness judged and its latency reported:
 *   fan-out grows with the square of the viewers, and its number decides whether the cadence
 *   adapts later.
 * Rebase and refusal rates, people's batch answers, presence delivery and the driver's CPU are
 * reported in the JSON and printed by `phaseDNotes`.
 */
import { PRESENCE_GAP_MS } from "../../../src/live/limits.ts";
import { BATCH_WAIT_MS, PERSON_P95_MS } from "../phase-b/verdict.ts";

/** Body presence's p95 limit: the per-viewer cadence plus people's 150 ms (#634). */
export const PRESENCE_P95_MS = PRESENCE_GAP_MS + PERSON_P95_MS;

/** The nightly 40-viewer presence run: correctness judged, latency reported (#634). */
export const PRESENCE_40 = "bodyPresence40";

const both = (s: unknown) => typeof s === "string" && s.split("/")[0] === s.split("/")[1];

const entries = (report: Record<string, unknown>, prefix: string) =>
  Object.entries(report)
    .filter(([name, v]) => name.startsWith(prefix) && v && typeof v === "object")
    .map(([name, v]) => [name, v as Record<string, unknown>] as const);

const presenceP95 = (v: Record<string, unknown>) =>
  Number((v.presenceMs as { p95?: number } | undefined)?.p95);

function common(name: string, v: Record<string, unknown>): string[] {
  const out = ((v.failures as string[] | undefined) ?? []).map((f) => `${name}: ${f}`);
  if (Number(v.errors) > 0) out.push(`${name}: ${v.errors} errors`);
  return out;
}

/** `judge` (the workerd cluster) fails body presence's p95 at 250 ms; `report` (Miniflare) lists. */
export interface PhaseDVerdict {
  presenceLatency?: "judge" | "report";
}

function presenceProblems(name: string, v: Record<string, unknown>, judge: boolean): string[] {
  const out = common(name, v);
  if (!both(v.consistent)) out.push(`${name}: last carets seen ${String(v.consistent)}`);
  const p95 = presenceP95(v);
  // 40 viewers: correctness is judged, latency only reported (#634).
  if (judge && name !== PRESENCE_40 && !(p95 < PRESENCE_P95_MS))
    out.push(`${name}: carets' p95 ${p95} ms ≥ ${PRESENCE_P95_MS} ms (#634)`);
  return out;
}

export function phaseDProblems(report: Record<string, unknown>, o: PhaseDVerdict = {}): string[] {
  const judge = (o.presenceLatency ?? "judge") === "judge";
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
    if ("error" in v) out.push(`${name}: ${String(v.error)}`);
    else out.push(...presenceProblems(name, v, judge));
  }
  return out;
}

/** The latency numbers, one line each. */
export function phaseDNotes(report: Record<string, unknown>, o: PhaseDVerdict = {}): string[] {
  const how =
    (o.presenceLatency ?? "judge") === "judge"
      ? `judged < ${PRESENCE_P95_MS} ms, #634`
      : "reported on Miniflare, judged on the cluster, #634";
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
  const presence = entries(report, "bodyPresence").flatMap(([name, v]) => {
    if (name !== PRESENCE_40)
      return "error" in v
        ? []
        : [`${name}: carets ${q(v.presenceMs)}, driver ${v.driverCores} cores (${how})`];
    if ("error" in v) return [];
    return [
      `${name}: carets ${q(v.presenceMs)}, consistent ${v.consistent}, driver ${v.driverCores} cores (latency reported, not judged, #634)`,
    ];
  });
  return [...crowd, ...presence];
}
