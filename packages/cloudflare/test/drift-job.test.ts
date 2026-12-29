/**
 * The daily check of the newest snapshots (#943) is one of the admin Worker's jobs, with the plan's
 * budget. Self-host runs the same Worker on workerd's cron. What a run does is core-ts' suite's.
 */
import type { SqlDriver } from "@cloudhal/storage";
import { describe, expect, it } from "vitest";
import { adminSystemJobs, type SchedulerEnv } from "../src/scheduler.ts";

describe("snapshots.check on the admin Worker", () => {
  it.each([
    ["free", 32],
    ["paid", 150],
  ])("is registered with the budget of the plan: %s", (plan, cost) => {
    const env = { CLOUDHAL_TICK_BUDGET: plan } as unknown as SchedulerEnv;
    const o = { analytics: {} as never, commentsOn: false, log: () => {} };
    const job = adminSystemJobs(env, {} as SqlDriver, o).find((j) => j.name === "snapshots.check");
    expect(job?.cost).toBe(cost);
    expect(job?.next(new Date("2026-12-29T10:00:00Z")).toISOString()).toBe(
      "2026-12-29T10:53:00.000Z",
    );
  });
});
