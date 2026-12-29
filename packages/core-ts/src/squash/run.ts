/**
 * One budgeted run of the squash (RFC-0059 §4.4, #677): one site whose person switched it on.
 *
 * A pass reads the site's snapshots older than `after` once, a page at a time from
 * `gc_state.squash_cursor`, folds each group (`rules.ts`, `fold.ts`) and moves the cursor; the next
 * pass, a day later, goes on from there. The cursor never goes back, so one pass judges a
 * snapshot: one that something named then keeps its tree for good.
 *
 * **Where a run that ends inside a page stops** (#973). The groups are judged in the order they
 * start, and the cursor goes to the last instant before the first group that was not judged. So no
 * group is split by it, however the groups overlap, and it gets past the ones that may not fold,
 * which a page read again would only offer again. Part of a judged group may lie after the cursor:
 * the next run passes over what folded and asks once more for what did not. Every run judges at
 * least one group, so every run gets further. One case needs a rule of its own: nothing folded, and
 * the next group starts in the same instant as the first. Then the cursor goes past that instant,
 * and the snapshots taken in it keep their trees.
 *
 * - **A run that dies** between a fold and the cursor's write leaves whole folds behind and the
 *   cursor where it was: the next run reads the page again and passes over what is folded.
 * - **The setting changes** during a run: a fold and the cursor's write both ask for the setting
 *   the run read, so nothing folds, nothing counts as judged, and the run ends. Between two runs:
 *   the next one goes on from the cursor with the new age.
 *
 * The site's `gc_state` lease is taken for the run, so a squash never runs beside a sweep (whose
 * one live set per run counts on no tree being dropped meanwhile), an import or another squash;
 * every write carries it. Worker-safe.
 */
import type { Actor } from "@cloudhal/core-contracts";
import type { SqlDriver, SqlStatement } from "@cloudhal/storage";
import {
  GC_BUDGETS,
  GC_PASS_EVERY_MS,
  type GcBudget,
  GcMeter,
  leased,
  releaseStatement,
  takeLease,
} from "../gc/state.ts";
import { foldStatements } from "./fold.ts";
import { type SquashPageGroup, type SquashRow, squashAfterMs, squashGroups } from "./rules.ts";

/** Snapshots read a page. */
const PAGE = 500;
/** The page, its runs and the cursor. */
const PAGE_STATEMENTS = 3;
const FOLD_STATEMENTS = 2;
/** An audit row is written after its snapshot: how far around the page its run is looked for. */
const AUDIT_SLACK_MS = 10 * 60_000;
const AUDIT_SLACK = "+10 minutes";

export interface SquashRunOptions {
  readonly sql: SqlDriver;
  readonly budget?: GcBudget | undefined;
  readonly now?: Date | undefined;
  /** This site, due or not. */
  readonly siteId?: string | undefined;
  readonly clock?: (() => number) | undefined;
  readonly token?: string | undefined;
  /** Snapshots a page (tests). */
  readonly page?: number | undefined;
}

export interface SquashRunResult {
  /** The site the run took; undefined when none has the setting and is due. */
  readonly siteId?: string;
  /** A sweep, an import or another squash holds the site. */
  readonly busy?: boolean;
  /** The pass is not finished: run again. */
  readonly more: boolean;
  /** Snapshots folded, and how many snapshots they went into. */
  readonly folded: number;
  readonly targets: number;
}

type SiteState = { site_id: string; after: string; cursor: string | null };

const iso = (ms: number) => new Date(ms).toISOString();
const newToken = () =>
  `squash_${Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("")}`;

/** The site to squash: the given one, or the one whose last pass is oldest among those due. */
function pickSite(sql: SqlDriver, now: number, siteId: string | undefined) {
  const due = siteId
    ? "n.id = ?"
    : "(g.lease_until IS NULL OR g.lease_until < ?) AND (g.squashed_at IS NULL OR g.squashed_at < ?)";
  return sql.get<SiteState>(
    `SELECT n.id AS site_id, json_extract(n.body, '$.history.squash.after') AS after, g.squash_cursor AS cursor
FROM nodes n LEFT JOIN gc_state g ON g.site_id = n.id
WHERE n.kind = 'site' AND json_extract(n.body, '$.history.squash.after') IS NOT NULL AND ${due}
ORDER BY g.squashed_at IS NOT NULL, g.squashed_at, n.id LIMIT 1`,
    siteId ? [siteId] : [iso(now), iso(now - GC_PASS_EVERY_MS)],
  );
}

type PageRow = {
  id: string;
  created_at: string;
  reason: string | null;
  label: string | null;
  actor: string | null;
  metadata: string | null;
  published: number | null;
  has_tree: number;
  settled: number;
  authors: string | null;
};

/**
 * The first two authors of a snapshot's changes, read only for one that may fold. The rows are
 * written with the snapshot and never change, so the fold's own UPDATE need not ask again.
 */
const AUTHORS = `CASE WHEN s.reason = 'agentMutation' AND s.published = 0 AND s.tree IS NOT NULL THEN (
    SELECT json_group_array(a.who) FROM (
      SELECT DISTINCT json_extract(h.actor, '$.kind') || ' ' || json_extract(h.actor, '$.id') AS who
      FROM node_history h WHERE h.snapshot_id = s.id LIMIT 2) a) END`;

/**
 * The runs that name the page's snapshots. A call that found its change recorded already names the
 * site's newest snapshot at that time, so one is named until the next one is there: the window ends
 * with the snapshot after the page, or now.
 */
const RUNS = `SELECT DISTINCT snapshot_id, run_id FROM audit
WHERE site_id = ? AND at >= ? AND snapshot_id IS NOT NULL AND run_id IS NOT NULL
  AND at <= strftime('%Y-%m-%dT%H:%M:%fZ', coalesce(
    (SELECT min(created_at) FROM snapshots WHERE site_id = ? AND created_at > ?), ?), ?)`;

/** A JSON column read as an object; null for anything else. */
function object<T>(text: string | null): T | null {
  if (text === null) return null;
  const value = JSON.parse(text) as unknown;
  return typeof value === "object" ? (value as T) : null;
}

/** The snapshots after `cursor` and before `line`, oldest first, with the runs that took them. */
async function readPage(
  sql: SqlDriver,
  o: { siteId: string; cursor: string; line: string; limit: number; now: number },
): Promise<{ rows: SquashRow[]; last: boolean; end: string | undefined }> {
  const found = await sql.all<PageRow>(
    `SELECT s.id, s.created_at, s.reason,
  CASE WHEN json_valid(s.body) THEN json_extract(s.body, '$.label') END AS label,
  CASE WHEN json_valid(s.body) THEN json_extract(s.body, '$.actor') END AS actor,
  CASE WHEN json_valid(s.body) THEN json_extract(s.body, '$.metadata') END AS metadata,
  s.published, s.tree IS NOT NULL AS has_tree,
  (s.squashed_into IS NOT NULL OR EXISTS (
    SELECT 1 FROM snapshots m WHERE m.site_id = s.site_id AND m.squashed_into = s.id)) AS settled,
  ${AUTHORS} AS authors
FROM snapshots s WHERE s.site_id = ? AND s.created_at > ? AND s.created_at < ?
ORDER BY s.created_at, s.rowid LIMIT ?`,
    [o.siteId, o.cursor, o.line, o.limit],
  );
  const last = found.length < o.limit;
  let page = found;
  const newest = found.at(-1)?.created_at;
  // The cursor is an instant: a full page leaves its last one to the next, which reads all of it.
  if (!last && found[0]?.created_at !== newest) page = found.filter((r) => r.created_at !== newest);
  const end = page.at(-1)?.created_at;
  if (page.length === 0 || end === undefined) return { rows: [], last, end };
  const runs = await sql.all<{ snapshot_id: string; run_id: string }>(RUNS, [
    o.siteId,
    iso(Date.parse(page[0]?.created_at as string) - AUDIT_SLACK_MS),
    o.siteId,
    end,
    iso(o.now),
    AUDIT_SLACK,
  ]);
  const runsOf = Map.groupBy(runs, (r) => r.snapshot_id);
  const rows = page.map(
    (r): SquashRow => ({
      id: r.id,
      createdAt: r.created_at,
      reason: r.reason,
      label: r.label,
      actor: object<Actor>(r.actor),
      metadata: object<Record<string, string>>(r.metadata),
      published: r.published,
      hasTree: r.has_tree === 1,
      settled: r.settled === 1,
      authors: r.authors === null ? [] : (JSON.parse(r.authors) as string[]),
      runIds: (runsOf.get(r.id) ?? []).map((x) => x.run_id),
    }),
  );
  return { rows, last, end };
}

/** The run as its statements name it; `after` is the setting it read. */
interface Held {
  readonly siteId: string;
  readonly token: string;
  readonly after: string;
  readonly now: number;
}

/**
 * Folds the groups in turn until the budget ends, the first one always: its statements are in what
 * the page asked for, so only the time can be up.
 */
async function foldGroups(
  sql: SqlDriver,
  meter: GcMeter,
  groups: readonly SquashPageGroup[],
  o: Held,
): Promise<{ judged: number; folded: number; targets: number }> {
  let judged = 0;
  let folded = 0;
  let targets = 0;
  for (const group of groups) {
    if (judged > 0 && !meter.fits(FOLD_STATEMENTS + 1)) break;
    const fold = foldStatements({ ...group, ...o, now: new Date(o.now) });
    const changes = (await sql.batch(fold))[1]?.changes ?? 0;
    folded += changes;
    if (changes > 0) targets++;
    judged++;
  }
  return { judged, folded, targets };
}

/** The cursor of a run that judged the groups from `first` up to `next` (see the module comment). */
function cursorBefore(
  next: SquashPageGroup,
  o: { rows: readonly SquashRow[]; first: SquashPageGroup | undefined; folded: number },
): string | undefined {
  if (o.folded === 0 && o.first?.from === next.from) return next.from;
  return o.rows.findLast((r) => r.createdAt < next.from)?.createdAt;
}

/**
 * Saves the cursor, unless the lease or the setting `after` is gone; `done` also ends the pass. The
 * lease is kept for the rest of the run.
 */
function saveCursor(o: Held, cursor: string, done: boolean): SqlStatement {
  const lease = leased(o.siteId, o.token);
  return {
    sql: `UPDATE gc_state SET squash_cursor = ?${done ? ", squashed_at = ?" : ""} WHERE site_id = ? AND ${lease.sql}
  AND EXISTS (SELECT 1 FROM nodes n WHERE n.id = ? AND n.kind = 'site'
    AND json_extract(n.body, '$.history.squash.after') = ?)`,
    params: [
      cursor,
      ...(done ? [iso(o.now)] : []),
      o.siteId,
      ...(lease.params ?? []),
      o.siteId,
      o.after,
    ],
  };
}

/** One run (see the module comment). */
export async function runSquash(o: SquashRunOptions): Promise<SquashRunResult> {
  const budget = o.budget ?? GC_BUDGETS.free;
  const meter = new GcMeter(budget, o.clock);
  const sql = meter.counted(o.sql);
  const now = (o.now ?? new Date()).getTime();
  const site = await pickSite(sql, now, o.siteId);
  const age = site && squashAfterMs(site.after);
  if (!site || age === undefined) return { more: false, folded: 0, targets: 0 };
  const siteId = site.site_id;
  const token = o.token ?? newToken();
  const held: Held = { siteId, token, after: site.after, now };
  const until = now + Math.max(60_000, 3 * budget.ms);
  if (!(await takeLease(sql, siteId, { token, now, until })))
    return { siteId, busy: true, more: true, folded: 0, targets: 0 };
  let folded = 0;
  let targets = 0;
  let done = false;
  try {
    // Read again under the lease: a run that just ended may have moved it.
    const state = await sql.get<{ cursor: string | null }>(
      "SELECT squash_cursor AS cursor FROM gc_state WHERE site_id = ?",
      [siteId],
    );
    let cursor = state?.cursor ?? "";
    const line = iso(now - age);
    while (!done && meter.fits(PAGE_STATEMENTS + FOLD_STATEMENTS)) {
      const page = await readPage(sql, { siteId, cursor, line, limit: o.page ?? PAGE, now });
      const groups = squashGroups(page.rows);
      const run = await foldGroups(sql, meter, groups, held);
      folded += run.folded;
      targets += run.targets;
      const { rows } = page;
      meter.spend(rows.length);
      const next = groups[run.judged];
      const end = next
        ? cursorBefore(next, { rows, first: groups[0], folded: run.folded })
        : page.end;
      cursor = end ?? cursor;
      const ends = !next && page.last;
      const [saved] = await sql.batch([saveCursor(held, cursor, ends)]);
      if (next || saved?.changes === 0) break;
      done = ends;
    }
  } finally {
    await o.sql.batch([releaseStatement(siteId, token)]).catch(() => {});
  }
  return { siteId, more: !done, folded, targets };
}
