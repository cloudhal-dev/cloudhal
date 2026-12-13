/**
 * The scheduler's health (RFC-0008 §8.7), for `/api/scheduler`, the `scheduler-stalled`
 * notification and `cloudhal schedules status`. Split from `releases.ts`, which re-exports it.
 * Worker-safe.
 */
import {
  canonicalInstant,
  DAY_MS,
  instantMs,
  type SchedulerHealthState,
  schedulerHealth,
  type TickTrigger,
} from "@cloudhal/schedules";
import { SqlScheduleStore } from "@cloudhal/schedules/sql";
import type { SqlDriver } from "@cloudhal/storage";
import type { SchedulerMode } from "./releases.ts";

/** §8.7, for `/api/scheduler`, the `scheduler-stalled` notification and `cloudhal schedules status`. */
export interface SchedulerHealthReport {
  readonly mode: SchedulerMode;
  /** `running`, `late` (stalled with work due within 24 h), `stopped`, or `unknown` (never ticked). */
  readonly state: SchedulerHealthState;
  readonly healthy: boolean;
  readonly lastTickAt?: string;
  readonly lastTrigger?: TickTrigger;
  /** When the next tick (or heartbeat) is expected. */
  readonly nextWakeAt?: string;
  /** Lag of the oldest due item at the last tick, in seconds. */
  readonly lagSeconds?: number;
  /** The next scheduled release or automation run. */
  readonly nextDueAt?: string;
  readonly dueWithin24h: boolean;
}

/** The scheduler's health from the heartbeat and the next due work (one read). */
export async function schedulerHealthReport(
  sql: SqlDriver,
  options: { now: Date; mode: SchedulerMode },
): Promise<SchedulerHealthReport> {
  const now = canonicalInstant(options.now);
  const o = await new SqlScheduleStore(sql).overview(now);
  const due = [o.nextReleaseAt, o.nextAutomationAt]
    .filter((x): x is string => x !== undefined)
    .map(instantMs);
  const nextDue = due.length > 0 ? Math.min(...due) : undefined;
  const dueWithin24h = nextDue !== undefined && nextDue <= instantMs(now) + DAY_MS;
  const h = schedulerHealth(o.heartbeat, now, { dueWithin24h });
  return {
    mode: options.mode,
    state: h.state,
    healthy: h.healthy,
    ...(h.lastTickAt ? { lastTickAt: h.lastTickAt } : {}),
    ...(o.heartbeat ? { lastTrigger: o.heartbeat.trigger } : {}),
    ...(h.nextWakeAt ? { nextWakeAt: h.nextWakeAt } : {}),
    ...(o.heartbeat?.lagSeconds !== undefined ? { lagSeconds: o.heartbeat.lagSeconds } : {}),
    ...(nextDue !== undefined ? { nextDueAt: canonicalInstant(nextDue) } : {}),
    dueWithin24h,
  };
}
