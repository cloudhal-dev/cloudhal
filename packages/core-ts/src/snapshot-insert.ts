/**
 * How a snapshot's row takes its place in the site's history (RFC-0059, amendment A2 and A5, #942).
 *
 * The **head** is the site's newest snapshot: by `created_at`, then by the order of writing. A
 * snapshot's parent is the head at the instant it lands, and its `created_at` is later than the
 * parent's, whatever the writer's clock says, so it is the head itself from then on. Two ways:
 *
 * - {@link onHead}: only while the snapshot it was made from is still the head. The condition is
 *   in the `INSERT` itself, so no other batch fits in between; a miss changes nothing.
 * - {@link afterNewest}: on whatever is the head then, which the statement reads. For a release
 *   (its own guard is the site's row; a head guard could starve it on a busy site) and for a
 *   snapshot that has lost for too long. Its tree was not made from its parent.
 *
 * Every other statement of the batch asks {@link landed}. Its id is the batch's own: a snapshot
 * tried again gets a new one. With one id for all tries, a batch that lands late would let the next
 * one drop marks for refs this snapshot does not hold.
 */
import type { SnapshotV1 } from "@cloudhal/core-contracts";
import type { SqlStatement } from "@cloudhal/storage";
import type { BuiltTree } from "./snapshot-tree.ts";
import { snapshotBody, TREE_COLUMNS, treeParams } from "./snapshot-tree-sql.ts";

/** The order of a site's snapshots, newest first. */
const NEWEST = "ORDER BY created_at DESC, rowid DESC LIMIT 1";

const COLUMNS = `id, site_id, parent_id, site_rev, body, created_at, ${TREE_COLUMNS}, published, working`;

/** A snapshot to write: its refs are in `tree`, or, without one, in `nodes`. */
export type Written = Omit<SnapshotV1, "nodes"> & Partial<Pick<SnapshotV1, "nodes">>;

/** The site's newest snapshot as a writer read it. */
export interface HeadAt {
  readonly id: string;
  readonly createdAt: string;
}

/** Holds once the snapshot `id` is there: for the statements after it in its batch. */
export const landed = (id: string): SqlStatement => ({
  sql: "EXISTS (SELECT 1 FROM snapshots WHERE id = ?)",
  params: [id],
});

/** 1 ms, a second, a day. */
const STEPS_MS = [1, 1000, 86_400_000];

/**
 * The later of `now` and 1 ms after `head`. Times are compared as SQLite orders them, as text. An
 * imported one may have no milliseconds or an offset, and `…00.001Z` sorts before `…00Z`: then the
 * step grows until the text is the later one, or this snapshot would not become the head.
 */
export function timeAfter(now: string, head: HeadAt | undefined): string {
  if (!head || now > head.createdAt) return now;
  const at = Date.parse(head.createdAt);
  // An offset is at most 14 hours, so a day later is later as text too.
  const later = STEPS_MS.map((step) => new Date(at + step).toISOString());
  return later.find((next) => next > head.createdAt) ?? now;
}

const plus = (step: string) => `strftime('%Y-%m-%dT%H:%M:%fZ', h.created_at, '${step}')`;
/** {@link timeAfter} in SQL, for the row `n` (now) and the head `h`. */
const TIME_AFTER = `CASE WHEN h.created_at IS NULL OR h.created_at < n.now THEN n.now
    WHEN ${plus("+0.001 seconds")} > h.created_at THEN ${plus("+0.001 seconds")}
    WHEN ${plus("+1 seconds")} > h.created_at THEN ${plus("+1 seconds")}
    ELSE ${plus("+1 day")} END`;

/**
 * The row, only while `head` is still the newest. `snapshots.working` is 1 for a copy of the whole
 * working copy (`working`), and 0 for one that is not, but whose `node_history` rows name each
 * change's author from the marks: a publish with held nodes, or a save that landed without the
 * condition (#963). NULL is any other: a release, an import, an older build. Whoever asks for the
 * working copy asks for 1; only `diff-authors.ts` tells 0 from NULL.
 */
export function onHead(
  snapshot: Written,
  tree: BuiltTree | undefined,
  head: HeadAt | undefined,
  working: boolean,
): SqlStatement {
  return {
    sql: `INSERT INTO snapshots (${COLUMNS}) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?
WHERE (SELECT id FROM snapshots WHERE site_id = ? ${NEWEST}) IS ?`,
    params: [
      snapshot.id,
      snapshot.siteId,
      snapshot.parentId ?? null,
      snapshot.siteRev,
      snapshotBody(snapshot, tree),
      snapshot.createdAt,
      ...treeParams(tree),
      working ? 1 : 0,
      snapshot.siteId,
      head?.id ?? null,
    ],
  };
}

/**
 * The row, on whatever is the newest snapshot when `where` holds: the statement reads the parent
 * and sets `created_at`, in the row and in its body. `snapshot.createdAt` is the writer's now.
 */
export function afterNewest(
  snapshot: Written,
  tree: BuiltTree | undefined,
  o: { readonly published: 0 | 1; readonly working: 0 | null; readonly where: SqlStatement },
): SqlStatement {
  return {
    sql: `INSERT INTO snapshots (${COLUMNS})
SELECT ?, ?, p.id, ?,
  CASE WHEN p.id IS NULL THEN json_remove(p.body, '$.parentId')
    ELSE json_set(p.body, '$.parentId', p.id, '$.createdAt', p.at) END,
  p.at, ?, ?, ?, ?, ${o.published}, ${o.working ?? "NULL"}
FROM (SELECT h.id AS id, n.body AS body, ${TIME_AFTER} AS at
  FROM (SELECT ? AS now, ? AS body) AS n
  LEFT JOIN (SELECT id, created_at FROM snapshots WHERE site_id = ? ${NEWEST}) AS h) AS p
WHERE ${o.where.sql}`,
    params: [
      snapshot.id,
      snapshot.siteId,
      snapshot.siteRev,
      ...treeParams(tree),
      snapshot.createdAt,
      // Both keys are there already, so `json_set` replaces them where they stand.
      snapshotBody({ ...snapshot, parentId: snapshot.parentId ?? snapshot.id }, tree),
      snapshot.siteId,
      ...(o.where.params ?? []),
    ],
  };
}
