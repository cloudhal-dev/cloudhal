/**
 * The `gc.sweep` system job (RFC-0059 3a-C, #767): one sweep run every five minutes, at 3:15 past
 * the five-minute mark (clear of `lists.backfill` 0:00, `snapshots.trees` 1:00, `refs.rebuild`
 * 2:30 and `snapshots.blobs` 4:00). Registered by the admin Worker (and so self-host, on workerd's
 * cron) and by `localSystemJobs` (`cloudhal studio`). With no site due a run costs one read.
 *
 * Budgets follow the plan the deployment is on: paid 5,000 objects and 20 s, free 500 and 4 s,
 * with the statement budget the job declares as its `cost`. One log line per site a run touched.
 * Worker-safe.
 */
import type { SystemJobDefinition } from "@cloudhal/schedules";
import type { BlobStore, SqlDriver } from "@cloudhal/storage";
import { type GcModes, parseGcModes } from "./mode.ts";
import { GC_BUDGETS, GC_STEPS, type GcReport } from "./state.ts";
import { runGc } from "./sweep.ts";

const EVERY_MS = 5 * 60_000;
const OFFSET_MS = 3 * 60_000 + 15_000;

/** The next five-minute mark plus 3:15 strictly after `after` (UTC). */
export const everyFiveMinutesAtThree = (after: Date): Date =>
  new Date((Math.floor((after.getTime() - OFFSET_MS) / EVERY_MS) + 1) * EVERY_MS + OFFSET_MS);

/** One line for a run's report: per step its counts, and every skip with its reason. */
export function describeGcReport(siteId: string, report: GcReport, more: boolean): string {
  if (report.skipped) return `gc ${siteId}: skipped (${report.skipped})`;
  const parts = GC_STEPS.flatMap((step) => {
    const s = report.steps[step];
    if (!s) return [];
    if (s.mode === "off") return [`${step} off`];
    if (s.skipped) return [`${step} ${s.mode} skipped (${s.skipped})`];
    const what =
      s.mode === "on"
        ? `${s.deleted} deleted (${s.bytes} bytes)`
        : `${s.candidates} would go (${s.bytes} bytes)`;
    return [
      `${step} ${s.mode}: ${s.examined} examined, ${what}${s.kept ? `, ${s.kept} kept by the re-check` : ""}`,
    ];
  });
  return `gc ${siteId}: ${parts.join("; ")}${more ? " (more next run)" : ""}`;
}

export interface GcJobOptions {
  readonly sql: SqlDriver;
  readonly blobs: () => BlobStore;
  readonly paid: boolean;
  /** `CLOUDHAL_GC`, parsed when the job is built (an unknown phase or value throws then). */
  readonly gc: string | undefined;
  readonly log: (line: string) => void;
}

/** The job; throws `GcModeError` at once for a bad `CLOUDHAL_GC`. */
export function gcJob(o: GcJobOptions): SystemJobDefinition {
  const modes: GcModes = parseGcModes(o.gc);
  const budget = o.paid ? GC_BUDGETS.paid : GC_BUDGETS.free;
  return {
    name: "gc.sweep",
    // The run's own statement budget, plus a margin for a page that runs over it.
    cost: budget.statements + 8,
    next: everyFiveMinutesAtThree,
    async run({ now }) {
      const r = await runGc({ sql: o.sql, blobs: o.blobs(), modes, budget, now });
      if (r.siteId && r.report) o.log(describeGcReport(r.siteId, r.report, r.more));
      else if (r.siteId && r.busy) o.log(`gc ${r.siteId}: another sweep holds the lease`);
    },
  };
}
