/**
 * What fails a run for RFC-0058 §6a.9's phase B gates, beside phase 0's `problems` (driver.ts):
 * - `phaseB*` entries (the swarm on the real room, `scenario.ts`): any invariant failure it lists
 *   (ops lost or duplicated, grants out of queue order, misattributed ops, no takeover) or an
 *   error, on every run; and people's p95 ≥ 150 ms as `swarmLatency` says;
 * - `crowd*` entries (30–50 people typing in a few paragraphs beside 100 agents, on the room core):
 *   replicas that did not converge, a person who waited 5 s or more for a batch, errors, and
 *   people's p95 op latency ≥ 150 ms only with `crowdLatency: "judge"`. The rebase and refusal
 *   rates are reported, not judged.
 *
 * How people's latency is judged (decided in #605, 2026-12-11):
 * - the 200-agent swarm's on the workerd cluster is the median of three runs in one job
 *   (`swarmLatency: "median"`, `withRepeats`): a single run gave one true catch (198 ms, the D6
 *   cadence bug) and one false alarm (225.9 ms, a slow runner). On Miniflare it is reported;
 * - the crowd's is reported on both runtimes, never judged; its correctness is. At the same load
 *   crowd40 settles in a fast state (p95 ~50 ms) or a slow one (p50 ~530 ms, almost every batch
 *   rebased) from run to run. The nightly run repeats the crowds to see whether the state flips
 *   within one job (`../bistability.ts`).
 * Latency reported instead of judged is printed by `latencyNotes`.
 */
import { statusSummary } from "../swarm-errors.ts";

/** §6a.9: people's p95 op latency limit, and the longest a person may wait for a batch. */
export const PERSON_P95_MS = 150;
export const BATCH_WAIT_MS = 5_000;

/** How `scenario.ts` words its latency failure, so a run can report it instead (#605). */
export const LATENCY_FAILURE = "people's p95 op latency";

export interface VerdictOptions {
  /** `judge` fails a crowd whose people p95 ≥ 150 ms; `report` (the default, #605) lists it. */
  crowdLatency?: "judge" | "report";
  /**
   * `judge` (the default) keeps each swarm run's latency failure; `report` lists it (Miniflare);
   * `median` judges the median of a swarm's repeated runs (`repeats`) and lists each run's (the
   * workerd cluster, #605).
   */
  swarmLatency?: "judge" | "report" | "median";
}

/** A swarm's repeated runs in one job: each run's people p95 and their median (#605). */
export interface Repeats {
  p95s: number[];
  median: number;
  limitMs: number;
}

const converged = (s: unknown) => typeof s === "string" && s.split("/")[0] === s.split("/")[1];

const personP95 = (v: Record<string, unknown>) =>
  Number((v.personOp as { p95?: number } | undefined)?.p95);

const isLatency = (f: string) => f.startsWith(LATENCY_FAILURE);

const repeatsOf = (v: Record<string, unknown>) => v.repeats as Repeats | undefined;

export function median(values: readonly number[]): number {
  const s = [...values].sort((x, y) => x - y);
  const mid = Math.floor(s.length / 2);
  if (!s.length) return Number.NaN;
  return s.length % 2 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2;
}

/**
 * Runs `run` `times` times under `name`, `name`r2, … (each judged on its own invariants), then
 * adds `repeats` to the first run's record: the runs' people p95s and their median.
 */
export async function withRepeats(
  name: string,
  times: number,
  step: (name: string, run: () => Promise<unknown>) => Promise<void>,
  o: { run: () => Promise<unknown>; report: Record<string, unknown> },
): Promise<Repeats> {
  const names = Array.from({ length: times }, (_, i) => (i ? `${name}r${i + 1}` : name));
  for (const n of names) await step(n, o.run);
  const p95s = names.map((n) => personP95((o.report[n] ?? {}) as Record<string, unknown>));
  const repeats = { p95s, median: median(p95s.filter(Number.isFinite)), limitMs: PERSON_P95_MS };
  const first = o.report[name];
  if (first && typeof first === "object") (first as Record<string, unknown>).repeats = repeats;
  return repeats;
}

/** `median`: the median of the runs' p95s, on the record that holds `repeats`. */
function medianProblem(name: string, v: Record<string, unknown>): string[] {
  const r = repeatsOf(v);
  if (!r || r.median < PERSON_P95_MS) return [];
  return [
    `${name}: median of ${r.p95s.length} runs' ${LATENCY_FAILURE} ${r.median} ms ≥ ${PERSON_P95_MS} ms (p95s ${r.p95s.join(", ")} ms, #605)`,
  ];
}

function crowdProblems(name: string, v: Record<string, unknown>, o: VerdictOptions): string[] {
  const out: string[] = [];
  if (!converged(v.converged)) out.push(`${name}: converged ${String(v.converged)}`);
  const p95 = personP95(v);
  if (o.crowdLatency === "judge" && !(p95 < PERSON_P95_MS))
    out.push(`${name}: ${LATENCY_FAILURE} ${p95} ms`);
  const wait = Number((v.crowd as { maxBatchWaitMs?: number } | undefined)?.maxBatchWaitMs);
  if (!(wait < BATCH_WAIT_MS)) out.push(`${name}: a person waited ${wait} ms for a batch`);
  if (Number(v.errors) > 0) {
    // crowd40 is a `swarm()` row: its errors carry the histogram (#698).
    const by = statusSummary(v.errorStatuses);
    out.push(`${name}: ${v.errors} errors${by ? ` (${by})` : ""}`);
  }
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
    if (name.startsWith("crowd")) {
      out.push(...crowdProblems(name, v, o));
      continue;
    }
    const judgeEach = (o.swarmLatency ?? "judge") === "judge";
    for (const f of failuresOf(v)) if (judgeEach || !isLatency(f)) out.push(`${name}: ${f}`);
    if (o.swarmLatency === "median") out.push(...medianProblem(name, v));
  }
  return out;
}

/** People's latency over the limit where it is reported, not judged (#605). */
export function latencyNotes(report: Record<string, unknown>, o: VerdictOptions = {}): string[] {
  const how = (name: string) =>
    name.startsWith("phaseB") && o.swarmLatency === "median"
      ? "one run of several; their median is judged"
      : "reported, not judged";
  const note = (name: string, v: Record<string, unknown>) =>
    `${name}: ${LATENCY_FAILURE} ${personP95(v)} ms, driver ${String(v.driverCores ?? "?")} cores (${how(name)}, #605)`;
  const crowd =
    o.crowdLatency === "judge"
      ? []
      : entries(report, "crowd").filter(
          ([, v]) => !("error" in v) && !(personP95(v) < PERSON_P95_MS),
        );
  const swarm =
    o.swarmLatency === "report" || o.swarmLatency === "median"
      ? entries(report, "phaseB").filter(([, v]) => failuresOf(v).some(isLatency))
      : [];
  const medians = entries(report, "phaseB").flatMap(([name, v]) => {
    const r = repeatsOf(v);
    const how = o.swarmLatency === "median" ? `judged < ${r?.limitMs} ms` : "reported";
    return r
      ? [
          `${name}: people's p95 over ${r.p95s.length} runs ${r.p95s.join(", ")} ms, median ${r.median} ms (${how}, #605)`,
        ]
      : [];
  });
  return [...crowd, ...swarm].map(([name, v]) => note(name, v)).concat(medians);
}
