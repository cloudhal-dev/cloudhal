/**
 * The bucket step (RFC-0059 3a-C, #767), SQL only. A `snapshot_buckets` record is live while a
 * snapshot's manifest (`snapshots.tree`) or a sub-manifest such a manifest reaches lists it.
 *
 * - **Watermark.** Records are verified once: candidates are rows with
 *   `buckets_checked ≤ created_at < now − grace` that nothing reaches, read in pages by
 *   `(created_at, hash)`. When the window is read through, `buckets_checked` moves to the grace
 *   line. 3a never drops a tree, so a verified record stays live; 3b inserts the buckets of the
 *   trees it drops as `marked` (kind `bucket`), which this step settles whatever their age.
 * - **Re-check and delete are one batch**, conditional on `created_at < grace` and on nothing
 *   reaching the record, with its `bucket_blobs` rows. A writer that reuses a record refreshes its
 *   `created_at` (the upsert in `snapshot-tree-sql.ts`), so the condition fails for it.
 * - `report` marks and re-checks, and deletes nothing.
 * Worker-safe.
 */
import type { SqlStatement } from "@cloudhal/storage";
import { GC_GRACE_MS, leased } from "./state.ts";
import type { StepContext, StepResult } from "./sweep-blobs.ts";

/** Every record a manifest or a reached sub-manifest lists (params: siteId, siteId). */
const LIVE = `WITH top AS (
  SELECT json_extract(e.value, '$[1]') AS hash, json_extract(e.value, '$[4]') AS depth
  FROM snapshots s, json_each(s.tree, '$.buckets') e WHERE s.site_id = ? AND s.tree IS NOT NULL
), live(hash) AS (
  SELECT hash FROM top
  UNION
  SELECT json_extract(e.value, '$[1]') FROM snapshot_buckets r, json_each(r.body, '$.buckets') e
  WHERE r.site_id = ? AND r.hash IN (SELECT hash FROM top WHERE depth = 2)
)`;
const NOT_LIVE = "NOT IN (SELECT hash FROM live WHERE hash IS NOT NULL)";

const PAGE = 500;
/** A page read and the closing statements (re-check, count, delete, rows, marks, watermark). */
const STEP_STATEMENTS = 7;

const iso = (ms: number) => new Date(ms).toISOString();
const TAB = "\t";

function parseCursor(cursor: string | undefined, checked: string): [string, string] {
  const at = cursor?.indexOf(TAB) ?? -1;
  return cursor && at >= 0 ? [cursor.slice(0, at), cursor.slice(at + 1)] : [checked, ""];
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
  for (;;) {
    if (!meter.fits(STEP_STATEMENTS)) return { done: false, cursor: `${after}${TAB}${afterHash}` };
    const limit = Math.max(1, Math.min(PAGE, meter.objectsLeft()));
    const rows = await sql.all<{ hash: string; created_at: string; bytes: number }>(
      `${LIVE}
SELECT b.hash, b.created_at, length(b.body) AS bytes FROM snapshot_buckets b
WHERE b.site_id = ? AND b.created_at < ? AND (b.created_at, b.hash) > (?, ?) AND b.hash ${NOT_LIVE}
ORDER BY b.created_at, b.hash LIMIT ?`,
      [siteId, siteId, siteId, grace, after, afterHash, limit],
    );
    meter.spend(rows.length);
    report.examined += rows.length;
    if (rows.length > 0) {
      await sql.batch([markRows(ctx, rows, g)]);
      const last = rows[rows.length - 1] as { hash: string; created_at: string };
      after = last.created_at;
      afterHash = last.hash;
    }
    if (rows.length < limit) break;
  }
  // The re-check: marks whose record is reachable again are dropped.
  const [kept] = await sql.batch([dropLive(ctx, g)]);
  report.kept += kept?.changes ?? 0;
  const marks = await sql.get<{ n: number; bytes: number | null }>(
    "SELECT count(*) AS n, sum(bytes) AS bytes FROM gc_objects WHERE site_id = ? AND kind = 'bucket' AND state = 'marked'",
    [siteId],
  );
  report.candidates = marks?.n ?? 0;
  report.bytes = marks?.bytes ?? 0;
  const [deleted] = await sql.batch([
    ...(ctx.mode === "on" ? deleteStatements(ctx, grace, g) : []),
    {
      sql: "UPDATE gc_state SET buckets_checked = ? WHERE site_id = ? AND lease_token = ?",
      params: [grace, siteId, ctx.token],
    },
  ]);
  if (ctx.mode === "on") report.deleted += deleted?.changes ?? 0;
  return { done: true };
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

/** The re-check: marks whose record a manifest reaches again are dropped. */
function dropLive(ctx: StepContext, g: SqlStatement): SqlStatement {
  return {
    sql: `${LIVE} DELETE FROM gc_objects WHERE site_id = ? AND kind = 'bucket' AND state = 'marked'
  AND key IN (SELECT hash FROM live) AND ${g.sql}`,
    params: [ctx.siteId, ctx.siteId, ctx.siteId, ...(g.params ?? [])],
  };
}

/**
 * `on`: the marked records past the grace that nothing reaches go, then their `bucket_blobs` rows,
 * then the marks of records that are gone. One batch with the re-check's own conditions.
 */
function deleteStatements(ctx: StepContext, grace: string, g: SqlStatement): SqlStatement[] {
  const { siteId } = ctx;
  const gp = g.params ?? [];
  const marked = `SELECT key FROM gc_objects WHERE site_id = ? AND kind = 'bucket' AND state = 'marked'`;
  return [
    {
      sql: `${LIVE} DELETE FROM snapshot_buckets WHERE site_id = ? AND created_at < ?
  AND hash IN (${marked}) AND hash ${NOT_LIVE} AND ${g.sql}`,
      params: [siteId, siteId, siteId, grace, siteId, ...gp],
    },
    {
      sql: `DELETE FROM bucket_blobs WHERE site_id = ? AND bucket_hash IN (${marked})
  AND NOT EXISTS (SELECT 1 FROM snapshot_buckets sb WHERE sb.site_id = ? AND sb.hash = bucket_blobs.bucket_hash)
  AND ${g.sql}`,
      params: [siteId, siteId, siteId, ...gp],
    },
    {
      sql: `DELETE FROM gc_objects WHERE site_id = ? AND kind = 'bucket' AND state = 'marked'
  AND NOT EXISTS (SELECT 1 FROM snapshot_buckets sb WHERE sb.site_id = ? AND sb.hash = gc_objects.key)
  AND ${g.sql}`,
      params: [siteId, siteId, ...gp],
    },
  ];
}
