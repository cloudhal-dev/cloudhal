/**
 * What fails a run for RFC-0058 §6a.9's phase B gates, beside phase 0's `problems` (driver.ts):
 * - `phaseB*` entries (the swarm on the real room, `scenario.ts`): any invariant failure it lists
 *   (ops lost or duplicated, grants out of queue order, misattributed ops, no takeover, people's
 *   p95 ≥ 150 ms unless `swarmLatency: "report"`) or an error;
 * - `crowd*` entries (30–50 people typing in a few paragraphs beside 100 agents, on the room core):
 *   replicas that did not converge, a person who waited 5 s or more for a batch, errors, and
 *   people's p95 op latency ≥ 150 ms only with `crowdLatency: "judge"`. The rebase and refusal
 *   rates are reported, not judged.
 *
 * Latency reported instead of judged is printed by `latencyNotes`. Until the owner decides how to
 * judge it by real usage (#605), and phase D re-measures it on the real room:
 * - the crowd's people latency is reported on both runtimes: at the same load crowd40 settles in
 *   a fast state (p95 ~50 ms) or a slow one (p50 ~530 ms, almost every batch rebased) on either
 *   runtime, from run to run, and whether that is the driver's CPU or a congestion collapse in the
 *   probe's room core is open;
 * - the 200-agent swarm's people latency is judged on the workerd cluster (31–82 ms over three
 *   runs) and reported on Miniflare, where the same code gave 50, 137 and 173 ms.
 */

/** §6a.9: people's p95 op latency limit, and the longest a person may wait for a batch. */
export const PERSON_P95_MS = 150;
export const BATCH_WAIT_MS = 5_000;

/** How `scenario.ts` words its latency failure, so a run can report it instead (#605). */
export const LATENCY_FAILURE = "people's p95 op latency";

export interface VerdictOptions {
  /** `judge` fails a crowd whose people p95 ≥ 150 ms; `report` (the default, #605) lists it. */
  crowdLatency?: "judge" | "report";
  /** `judge` (the default) keeps the swarm's latency failure; `report` lists it (Miniflare, #605). */
  swarmLatency?: "judge" | "report";
}

const converged = (s: unknown) => typeof s === "string" && s.split("/")[0] === s.split("/")[1];

const personP95 = (v: Record<string, unknown>) =>
  Number((v.personOp as { p95?: number } | undefined)?.p95);

const isLatency = (f: string) => f.startsWith(LATENCY_FAILURE);

function crowdProblems(name: string, v: Record<string, unknown>, o: VerdictOptions): string[] {
  const out: string[] = [];
  if (!converged(v.converged)) out.push(`${name}: converged ${String(v.converged)}`);
  const p95 = personP95(v);
  if (o.crowdLatency === "judge" && !(p95 < PERSON_P95_MS))
    out.push(`${name}: ${LATENCY_FAILURE} ${p95} ms`);
  const wait = Number((v.crowd as { maxBatchWaitMs?: number } | undefined)?.maxBatchWaitMs);
  if (!(wait < BATCH_WAIT_MS)) out.push(`${name}: a person waited ${wait} ms for a batch`);
  if (Number(v.errors) > 0) out.push(`${name}: ${v.errors} errors`);
  return out;
}

const entries = (report: Record<string, unknown>, prefix: string) =>
  Object.entries(report)
    .filter(([name, v]) => name.startsWith(prefix) && v && typeof v === "object")
    .map(([name, v]) => [name, v as Record<string, unknown>] as const);

const failuresOf = (v: Record<string, unknown>) => (v.failures as string[] | undefined) ?? [];

export function phaseBProblems(report: Record<string, unknown>, o: VerdictOptions = {}): string[] {
  const out: string[] = [];
  for (const [name, v] of [...entries(report, "phaseB"), ...entries(report, "crowd")]) {
    if ("error" in v) {
      out.push(`${name}: ${String(v.error)}`);
      continue;
    }
    if (name.startsWith("crowd")) out.push(...crowdProblems(name, v, o));
    else
      for (const f of failuresOf(v))
        if (o.swarmLatency !== "report" || !isLatency(f)) out.push(`${name}: ${f}`);
  }
  return out;
}

/** People's latency over the limit where it is reported, not judged (#605). */
export function latencyNotes(report: Record<string, unknown>, o: VerdictOptions = {}): string[] {
  const note = (name: string, v: Record<string, unknown>) =>
    `${name}: ${LATENCY_FAILURE} ${personP95(v)} ms, driver ${String(v.driverCores ?? "?")} cores (reported, not judged, #605)`;
  const crowd =
    o.crowdLatency === "judge"
      ? []
      : entries(report, "crowd").filter(
          ([, v]) => !("error" in v) && !(personP95(v) < PERSON_P95_MS),
        );
  const swarm =
    o.swarmLatency === "report"
      ? entries(report, "phaseB").filter(([, v]) => failuresOf(v).some(isLatency))
      : [];
  return [...crowd, ...swarm].map(([name, v]) => note(name, v));
}
