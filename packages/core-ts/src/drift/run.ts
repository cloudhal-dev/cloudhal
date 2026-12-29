/**
 * One budgeted run of the daily check (RFC-0059, amendment A6, #943): each site that has a new
 * snapshot since its last check, at most once a day, the one that waited longest first.
 *
 * **What a drifted tree gets, in this order:**
 * 1. A whole-site mark, in the batch that says the site was checked. From then on the next snapshot
 *    reads every node, whoever takes it, so the repair is certain even if this run dies here.
 * 2. A snapshot of its own row by {@link DRIFT_ACTOR}, which reads every node because of that mark
 *    and drops it. Only on the tree that drifted: when another snapshot lands first, that one or
 *    the one after it is the repair. Not for a site over the plan's `repairNodes` or
 *    `repairBodies` either, more than one job may do; its mark waits for the next snapshot, and
 *    the log says so.
 *
 * With the mark there the site is not judged again, so one drift is reported once. The wrong tree
 * itself stays as it is: history is not rewritten.
 *
 * A site whose check failed is asked again next hour, after the others of this run. Worker-safe.
 */
import type { Actor } from "@cloudhal/core-contracts";
import type { BlobStore, SqlDriver, SqlStatement } from "@cloudhal/storage";
import { SnapshotMovedError } from "../errors.ts";
import { GcMeter } from "../gc/state.ts";
import { wholeSitesMark } from "../node-marks.ts";
import { SiteGraphStore } from "../store.ts";
import { type Comparison, compareNewestTree, type DriftCount } from "./compare.ts";

/** Who takes the repairing snapshot; its changes keep their own authors (A3). */
export const DRIFT_ACTOR: Actor = { kind: "system", id: "sys_driftcheck", name: "Daily check" };

/** One run's limits. */
export interface DriftBudget {
  /** SQL statements, each one of a batch too. */
  readonly statements: number;
  readonly ms: number;
  /** The largest site a run takes the repairing snapshot of. */
  readonly repairNodes: number;
  /** The most bodies that snapshot may have to read and store. */
  readonly repairBodies: number;
}

/**
 * Per plan. The comparing happens in the database, so a site's size costs D1 rows and time, not the
 * Worker's CPU: 5,000 nodes are 17,400 rows read, 50,000 take 0.1 s. A repair is a snapshot, which reads every
 * ref in the Worker: 5 ms of CPU for 500 nodes and 100 ms for 20,000 (both on a warm Mac), of the
 * 10 ms a cron invocation has on Free, and more for each body it stores. The statements are Free's tick of 40, less its claim and its
 * heartbeat, as for the sweep (`GC_BUDGETS`).
 */
export const DRIFT_BUDGETS = {
  paid: { statements: 150, ms: 20_000, repairNodes: 20_000, repairBodies: 500 },
  free: { statements: 32, ms: 4_000, repairNodes: 500, repairBodies: 20 },
} as const satisfies Record<string, DriftBudget>;

/** Pick a site, compare, save: with a whole-site mark. */
const CHECK_STATEMENTS = 4;
/** The most a repair within `repairNodes` takes; `drift-job.test.ts` counts them. */
const REPAIR_STATEMENTS = 16;

/** Half an hour less than a day: an hourly job that is seconds late does not slip by an hour. */
const EVERY_MS = 23.5 * 3_600_000;
/**
 * A snapshot this much older than the last check counts as new: it may have landed after the check,
 * by a machine whose clock is behind. It costs at most one check more.
 */
const CLOCK_SLACK = "-15 minutes";

export type DriftRepair =
  /** The repairing snapshot is there. */
  | { readonly how: "snapshot"; readonly snapshotId: string }
  /** The next snapshot reads every node: another one landed first, or the site is too large. */
  | { readonly how: "next_snapshot"; readonly why: "moved" | "too_large" }
  /** The same, because taking it failed. */
  | { readonly how: "next_snapshot"; readonly why: "failed"; readonly error: string };

export type SiteCheck = { readonly siteId: string } & (
  | Exclude<Comparison, { state: "drift" }>
  | (Extract<Comparison, { state: "drift" }> & { readonly repair: DriftRepair })
  | { readonly state: "failed"; readonly error: string }
);

export interface DriftRunOptions {
  readonly sql: SqlDriver;
  readonly blobs: BlobStore;
  readonly budget: DriftBudget;
  readonly now?: Date | undefined;
  /** Milliseconds, for the time budget. */
  readonly clock?: (() => number) | undefined;
}

export interface DriftRunResult {
  readonly sites: readonly SiteCheck[];
  /** The budget ended the run, and sites still wait. */
  readonly more: boolean;
}

/** What this process counted, for `/api/metrics`. */
export type DriftCounts = Record<SiteCheck["state"], number>;
export const DRIFT_COUNTS: DriftCounts = {
  same: 0,
  drift: 0,
  skipped: 0,
  unreadable: 0,
  failed: 0,
};

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The site to check next, but none of `not`. One read. */
async function pickSite(
  sql: SqlDriver,
  now: number,
  not: readonly string[],
): Promise<string | undefined> {
  const row = await sql.get<{ id: string }>(
    `SELECT n.id FROM nodes AS n LEFT JOIN gc_state AS g ON g.site_id = n.id
WHERE n.kind = 'site' AND (g.tree_checked IS NULL OR g.tree_checked < ?)
  AND (SELECT max(created_at) FROM snapshots WHERE site_id = n.id)
    >= coalesce(strftime('%Y-%m-%dT%H:%M:%fZ', g.tree_checked, '${CLOCK_SLACK}'), '')
  AND n.id NOT IN (SELECT value FROM json_each(?))
ORDER BY g.tree_checked IS NOT NULL, g.tree_checked, n.id LIMIT 1`,
    [new Date(now - EVERY_MS).toISOString(), JSON.stringify(not)],
  );
  return row?.id;
}

/** The site was compared at `at`; nothing for a site deleted meanwhile. */
const checked = (siteId: string, at: string): SqlStatement => ({
  sql: `INSERT INTO gc_state (site_id, tree_checked) SELECT id, ? FROM nodes WHERE id = ? AND kind = 'site'
ON CONFLICT (site_id) DO UPDATE SET tree_checked = excluded.tree_checked`,
  params: [at, siteId],
});

const driftTotal = (drift: readonly DriftCount[]) => drift.reduce((n, d) => n + d.count, 0);

class DriftRun {
  readonly #sql: SqlDriver;
  readonly #store: SiteGraphStore;
  readonly #at: string;
  readonly #budget: DriftBudget;

  constructor(o: DriftRunOptions, meter: GcMeter, now: number) {
    this.#sql = meter.counted(o.sql);
    // A cron passes its scheduled time, and a snapshot is made at the present one.
    const present = () => new Date(meter.instant(now));
    this.#store = new SiteGraphStore({ sql: this.#sql, blobs: o.blobs, now: present });
    this.#at = new Date(now).toISOString();
    this.#budget = o.budget;
  }

  async site(siteId: string): Promise<SiteCheck> {
    try {
      const found = await compareNewestTree(this.#sql, siteId);
      const done = checked(siteId, this.#at);
      if (found.state !== "drift") {
        await this.#sql.run(done.sql, done.params);
        return { siteId, ...found };
      }
      await this.#sql.batch([wholeSitesMark({ siteId, at: this.#at }), done]);
      return { siteId, ...found, repair: await this.#repair(siteId, found) };
    } catch (e) {
      return { siteId, state: "failed", error: messageOf(e) };
    }
  }

  async #repair(
    siteId: string,
    found: Extract<Comparison, { state: "drift" }>,
  ): Promise<DriftRepair> {
    const { repairNodes, repairBodies } = this.#budget;
    if (found.nodes > repairNodes || found.fresh > repairBodies)
      return { how: "next_snapshot", why: "too_large" };
    const nodes = driftTotal(found.drift);
    try {
      const { id } = await this.#store.createSnapshot(siteId, {
        actor: DRIFT_ACTOR,
        reason: "manual",
        label: `Daily check: ${nodes} ${nodes === 1 ? "node" : "nodes"} put right`,
        onto: found.head,
      });
      return { how: "snapshot", snapshotId: id };
    } catch (e) {
      if (e instanceof SnapshotMovedError) return { how: "next_snapshot", why: "moved" };
      return { how: "next_snapshot", why: "failed", error: messageOf(e) };
    }
  }
}

/** One run (see the module comment). */
export async function runDriftCheck(o: DriftRunOptions): Promise<DriftRunResult> {
  const { statements, ms } = o.budget;
  const meter = new GcMeter(
    { statements, ms, objects: Number.POSITIVE_INFINITY, roots: 0 },
    o.clock,
  );
  const sql = meter.counted(o.sql);
  const now = (o.now ?? new Date()).getTime();
  const run = new DriftRun(o, meter, now);
  const sites: SiteCheck[] = [];
  const failed: string[] = [];
  while (meter.fits(CHECK_STATEMENTS + REPAIR_STATEMENTS)) {
    const siteId = await pickSite(sql, now, failed);
    if (siteId === undefined) return { sites, more: false };
    const site = await run.site(siteId);
    if (site.state === "failed") failed.push(siteId);
    DRIFT_COUNTS[site.state]++;
    sites.push(site);
  }
  return { sites, more: (await pickSite(sql, now, failed)) !== undefined };
}
