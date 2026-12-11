/**
 * RFC-0058 #605's nightly experiment on the workerd cluster (`cluster.ts`): does the crowd's slow
 * state (p50 ~10× the fast one, almost every batch rebased) flip within one job, or only from job
 * to job? With `LIVE_REPEAT_CROWD=<n>` (the nightly run sets 3), crowd40 and bodyCrowd40 each run
 * n times in a row, each right after an idle-room canary (`wsHop`'s echo through a quiet room on
 * both instances), so a slow runner shows on the same line. The first run is the usual judged
 * step; the repeats, their rows and the flip are reported in `report.bistability` and printed by
 * `bistabilityNotes`, never judged.
 *
 * A flip within the job (a repeat in the slow state, p50 more than `SLOW_FACTOR` times the fastest
 * repeat's, beside a fast one) points at the room; the same state within a job and a different
 * one across jobs points at the runner.
 */
import type { quantiles } from "./driver.ts";

/** A repeat is in the slow state when its p50 is more than this many times the fastest one's. */
export const SLOW_FACTOR = 3;

type Canary = Record<string, ReturnType<typeof quantiles>>;

export interface CrowdRow {
  run: number;
  /** The idle room's round trip just before the run (p50 ms per path), or why it failed. */
  canary: Record<string, number> | { error: string };
  p50: number;
  p95: number;
  batches: number;
  rebaseRate: number;
  driverCores: number;
  converged: string;
  errors: number;
}

/** How many times the nightly run repeats each crowd (1: once, judged as usual). */
export function crowdRepeats(env = process.env.LIVE_REPEAT_CROWD): number {
  const n = Math.floor(Number(env ?? 1));
  return Number.isFinite(n) && n > 1 ? n : 1;
}

const num = (v: unknown) => Number(v ?? Number.NaN);

/** One repeat's numbers, from crowd40's record (`driver.ts`) or bodyCrowd40's (`crowd.ts`). */
export function rowOf(run: number, canary: CrowdRow["canary"], value: unknown): CrowdRow {
  const v = (value ?? {}) as Record<string, unknown>;
  const op = (v.personOp ?? {}) as { p50?: number; p95?: number };
  const crowd = (v.crowd ?? v) as { batches?: number; rebaseRate?: number };
  return {
    run,
    canary,
    p50: num(op.p50),
    p95: num(op.p95),
    batches: num(crowd.batches),
    rebaseRate: num(crowd.rebaseRate),
    driverCores: num(v.driverCores),
    converged: String(v.converged ?? ("error" in v ? `error: ${String(v.error)}` : "?")),
    errors: num(v.errors),
  };
}

/** Whether a repeat sat in the slow state beside a fast one. */
export function flipWithin(rows: readonly CrowdRow[]): "yes" | "no" {
  const p50s = rows.map((r) => r.p50).filter(Number.isFinite);
  if (p50s.length < 2) return "no";
  const fast = Math.min(...p50s);
  return p50s.some((p) => p > SLOW_FACTOR * fast) ? "yes" : "no";
}

async function canaryOf(canary: () => Promise<Canary>): Promise<CrowdRow["canary"]> {
  try {
    const c = await canary();
    return Object.fromEntries(Object.entries(c).map(([path, q]) => [path, q.p50]));
  } catch (error) {
    return { error: String(error) };
  }
}

export interface RepeatOptions {
  name: string;
  times: number;
  report: Record<string, unknown>;
  /** The bench's step: runs, records under `name` and prints; its verdict judges it. */
  step: (name: string, run: () => Promise<unknown>) => Promise<void>;
  run: () => Promise<unknown>;
  canary: () => Promise<Canary>;
}

/** The crowd once as a judged step, then (nightly) again, each run after a canary. */
export async function repeatCrowd(o: RepeatOptions): Promise<void> {
  if (o.times <= 1) return o.step(o.name, o.run);
  const rows: CrowdRow[] = [];
  for (let run = 1; run <= o.times; run++) {
    const canary = await canaryOf(o.canary);
    let value: unknown;
    if (run === 1) {
      await o.step(o.name, o.run);
      value = o.report[o.name];
    } else value = await o.run().catch((error) => ({ error: String(error) }));
    const row = rowOf(run, canary, value);
    rows.push(row);
    console.log(`  ${o.name} repeat ${run}/${o.times} (reported, #605)`, JSON.stringify(row));
  }
  const experiment = (o.report.bistability ?? {}) as Record<string, unknown>;
  experiment[o.name] = { rows, flipWithinJob: flipWithin(rows), slowFactor: SLOW_FACTOR };
  o.report.bistability = experiment;
}

const canaryText = (c: CrowdRow["canary"]) =>
  "error" in c
    ? "canary failed"
    : `canary ${Object.entries(c)
        .map(([path, ms]) => `${path} ${ms} ms`)
        .join(" / ")}`;

/** One line per repeated crowd: every repeat's numbers and whether the state flipped. */
export function bistabilityNotes(report: Record<string, unknown>): string[] {
  const experiment = (report.bistability ?? {}) as Record<
    string,
    { rows: CrowdRow[]; flipWithinJob: string }
  >;
  return Object.entries(experiment).map(([name, e]) => {
    const runs = e.rows.map(
      (r) =>
        `#${r.run} ${canaryText(r.canary)}, p50 ${r.p50} / p95 ${r.p95} ms, ${r.batches} batches, rebase ${r.rebaseRate}, driver ${r.driverCores} cores`,
    );
    return `${name} ×${e.rows.length}: ${runs.join("; ")}; flip within job: ${e.flipWithinJob} (reported, not judged, #605)`;
  });
}
