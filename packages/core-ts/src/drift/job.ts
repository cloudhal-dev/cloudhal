/**
 * The `snapshots.check` system job (RFC-0059, amendment A6, #943): every hour at :53 it compares
 * the newest tree of the sites that are due with their nodes, each at most once a day (`run.ts`).
 * The admin Worker (and so self-host, on workerd's cron) and `localSystemJobs` (`cloudhal studio`,
 * `dev`, `mcp`) register it. Hourly and not once a day, so that a deployment of many sites gets
 * through them on Free, whose tick has room for one such job and four sites. With no site due a run
 * costs one read.
 *
 * It logs what it finds and nothing else. A tree that cannot be read and a check that failed fail
 * the run too, so `system_jobs` keeps the reason. Worker-safe.
 */
import type { SystemJobDefinition } from "@cloudhal/schedules";
import type { BlobStore, SqlDriver } from "@cloudhal/storage";
import { DRIFT_BUDGETS, type DriftRepair, runDriftCheck, type SiteCheck } from "./run.ts";

const HOUR_MS = 3_600_000;
const OFFSET_MS = 53 * 60_000;

/** The next hour's :53 strictly after `after` (UTC). */
export const hourlyAtFiftyThree = (after: Date): Date =>
  new Date((Math.floor((after.getTime() - OFFSET_MS) / HOUR_MS) + 1) * HOUR_MS + OFFSET_MS);

function describeRepair(r: DriftRepair): string {
  if (r.how === "snapshot") return `repaired by snapshot ${r.snapshotId}`;
  const next = "the next snapshot reads every node and repairs it";
  if (r.why === "failed") return `the repair failed (${r.error}); ${next}`;
  return r.why === "moved"
    ? `another snapshot landed first; it or ${next}`
    : `too much for this job to repair; ${next}`;
}

/** One line for a site that is not as it should be; undefined for one that is. */
export function describeSiteCheck(c: SiteCheck): string | undefined {
  const pre = `snapshot check ${c.siteId}:`;
  if (c.state === "failed") return `${pre} failed: ${c.error}`;
  if (c.state === "unreadable")
    return `${pre} the tree of the newest snapshot ${c.head} lacks ${c.missing} record(s) and cannot be read`;
  if (c.state !== "drift") return undefined;
  const found = c.drift.map((d) => `${d.count} ${d.kind} ${d.change} (${d.example})`).join(", ");
  return `${pre} the newest snapshot ${c.head} (${c.nodes} nodes) had drifted: ${found}; ${describeRepair(c.repair)}`;
}

export interface DriftJobOptions {
  readonly sql: SqlDriver;
  readonly blobs: () => BlobStore;
  readonly paid: boolean;
  readonly log: (line: string) => void;
}

export function driftJob(o: DriftJobOptions): SystemJobDefinition {
  const budget = o.paid ? DRIFT_BUDGETS.paid : DRIFT_BUDGETS.free;
  return {
    name: "snapshots.check",
    cost: budget.statements,
    next: hourlyAtFiftyThree,
    async run({ now }) {
      const { sites, more } = await runDriftCheck({ sql: o.sql, blobs: o.blobs(), budget, now });
      const broken: string[] = [];
      for (const site of sites) {
        const line = describeSiteCheck(site);
        if (line) o.log(line);
        if (line && (site.state === "failed" || site.state === "unreadable")) broken.push(line);
      }
      if (more) o.log(`snapshot check: ${sites.length} site(s) compared (more next run)`);
      if (broken.length > 0) throw new Error(broken.join("; "));
    },
  };
}
