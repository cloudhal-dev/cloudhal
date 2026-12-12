/**
 * The sweep's state as `GET /api/admin/gc` and `cloudhal gc` show it (RFC-0059 3a-C, #767): per
 * site, the pass under way, the last finished pass, its report and the marks standing. Two reads.
 * Worker-safe.
 */
import type { SqlDriver } from "@cloudhal/storage";
import { IMPORT_HOLD_PREFIX } from "./import-hold.ts";
import type { GcReport } from "./state.ts";

export interface GcSiteState {
  readonly siteId: string;
  /** The step a pass under way resumes at; null between passes. */
  readonly phase: string | null;
  readonly sweptAt: string | null;
  readonly bucketsChecked: string | null;
  readonly leasedUntil: string | null;
  /** Who holds (or last held) the lease: a sweep run, or a sync import's hold (`import-hold.ts`). */
  readonly leasedBy: "sweep" | "import" | null;
  readonly report: GcReport | null;
  /** Rows of `gc_objects` by `<kind>:<state>` (`body:deleting` includes the quarantine). */
  readonly marks: Readonly<Record<string, number>>;
}

/** Every site the sweep has looked at, or only `siteId`. */
export async function gcStates(sql: SqlDriver, siteId?: string): Promise<GcSiteState[]> {
  const where = siteId ? "WHERE site_id = ?" : "";
  const params = siteId ? [siteId] : [];
  const rows = await sql.all<{
    site_id: string;
    phase: string | null;
    swept_at: string | null;
    buckets_checked: string | null;
    lease_until: string | null;
    lease_token: string | null;
    report: string | null;
  }>(
    `SELECT site_id, phase, swept_at, buckets_checked, lease_until, lease_token, report FROM gc_state ${where} ORDER BY site_id`,
    params,
  );
  const counts = await sql.all<{ site_id: string; kind: string; state: string; n: number }>(
    `SELECT site_id, kind, state, count(*) AS n FROM gc_objects ${where} GROUP BY site_id, kind, state`,
    params,
  );
  return rows.map((r) => ({
    siteId: r.site_id,
    phase: r.phase,
    sweptAt: r.swept_at,
    bucketsChecked: r.buckets_checked,
    leasedUntil: r.lease_until,
    leasedBy: r.lease_token
      ? r.lease_token.startsWith(IMPORT_HOLD_PREFIX)
        ? "import"
        : "sweep"
      : null,
    report: r.report ? (JSON.parse(r.report) as GcReport) : null,
    marks: Object.fromEntries(
      counts.filter((c) => c.site_id === r.site_id).map((c) => [`${c.kind}:${c.state}`, c.n]),
    ),
  }));
}
