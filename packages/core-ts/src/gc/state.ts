/**
 * The sweep's bookkeeping (RFC-0059 3a-C, #767): limits, budgets, the per-site `gc_state` row
 * (lease, resume point, bucket watermark, report) and the meter a run spends. Worker-safe.
 */
import type { RunResult, SqlDriver, SqlStatement, SqlValue } from "@cloudhal/storage";
import type { GcPhaseMode } from "./mode.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** An object is a candidate only once it is older than this (`uploaded`, `created_at`). */
export const GC_GRACE_MS = DAY;
/**
 * How long after `deleted_at` a deleted body still refuses writers (the quarantine), and the least
 * its row stays `deleting`; the next pass after it drops the row. The guard measures it from the
 * writer's start (#876), so a writer that `head`ed the body before the delete is refused however
 * long it takes while the row is there; the 15 minutes cover the clocks of two machines, and a
 * pass that drops the row: they exceed the span from a request-bounded writer's `head` to its
 * commit (at most 5 minutes) three times.
 */
export const GC_QUARANTINE_MS = 15 * MINUTE;
/** Old render bundles (RFC-0010) go after this, except the published snapshot's. */
export const GC_BUNDLE_AGE_MS = 30 * DAY;
/** A site is swept again this long after its last pass finished. */
export const GC_PASS_EVERY_MS = DAY;
/** Decision 4: `publish` and `scheduled` snapshots this recent keep their packs. */
export const GC_PACK_ROOT_DAYS_MS = 30 * DAY;

/**
 * One run's limits. `objects` counts listed blobs and examined rows; `statements` the SQL
 * statements, each one of a batch too (our unit of work: D1 counts a batch as one query); `roots` the distinct trees the pack mark may hold
 * in memory: past it, the pack phase deletes nothing (and says so).
 */
export interface GcBudget {
  readonly objects: number;
  readonly ms: number;
  readonly statements: number;
  readonly roots: number;
}

/**
 * `GC_MAX_OBJECTS` and `GC_MAX_MS` per plan (RFC-0059 §8). Free's run is one job of a tick, so its
 * statements fit the tick's own 40 beside the claim and the finish, and it stops at half the
 * tick's 8 s. D1 would allow more (1,000 queries an invocation, 2026-12-28); a cron tick's 10 ms
 * of CPU and the 100,000 rows written a day would not.
 */
export const GC_BUDGETS = {
  paid: { objects: 5_000, ms: 20_000, statements: 150, roots: 200 },
  free: { objects: 500, ms: 4_000, statements: 24, roots: 24 },
} as const satisfies Record<string, GcBudget>;

/** The steps of a pass, in order; `packs` and `index` both follow `CLOUDHAL_GC`'s `packs`. */
export const GC_STEPS = ["buckets", "packs", "index", "bundles", "bodies", "media"] as const;
export type GcStep = (typeof GC_STEPS)[number];

/** What one step did in a pass (summed over its runs). */
export interface GcStepReport {
  mode: GcPhaseMode;
  /** Objects or rows looked at. */
  examined: number;
  /** Not live and past the grace: marked (and, `on`, deleted unless the re-check kept them). */
  candidates: number;
  /** Marks the re-check dropped: live again since they were marked. */
  kept: number;
  deleted: number;
  /** Bytes of the candidates (deleted ones, `on`). */
  bytes: number;
  /**
   * Why the step deleted nothing (`roots_over_budget`, `index_root_unreadable`, `no_age`; for
   * media, `mediaSkipReason`'s reasons).
   */
  skipped?: string;
  done: boolean;
}

export interface GcReport {
  started: string;
  finished?: string;
  /** `describeGcModes` of the pass. */
  modes: string;
  /** The whole site was skipped (`legacy_snapshots`, `bucket_blobs_pending`). */
  skipped?: string;
  steps: Partial<Record<GcStep, GcStepReport>>;
}

export const emptyStep = (mode: GcPhaseMode): GcStepReport => ({
  mode,
  examined: 0,
  candidates: 0,
  kept: 0,
  deleted: 0,
  bytes: 0,
  done: false,
});

export interface GcStateRow {
  readonly site_id: string;
  readonly phase: string | null;
  readonly cursor: string | null;
  /**
   * The bucket watermark: every `snapshot_buckets` row with `created_at` below it was found
   * reachable once. Only the squash drops a tree (3b, `../squash/fold.ts`), and it inserts that
   * tree's buckets into `gc_objects` as `marked`: they are below the watermark.
   */
  readonly buckets_checked: string | null;
  readonly swept_at: string | null;
  readonly report: string | null;
  /** 1 when an import in pages left rows behind (`import-pages/`). */
  readonly staged: number;
}

/** The statement fragment every later sweep statement carries: our lease still holds. */
export function leased(siteId: string, token: string): SqlStatement {
  return {
    sql: "EXISTS (SELECT 1 FROM gc_state WHERE site_id = ? AND lease_token = ?)",
    params: [siteId, token],
  };
}

const iso = (ms: number) => new Date(ms).toISOString();

/**
 * The site to sweep: `siteId` when given (due or not), else the one whose last pass is oldest
 * (never swept first) among those mid-pass or swept more than {@link GC_PASS_EVERY_MS} ago and not
 * leased. One read; undefined when no site is due.
 */
export async function pickSite(
  sql: SqlDriver,
  now: number,
  siteId?: string,
): Promise<GcStateRow | undefined> {
  const columns =
    "n.id AS site_id, g.phase, g.cursor, g.buckets_checked, g.swept_at, g.report, EXISTS (SELECT 1 FROM site_imports i WHERE i.site_id = n.id) AS staged FROM nodes n LEFT JOIN gc_state g ON g.site_id = n.id";
  if (siteId)
    return sql.get<GcStateRow & Record<string, unknown>>(
      `SELECT ${columns} WHERE n.id = ? AND n.kind = 'site'`,
      [siteId],
    );
  return sql.get<GcStateRow & Record<string, unknown>>(
    `SELECT ${columns}
WHERE n.kind = 'site' AND (g.lease_until IS NULL OR g.lease_until < ?)
  AND (g.phase IS NOT NULL OR g.swept_at IS NULL OR g.swept_at < ?)
ORDER BY g.swept_at IS NOT NULL, g.swept_at, n.id LIMIT 1`,
    [iso(now), iso(now - GC_PASS_EVERY_MS)],
  );
}

/** Takes the site's lease until `until` (a CAS on `lease_until`); false when another run holds it. */
export async function takeLease(
  sql: SqlDriver,
  siteId: string,
  o: { token: string; now: number; until: number },
): Promise<boolean> {
  const [, taken] = await sql.batch([
    { sql: "INSERT OR IGNORE INTO gc_state (site_id) VALUES (?)", params: [siteId] },
    {
      sql: "UPDATE gc_state SET lease_token = ?, lease_until = ? WHERE site_id = ? AND (lease_until IS NULL OR lease_until < ?)",
      params: [o.token, iso(o.until), siteId, iso(o.now)],
    },
  ]);
  return taken?.changes === 1;
}

/** Saves where the pass stands and gives the lease up (the next run takes it again). */
export function saveStatement(
  siteId: string,
  token: string,
  o: { phase: GcStep; cursor: string | undefined; report: GcReport },
): SqlStatement {
  return {
    sql: "UPDATE gc_state SET phase = ?, cursor = ?, report = ?, lease_token = NULL, lease_until = NULL WHERE site_id = ? AND lease_token = ?",
    params: [o.phase, o.cursor ?? null, JSON.stringify(o.report), siteId, token],
  };
}

/** Ends the pass: no phase, `swept_at` now, the report, the lease given up. */
export function finishStatement(
  siteId: string,
  token: string,
  o: { now: number; report: GcReport },
): SqlStatement {
  return {
    sql: "UPDATE gc_state SET phase = NULL, cursor = NULL, swept_at = ?, report = ?, lease_token = NULL, lease_until = NULL WHERE site_id = ? AND lease_token = ?",
    params: [iso(o.now), JSON.stringify(o.report), siteId, token],
  };
}

/** Gives the lease up without touching the rest (a run that failed). */
export function releaseStatement(siteId: string, token: string): SqlStatement {
  return {
    sql: "UPDATE gc_state SET lease_token = NULL, lease_until = NULL WHERE site_id = ? AND lease_token = ?",
    params: [siteId, token],
  };
}

/**
 * Why the whole site is skipped, or undefined: a snapshot without a tree (decision 3: retained
 * history the sweep cannot read) or a bucket whose `bucket_blobs` rows are not recorded yet
 * (decision 1: media roots incomplete). Both read partial indexes. One read.
 */
export async function skipReason(sql: SqlDriver, siteId: string): Promise<string | undefined> {
  const row = await sql.get<{ legacy: number; pending: number }>(
    `SELECT EXISTS (SELECT 1 FROM snapshots WHERE site_id = ? AND root IS NULL) AS legacy,
  EXISTS (SELECT 1 FROM snapshot_buckets WHERE site_id = ? AND blobs IS NULL) AS pending`,
    [siteId, siteId],
  );
  if (row?.legacy) return "legacy_snapshots";
  if (row?.pending) return "bucket_blobs_pending";
  return undefined;
}

/**
 * Why media is not collected, or undefined (#769). Buckets are a snapshot's only media root once
 * `snapshot_blobs` is no longer read, so on top of `skipReason` a snapshot whose tree could not be built
 * (`root = 'invalid'`, migration 0049's partial index) holds the site's media back. Only media:
 * nothing else the sweep removes depends on such a row. One read.
 */
export async function mediaSkipReason(sql: SqlDriver, siteId: string): Promise<string | undefined> {
  const row = await sql.get<{ legacy: number; invalid: number; pending: number }>(
    `SELECT EXISTS (SELECT 1 FROM snapshots WHERE site_id = ? AND root IS NULL) AS legacy,
  EXISTS (SELECT 1 FROM snapshots WHERE site_id = ? AND root = 'invalid') AS invalid,
  EXISTS (SELECT 1 FROM snapshot_buckets WHERE site_id = ? AND blobs IS NULL) AS pending`,
    [siteId, siteId, siteId],
  );
  if (row?.legacy) return "legacy_snapshots";
  if (row?.invalid) return "invalid_snapshots";
  if (row?.pending) return "bucket_blobs_pending";
  return undefined;
}

/**
 * What a run may still spend: statements (counted by the driver it hands out), objects, time.
 * Steps ask `fits` before each page, so a run stops between pages with its cursor saved.
 */
export class GcMeter {
  readonly budget: GcBudget;
  readonly #clock: () => number;
  readonly #started: number;
  #statements = 0;
  #objects = 0;

  constructor(budget: GcBudget, clock: () => number = () => Date.now()) {
    this.budget = budget;
    this.#clock = clock;
    this.#started = clock();
  }

  get statements(): number {
    return this.#statements;
  }

  get objects(): number {
    return this.#objects;
  }

  /** Objects left (at least 0). */
  objectsLeft(): number {
    return Math.max(0, this.budget.objects - this.#objects);
  }

  /**
   * The present instant of a run whose `now` is given: never before `now` plus what the run took,
   * nor before the wall clock. A cron passes its scheduled time, and a tick can arrive late.
   */
  instant(now: number): number {
    const at = this.#clock();
    return Math.max(now + at - this.#started, at);
  }

  spend(objects: number): void {
    this.#objects += objects;
  }

  /** Whether `statements` more (a page's worth, plus the save at the end) fit, and time is left. */
  fits(statements: number): boolean {
    return (
      this.#statements + statements + 1 <= this.budget.statements &&
      this.#objects < this.budget.objects &&
      this.#clock() - this.#started < this.budget.ms
    );
  }

  /** `sql` with every statement counted. */
  counted(sql: SqlDriver): SqlDriver {
    const count = (n: number) => {
      this.#statements += n;
    };
    return {
      name: sql.name,
      get: <T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) => {
        count(1);
        return sql.get<T>(q, p);
      },
      all: <T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) => {
        count(1);
        return sql.all<T>(q, p);
      },
      run: (q: string, p?: readonly SqlValue[]): Promise<RunResult> => {
        count(1);
        return sql.run(q, p);
      },
      batch: (s: readonly SqlStatement[]) => {
        count(s.length);
        return sql.batch(s);
      },
      exec: (q: string) => sql.exec(q),
      // The driver belongs to the caller.
      close: async () => {},
    };
  }
}
