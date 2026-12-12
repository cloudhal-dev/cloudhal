/**
 * How a site's snapshot rows are stored (RFC-0059 §6.3, phase 1b-3, #685): `tree/1` once every row
 * has a tree and keeps only its header in `body`, which the admin features answer reports so
 * `cloudhal push`/`pull` can rely on it. Three `LIMIT 1` probes in one statement, each on a partial
 * index that empties as the backfill goes: rows without a tree (`snapshots_untreed`, 0043), rows it
 * could not convert (`snapshots_invalid`, 0049) and rows still carrying `nodes`
 * (`snapshots_inline_nodes`, 0049; the term is the index's, verbatim). Worker-safe.
 */
import type { SqlDriver } from "@cloudhal/storage";

/** The format every snapshot row of a site is in once nothing is left to convert or strip. */
export const SNAPSHOT_FORMAT_TREE = "tree/1";

const PENDING = `SELECT
  EXISTS (SELECT 1 FROM snapshots WHERE site_id = ? AND root IS NULL LIMIT 1)
  OR EXISTS (SELECT 1 FROM snapshots WHERE site_id = ? AND root = 'invalid' LIMIT 1)
  OR EXISTS (SELECT 1 FROM snapshots WHERE site_id = ? AND CASE WHEN json_valid(body) THEN json_type(body, '$.nodes') END IS NOT NULL LIMIT 1)
  AS pending`;

/** `tree/1` when no row of `siteId` is left without a tree, invalid, or with inline `nodes`. */
export async function snapshotFormat(
  sql: SqlDriver,
  siteId: string,
): Promise<typeof SNAPSHOT_FORMAT_TREE | undefined> {
  const row = await sql.get<{ pending: number }>(PENDING, [siteId, siteId, siteId]);
  return row?.pending ? undefined : SNAPSHOT_FORMAT_TREE;
}
