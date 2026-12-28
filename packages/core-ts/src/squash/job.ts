/**
 * The `snapshots.squash` system job (RFC-0059 §4.4, #677): one budgeted run every five minutes, at
 * 1:45 past the five-minute mark, between `snapshots.trees` (1:00) and `refs.rebuild` (2:30). The
 * admin Worker (and so self-host, on workerd's cron) and `cloudhal studio` register it. While no
 * site has `history.squash` a run costs one read. What it folds becomes free space when the sweep
 * (`gc.sweep`, `CLOUDHAL_GC`) collects the buckets. Worker-safe.
 */
import type { SystemJobDefinition } from "@cloudhal/schedules";
import type { SqlDriver } from "@cloudhal/storage";
import { GC_BUDGETS } from "../gc/state.ts";
import { runSquash } from "./run.ts";

const EVERY_MS = 5 * 60_000;
const OFFSET_MS = 60_000 + 45_000;

export const everyFiveMinutesAtOneFortyFive = (after: Date): Date =>
  new Date((Math.floor((after.getTime() - OFFSET_MS) / EVERY_MS) + 1) * EVERY_MS + OFFSET_MS);

export interface SquashJobOptions {
  readonly sql: SqlDriver;
  readonly paid: boolean;
  readonly log: (line: string) => void;
}

export function squashJob(o: SquashJobOptions): SystemJobDefinition {
  const budget = o.paid ? GC_BUDGETS.paid : GC_BUDGETS.free;
  return {
    name: "snapshots.squash",
    cost: budget.statements + 1,
    next: everyFiveMinutesAtOneFortyFive,
    async run({ now }) {
      const r = await runSquash({ sql: o.sql, budget, now });
      if (r.siteId && r.busy) o.log(`squash ${r.siteId}: a sweep or an import holds the site`);
      else if (r.siteId && (r.folded > 0 || r.more))
        o.log(
          `squash ${r.siteId}: ${r.folded} snapshot(s) folded into ${r.targets}${r.more ? " (more next run)" : ""}`,
        );
    },
  };
}
