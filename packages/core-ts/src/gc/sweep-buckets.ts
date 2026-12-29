/**
 * The bucket step (RFC-0059 3a-C, #767), SQL only. A `snapshot_buckets` record is live while a
 * snapshot's manifest (`snapshots.tree`) or a sub-manifest such a manifest reaches lists it.
 *
 * - **Watermark.** Records are verified once: candidates are rows with
 *   `buckets_checked ≤ created_at < now − grace` that nothing reaches, read in pages by
 *   `(created_at, hash)`. When the window is read through, `buckets_checked` moves to the grace
 *   line. Only the squash (3b, `../squash/`) drops a tree, and it inserts that tree's buckets as
 *   `marked` (kind `bucket`) in the same batch, which this step settles whatever their age.
 * - **An idle run reads no manifest** (#904). With no standing `bucket` mark and no record in the
 *   window there is nothing to judge, so one UPDATE under the lease (`moveIfIdle`) moves the
 *   watermark and the step is done. Its condition is part of the statement, so it is judged at the
 *   instant the watermark moves, and it deletes nothing: at worst a record is never checked. It
 *   passes over no more than the full step does, whose watermark also moves after its last page:
 *   - a writer that reuses or adds a record stamps it now, above the grace line: the next window
 *     has it. One stamped older (the tree backfill's) that lands before the UPDATE is in the window
 *     and the run reads the live set; after it, it stays below the watermark, unchecked and kept;
 *   - an import's records are stamped now too, and its hold is the lease, so no sweep runs then;
 *   - a squash marks in the batch that drops the tree, under this same lease: before this run its
 *     marks stand and are settled, after it they wait for the next one;
 *   - a run that outlived its lease (another sweep or a squash has the site) changes no row here
 *     and goes on as a full run, whose every write is refused the same way;
 *   - a clock that moved back leaves the window empty and takes the watermark back with it, as the
 *     full step does: records are checked again, none is passed over.
 * - **A usual run reads the manifests of its window** (#968). A record is stamped as its snapshot is
 *   written, so the snapshots of the window's own time nearly always hold every record in it. One
 *   UPDATE under the lease (`moveIfHeld`) reads those manifests alone, an hour more on each side,
 *   and moves the watermark if they reach every record of the window and no `bucket` mark stands.
 *   It deletes nothing. The snapshots it reads are some of those the full step reads, so what they
 *   reach is live: reading too few can only leave a record unproven, and then the step goes on as
 *   if this had not run. The hour is for that alone, never for safety: a snapshot is stamped
 *   seconds before its records, and clocks differ. What holds for the idle run holds here, and:
 *   - a record that lands while the statement runs lands before it or after it: SQLite writes one at
 *     a time. Before, the statement sees it, and its snapshot, which is in the same batch;
 *   - the tree backfill stamps a record as old as its snapshot, so the window has both or neither;
 *   - an import stamps its records now, and its snapshots keep their time: they are not in the
 *     window, so the run is a full one. One that died between two batches leaves records that
 *     nothing names, and those are never proven;
 *   - a sub-manifest is followed to the buckets it lists, as in the full read. One that is missing
 *     proves nothing about them;
 *   - a squash's marks stand until a full run has settled them, whatever their age;
 *   - with no watermark, or one more than a week behind (`HELD_MAX_MS`), it is not tried: the
 *     window may be most of the history, and reading it first saves nothing.
 *   When it proves nothing, the manifests of the window were read on top of the full read: a day's
 *   after a daily pass, a week's at most. It is not tried where that is known before: with a mark
 *   standing the statement stops before the manifests, and a run that resumes a pass goes straight
 *   to the full read, so one that had no time left after both reads is not followed by another.
 * - **One live set a run.** Reading every manifest is the step's cost (≈0.65 s for 3,000
 *   snapshots of ≈230 buckets on SQLite), so a run that has to reads it once, with the
 *   snapshots' rowid high-water mark first, and judges its pages against it in memory. Marks
 *   standing from earlier runs that the set reaches are dropped at once.
 * - **The re-check and the delete read only the delta**: the manifests of snapshots added since
 *   the high-water mark (`rowid` above it, or written in the last hour by their own clock, which
 *   also covers a deleted site lowering the table's top rowid). No tree changes meanwhile (the
 *   squash takes the same lease), so the set read once plus the delta is every manifest at the
 *   delete. The delete batch carries the
 *   delta itself, with `created_at < grace` and its `bucket_blobs` rows. A writer that reuses a
 *   record refreshes its `created_at` (the upsert in `snapshot-tree-sql.ts`), so the condition
 *   fails for it.
 * - `report` marks and re-checks, and deletes nothing.
 * Worker-safe.
 */
import type { SqlStatement } from "@cloudhal/storage";
import { GC_GRACE_MS, leased } from "./state.ts";
import type { StepContext, StepResult } from "./sweep-blobs.ts";

/**
 * `WITH … live(hash)`: every record the manifests of `snapshots s WHERE <where>` list or reach
 * (params: theirs, siteId). The squash marks the buckets of the trees it drops with it.
 */
export const reachedBuckets = (where: string) => `WITH top AS (
  SELECT json_extract(e.value, '$[1]') AS hash, json_extract(e.value, '$[4]') AS depth
  FROM snapshots s, json_each(s.tree, '$.buckets') e WHERE ${where}
), live(hash) AS (
  SELECT hash FROM top
  UNION
  SELECT json_extract(e.value, '$[1]') FROM snapshot_buckets r, json_each(r.body, '$.buckets') e
  WHERE r.site_id = ? AND r.hash IN (SELECT hash FROM top WHERE depth = 2)
)`;
const ALL = reachedBuckets("s.site_id = ? AND s.tree IS NOT NULL");
/** Params: siteId, high-water rowid, since (ISO), siteId. */
const DELTA = reachedBuckets(
  "s.site_id = ? AND s.tree IS NOT NULL AND (s.rowid > ? OR s.created_at >= ?)",
);
const NOT_LIVE = "NOT IN (SELECT hash FROM live WHERE hash IS NOT NULL)";

/** Params: siteId, from (ISO), to (ISO), siteId. */
const WINDOW = reachedBuckets(
  "s.site_id = ? AND s.tree IS NOT NULL AND s.created_at >= ? AND s.created_at < ?",
);

/** Rows read a page: only `(created_at, hash, length)`, judged in memory. */
const PAGE = 1000;
/** The idle check and the window's. */
const IDLE_STATEMENTS = 2;
/** A page read and its marks. */
const PAGE_STATEMENTS = 2;
/** The closing statements (re-check, count, delete, rows, marks, watermark). */
const CLOSE_STATEMENTS = 6;
/** The clock allowance of the delta and the window (writers' `created_at` against each other's). */
const CLOCK_MS = 3_600_000;
/** The longest window whose own manifests are read first: past it they may be most of them. */
const HELD_MAX_MS = 7 * 24 * 3_600_000;

const iso = (ms: number) => new Date(ms).toISOString();
const TAB = "\t";

function parseCursor(cursor: string | undefined, checked: string): [string, string] {
  const at = cursor?.indexOf(TAB) ?? -1;
  return cursor && at >= 0 ? [cursor.slice(0, at), cursor.slice(at + 1)] : [checked, ""];
}

interface LiveSet {
  readonly hashes: ReadonlySet<string>;
  /** `DELTA`'s params after the site id. */
  readonly delta: readonly [number, string];
}

/** The high-water mark, then every live record (two reads); drops standing marks it reaches. */
async function readLive(ctx: StepContext): Promise<LiveSet> {
  const { sql, siteId } = ctx;
  const top = await sql.get<{ r: number | null }>("SELECT max(rowid) AS r FROM snapshots");
  const rows = await sql.all<{ hash: string | null }>(`${ALL} SELECT hash FROM live`, [
    siteId,
    siteId,
  ]);
  const hashes = new Set<string>();
  for (const r of rows) if (r.hash) hashes.add(r.hash);
  return { hashes, delta: [top?.r ?? 0, iso(ctx.now - CLOCK_MS)] };
}

/** Runs the bucket step from `cursor`; `checked` is the site's `buckets_checked`. */
export async function sweepBuckets(
  ctx: StepContext,
  o: { readonly cursor?: string | undefined; readonly checked: string | null },
): Promise<StepResult> {
  const { sql, siteId, meter, report } = ctx;
  const grace = iso(ctx.now - GC_GRACE_MS);
  let [after, afterHash] = parseCursor(o.cursor, o.checked ?? "");
  const g = leased(siteId, ctx.token);
  if (!meter.fits(IDLE_STATEMENTS + 2 + PAGE_STATEMENTS + CLOSE_STATEMENTS))
    return { done: false, cursor: `${after}${TAB}${afterHash}` };
  const window = { grace, checked: o.checked ?? "" };
  if (await moveIfIdle(ctx, window)) return { done: true };
  const recent = Date.parse(grace) - Date.parse(window.checked) <= HELD_MAX_MS; // not without one
  if (o.cursor === undefined && recent && (await moveIfHeld(ctx, window))) return { done: true };
  const live = await readLive(ctx);
  report.kept += await dropStanding(ctx, live, g);
  for (;;) {
    if (!meter.fits(PAGE_STATEMENTS + CLOSE_STATEMENTS))
      return { done: false, cursor: `${after}${TAB}${afterHash}` };
    const rows = await sql.all<{ hash: string; created_at: string; bytes: number }>(
      `SELECT hash, created_at, length(body) AS bytes FROM snapshot_buckets
WHERE site_id = ? AND created_at < ? AND (created_at, hash) > (?, ?)
ORDER BY created_at, hash LIMIT ?`,
      [siteId, grace, after, afterHash, PAGE],
    );
    const dead = rows.filter((r) => !live.hashes.has(r.hash));
    meter.spend(dead.length);
    report.examined += dead.length;
    if (dead.length > 0) await sql.batch([markRows(ctx, dead, g)]);
    const last = rows[rows.length - 1];
    if (last) {
      after = last.created_at;
      afterHash = last.hash;
    }
    if (rows.length < PAGE) break;
  }
  return settleStep(ctx, { grace, live, g });
}

/**
 * Moves the watermark to the grace line if no `bucket` mark stands and no record lies between the
 * two, in one statement under the lease; false when there is something to check (or the lease is
 * gone). The window starts at the watermark, not at a resumed cursor: a pass that stopped inside a
 * window goes on with the live set.
 */
async function moveIfIdle(
  ctx: StepContext,
  o: { grace: string; checked: string },
): Promise<boolean> {
  const { siteId } = ctx;
  const [moved] = await ctx.sql.batch([
    {
      sql: `UPDATE gc_state SET buckets_checked = ? WHERE site_id = ? AND lease_token = ?
  AND NOT EXISTS (SELECT 1 FROM gc_objects WHERE site_id = ? AND kind = 'bucket' AND state = 'marked')
  AND NOT EXISTS (SELECT 1 FROM snapshot_buckets WHERE site_id = ? AND created_at >= ? AND created_at < ?)`,
      params: [o.grace, siteId, ctx.token, siteId, siteId, o.checked, o.grace],
    },
  ]);
  return moved?.changes === 1;
}

/**
 * Moves the watermark to the grace line if no `bucket` mark stands and the manifests written in the
 * window's own time reach every record in it, in one statement under the lease; false when that is
 * not proven (or the lease is gone).
 */
async function moveIfHeld(
  ctx: StepContext,
  o: { grace: string; checked: string },
): Promise<boolean> {
  const { siteId } = ctx;
  const from = iso(Date.parse(o.checked) - CLOCK_MS);
  const to = iso(Date.parse(o.grace) + CLOCK_MS);
  const [moved] = await ctx.sql.batch([
    {
      sql: `${WINDOW} UPDATE gc_state SET buckets_checked = ? WHERE site_id = ? AND lease_token = ?
  AND NOT EXISTS (SELECT 1 FROM gc_objects WHERE site_id = ? AND kind = 'bucket' AND state = 'marked')
  AND NOT EXISTS (SELECT 1 FROM snapshot_buckets WHERE site_id = ? AND created_at >= ? AND created_at < ?
    AND hash ${NOT_LIVE})`,
      params: [
        ...[siteId, from, to, siteId],
        ...[o.grace, siteId, ctx.token, siteId, siteId, o.checked, o.grace],
      ],
    },
  ]);
  return moved?.changes === 1;
}

/** The re-check against the delta, the count, and (`on`) the delete; then the watermark. */
async function settleStep(
  ctx: StepContext,
  o: { grace: string; live: LiveSet; g: SqlStatement },
): Promise<StepResult> {
  const { sql, siteId, report } = ctx;
  const [kept] = await sql.batch([dropDelta(ctx, o.live, o.g)]);
  report.kept += kept?.changes ?? 0;
  const marks = await sql.get<{ n: number; bytes: number | null }>(
    "SELECT count(*) AS n, sum(bytes) AS bytes FROM gc_objects WHERE site_id = ? AND kind = 'bucket' AND state = 'marked'",
    [siteId],
  );
  report.candidates = marks?.n ?? 0;
  report.bytes = marks?.bytes ?? 0;
  const [deleted] = await sql.batch([
    ...(ctx.mode === "on" ? deleteStatements(ctx, o) : []),
    {
      sql: "UPDATE gc_state SET buckets_checked = ? WHERE site_id = ? AND lease_token = ?",
      params: [o.grace, siteId, ctx.token],
    },
  ]);
  if (ctx.mode === "on") report.deleted += deleted?.changes ?? 0;
  return { done: true };
}

/** Standing marks (earlier runs, `report` passes) the live set reaches: dropped (one read, ≤1 batch). */
async function dropStanding(ctx: StepContext, live: LiveSet, g: SqlStatement): Promise<number> {
  const marks = await ctx.sql.all<{ key: string }>(
    "SELECT key FROM gc_objects WHERE site_id = ? AND kind = 'bucket' AND state = 'marked'",
    [ctx.siteId],
  );
  const back = marks.map((m) => m.key).filter((k) => live.hashes.has(k));
  if (back.length === 0) return 0;
  const [r] = await ctx.sql.batch([
    {
      sql: `DELETE FROM gc_objects WHERE site_id = ? AND kind = 'bucket' AND state = 'marked'
  AND key IN (SELECT value FROM json_each(?)) AND ${g.sql}`,
      params: [ctx.siteId, JSON.stringify(back), ...(g.params ?? [])],
    },
  ]);
  return r?.changes ?? 0;
}

function markRows(
  ctx: StepContext,
  rows: readonly { hash: string; bytes: number }[],
  g: SqlStatement,
): SqlStatement {
  return {
    sql: `INSERT OR IGNORE INTO gc_objects (site_id, kind, key, state, bytes, marked_at)
SELECT ?, 'bucket', json_extract(value, '$[0]'), 'marked', json_extract(value, '$[1]'), ?
FROM json_each(?) WHERE ${g.sql}`,
    params: [
      ctx.siteId,
      iso(ctx.now),
      JSON.stringify(rows.map((r) => [r.hash, r.bytes])),
      ...(g.params ?? []),
    ],
  };
}

const deltaParams = (siteId: string, live: LiveSet) => [siteId, ...live.delta, siteId];

/** The re-check: marks whose record a manifest added since the live read reaches are dropped. */
function dropDelta(ctx: StepContext, live: LiveSet, g: SqlStatement): SqlStatement {
  return {
    sql: `${DELTA} DELETE FROM gc_objects WHERE site_id = ? AND kind = 'bucket' AND state = 'marked'
  AND key IN (SELECT hash FROM live) AND ${g.sql}`,
    params: [...deltaParams(ctx.siteId, live), ctx.siteId, ...(g.params ?? [])],
  };
}

/**
 * `on`: the marked records past the grace that no manifest added since the live read reaches go,
 * then their `bucket_blobs` rows, then the marks of records that are gone. One batch.
 */
function deleteStatements(
  ctx: StepContext,
  o: { grace: string; live: LiveSet; g: SqlStatement },
): SqlStatement[] {
  const { siteId } = ctx;
  const gp = o.g.params ?? [];
  const marked = `SELECT key FROM gc_objects WHERE site_id = ? AND kind = 'bucket' AND state = 'marked'`;
  return [
    {
      sql: `${DELTA} DELETE FROM snapshot_buckets WHERE site_id = ? AND created_at < ?
  AND hash IN (${marked}) AND hash ${NOT_LIVE} AND ${o.g.sql}`,
      params: [...deltaParams(siteId, o.live), siteId, o.grace, siteId, ...gp],
    },
    {
      sql: `DELETE FROM bucket_blobs WHERE site_id = ? AND bucket_hash IN (${marked})
  AND NOT EXISTS (SELECT 1 FROM snapshot_buckets sb WHERE sb.site_id = ? AND sb.hash = bucket_blobs.bucket_hash)
  AND ${o.g.sql}`,
      params: [siteId, siteId, siteId, ...gp],
    },
    {
      sql: `DELETE FROM gc_objects WHERE site_id = ? AND kind = 'bucket' AND state = 'marked'
  AND NOT EXISTS (SELECT 1 FROM snapshot_buckets sb WHERE sb.site_id = ? AND sb.hash = gc_objects.key)
  AND ${o.g.sql}`,
      params: [siteId, siteId, ...gp],
    },
  ];
}
