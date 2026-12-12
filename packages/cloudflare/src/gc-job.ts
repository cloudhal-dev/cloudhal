/**
 * RFC-0059 3a-C (#767): the admin Worker's `gc.sweep` system job, core-ts's `gcJob` over D1 and R2.
 * Self-host runs it too, on workerd's cron. `CLOUDHAL_GC` sets its modes; an unknown phase or
 * value is refused loudly: a Worker has no start to fail, so the job then fails every run with
 * the reason (logged and kept in `system_jobs`) and collects nothing, while the other jobs and
 * releases run on.
 */
import { everyFiveMinutesAtThree, gcJob, parseGcModes } from "@cloudhal/core-ts";
import type { SystemJobDefinition } from "@cloudhal/schedules";
import type { BlobStore, SqlDriver } from "@cloudhal/storage";

export interface GcEnv {
  /** `on|report|off`, or `packs:on,bodies:report`; unset: report for bodies, buckets, media. */
  CLOUDHAL_GC?: string;
  CLOUDHAL_TICK_BUDGET?: string;
}

/** The sweep's settings for `/api/admin/gc`: the raw `CLOUDHAL_GC` and the plan's budget. */
export function adminGc(env: GcEnv): { gc: string | undefined; paid: boolean } {
  return { gc: env.CLOUDHAL_GC, paid: env.CLOUDHAL_TICK_BUDGET === "paid" };
}

export function adminGcJob(
  env: GcEnv,
  sql: SqlDriver,
  o: { blobs: () => BlobStore; log: (line: string) => void },
): SystemJobDefinition {
  const settings = adminGc(env);
  try {
    parseGcModes(settings.gc);
  } catch (e) {
    const reason = (e as Error).message;
    o.log(`gc: ${reason}; the sweep is stopped until CLOUDHAL_GC is fixed`);
    return {
      name: "gc.sweep",
      cost: 1,
      next: everyFiveMinutesAtThree,
      run: async () => {
        throw new Error(reason);
      },
    };
  }
  return gcJob({ sql, blobs: o.blobs, ...settings, log: o.log });
}
