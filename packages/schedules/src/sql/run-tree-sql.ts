/**
 * The reads that walk a site's run tree through `schedule_runs.parent_run_id` (`SqlSessionRuns`'
 * `tree`, `descendants` and `roots`), exported for the suites' query-plan check (#744).
 *
 * Down the tree, each level is one search of `schedule_runs_parent` (`(site_id, parent_run_id)
 * WHERE parent_run_id IS NOT NULL`, migration `0045_schedule_runs_parent`): `c.parent_run_id = t.id`
 * implies the partial index's `IS NOT NULL`. The joins are `CROSS JOIN`, which in SQLite keeps the
 * written order: the queue's row (`t`, `up`) first, then `schedule_runs` by index or primary key.
 * Without it SQLite puts `schedule_runs` outside and searches it by `site_id` alone, every run of
 * the site per level; with statistics (`ANALYZE`) `tree`'s final join scanned the whole table in
 * id order for its `ORDER BY`.
 */

/** Stop's read: a run and every run nested under it, at most 32 levels and `?` rows. */
export const TREE_SQL = `WITH RECURSIVE tree(id, depth) AS (
    SELECT id, 0 FROM schedule_runs WHERE id = ? AND site_id = ?
    UNION
    SELECT c.id, t.depth + 1 FROM tree t CROSS JOIN schedule_runs c ON c.parent_run_id = t.id
    WHERE c.site_id = ? AND t.depth < 32
  )
  SELECT r.id, r.subject_kind, r.subject_id, r.parent_run_id, r.state, t.depth
  FROM tree t CROSS JOIN schedule_runs r ON r.id = t.id ORDER BY t.depth, r.id LIMIT ?`;

/** `descendants`' read: a run's ids breadth first, bounded in levels and rows by its parameters. */
export const DESCENDANTS_SQL = `WITH RECURSIVE tree(id, depth) AS (
    SELECT id, 0 FROM schedule_runs WHERE id = ? AND site_id = ?
    UNION
    SELECT c.id, t.depth + 1 FROM tree t CROSS JOIN schedule_runs c ON c.parent_run_id = t.id
    WHERE c.site_id = ? AND t.depth < ?
    ORDER BY 2 LIMIT ?
  )
  SELECT id, depth FROM tree ORDER BY depth, id`;

/**
 * `roots`' read: each of `count` ids' ancestors up to the depth bound, each joined to its row.
 * It walks up by primary key, so it never needs `schedule_runs_parent`.
 */
export function rootsSql(count: number): string {
  const marks = Array.from({ length: count }, () => "?").join(", ");
  return `WITH RECURSIVE up(start, id, depth) AS (
      SELECT id, id, 0 FROM schedule_runs WHERE site_id = ? AND id IN (${marks})
      UNION ALL
      SELECT up.start, r.parent_run_id, up.depth + 1 FROM up CROSS JOIN schedule_runs r ON r.id = up.id
      WHERE r.site_id = ? AND r.parent_run_id IS NOT NULL AND up.depth < ?
    )
    SELECT up.start, up.depth, r.id, r.subject_kind, r.label, r.state, r.started_at, r.ended_at
    FROM up CROSS JOIN schedule_runs r ON r.id = up.id WHERE r.site_id = ?`;
}
