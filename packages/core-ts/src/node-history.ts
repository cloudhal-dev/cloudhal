/**
 * Per-node history (#644, #638 0.4): what each snapshot added, changed or removed, one row per node
 * in `node_history` (migration 0041), written in the snapshot's own batch from the diff it already
 * computes against its parent.
 *
 * One node's log is then one indexed read. Before, it meant parsing full snapshots: the comments job
 * read the last 200 to find when an entry was deleted. The table starts empty when the migration
 * runs, so readers fall back to the snapshots for anything older than their first row.
 */
import type { Actor, NodeRef, SnapshotV1 } from "@cloudhal/core-contracts";
import type { SqlDriver, SqlStatement } from "@cloudhal/storage";
import type { SnapshotDiff } from "./store/types.ts";

export type NodeChange = "added" | "changed" | "removed";

export interface NodeHistoryEntry {
  readonly snapshotId: string;
  readonly kind: NodeRef["kind"];
  readonly change: NodeChange;
  /** The node's ref in the snapshot; for `removed`, in the parent. */
  readonly rev: number;
  readonly hash: string;
  readonly reason: SnapshotV1["reason"];
  readonly actor: Actor;
  readonly createdAt: string;
}

export interface NodeHistoryPage {
  readonly entries: readonly NodeHistoryEntry[];
  /** Pass back as `cursor` for older entries; absent on the last page. */
  readonly cursor?: string;
}

/**
 * JSON bytes of rows per statement. The rows travel as one bound string read with `json_each`, so a
 * statement stays small and binds 6 parameters whatever the count; this keeps each string well
 * under D1's 2 MB value limit (about 4,000 rows).
 */
const ROWS_BYTES = 512 * 1024;

type Row = readonly [
  id: string,
  kind: string,
  change: NodeChange,
  rev: number,
  hash: string,
  /** Who wrote it: 1 for the snapshot's own actor, Actor JSON for another, absent when unknown. */
  author?: 1 | string,
];

/** Who made a change no mark names: whoever the history says wrote this version (or removed it). */
const AUTHOR_BEFORE = `(SELECT h.actor FROM node_history AS h
    WHERE h.site_id = ? AND h.node_id = json_extract(value, '$[0]')
      AND CASE WHEN json_extract(value, '$[2]') = 'removed' THEN h.change = 'removed'
        ELSE h.hash = json_extract(value, '$[4]') AND h.change <> 'removed' END
    ORDER BY h.created_at DESC, h.snapshot_id DESC LIMIT 1)`;

const insert = (actor: string, at: string) => `INSERT OR IGNORE INTO node_history
  (site_id, node_id, snapshot_id, kind, change, rev, hash, reason, actor, created_at)
SELECT ?, json_extract(value, '$[0]'), ?, json_extract(value, '$[1]'), json_extract(value, '$[2]'),
  json_extract(value, '$[3]'), json_extract(value, '$[4]'), ?, ${actor}, ${at}
FROM json_each(?)`;

const BY_AUTHOR = `coalesce(
  CASE json_extract(value, '$[5]') WHEN 1 THEN ? ELSE json_extract(value, '$[5]') END,
  ${AUTHOR_BEFORE}, ?)`;

/** Who wrote each change (RFC-0059 A3), from the marks read with the refs. */
export interface ChangeAuthors {
  /** Actor JSON by node id (null: the mark names nobody, so the snapshot's actor stands in). */
  readonly byNode: ReadonlyMap<string, string | null>;
  /** For a change with neither a mark nor an earlier history row of that version. */
  readonly unknown: Actor;
}

export interface NodeHistoryOptions {
  /** Each row lands only when it holds (release apply guards on the site's new hash). */
  readonly guard?: SqlStatement | undefined;
  /** Without it every row names the snapshot's actor. */
  readonly authors?: ChangeAuthors | undefined;
  /** The snapshot's row, earlier in the batch, sets its own time (`afterNewest`): take that one. */
  readonly rowTime?: boolean | undefined;
}

/** The statements that record `snapshot`'s diff against its parent; none when nothing changed. */
export function nodeHistoryStatements(
  snapshot: Omit<SnapshotV1, "nodes">,
  diff: SnapshotDiff,
  { guard, authors, rowTime }: NodeHistoryOptions = {},
): SqlStatement[] {
  const actor = JSON.stringify(snapshot.actor);
  const row = (r: NodeRef, change: NodeChange): Row => {
    const author = authors?.byNode.get(r.id);
    if (author === undefined) return [r.id, r.kind, change, r.rev, r.hash];
    const by = author === null || author === actor ? 1 : author;
    return [r.id, r.kind, change, r.rev, r.hash, by];
  };
  const rows: Row[] = [
    ...diff.added.map((r) => row(r, "added")),
    ...diff.changed.map(({ after }) => row(after, "changed")),
    ...diff.removed.map((r) => row(r, "removed")),
  ];
  const by = authors ? [actor, snapshot.siteId, JSON.stringify(authors.unknown)] : [actor];
  const at = rowTime ? "(SELECT created_at FROM snapshots WHERE id = ?)" : "?";
  const base = insert(authors ? BY_AUTHOR : "?", at);
  const statements: SqlStatement[] = [];
  let chunk: string[] = [];
  let bytes = 2;
  const flush = () => {
    if (chunk.length === 0) return;
    statements.push({
      sql: guard ? `${base} WHERE ${guard.sql}` : base,
      params: [
        snapshot.siteId,
        snapshot.id,
        snapshot.reason,
        ...by,
        rowTime ? snapshot.id : snapshot.createdAt,
        `[${chunk.join(",")}]`,
        ...(guard?.params ?? []),
      ],
    });
    chunk = [];
    bytes = 2;
  };
  for (const row of rows) {
    const text = JSON.stringify(row);
    if (bytes + text.length + 1 > ROWS_BYTES) flush();
    chunk.push(text);
    bytes += text.length + 1;
  }
  flush();
  return statements;
}

type Stored = {
  snapshot_id: string;
  kind: NodeRef["kind"];
  change: NodeChange;
  rev: number;
  hash: string;
  reason: SnapshotV1["reason"];
  actor: string;
  created_at: string;
};

const MAX_PAGE = 200;

const COLUMNS = "snapshot_id, kind, change, rev, hash, reason, actor, created_at";

const entryOf = (r: Stored): NodeHistoryEntry => ({
  snapshotId: r.snapshot_id,
  kind: r.kind,
  change: r.change,
  rev: r.rev,
  hash: r.hash,
  reason: r.reason,
  actor: JSON.parse(r.actor) as Actor,
  createdAt: r.created_at,
});

/** One node's history, newest first, `limit` (≤ 200, default 50) at a time. */
export async function nodeHistory(
  sql: SqlDriver,
  siteId: string,
  nodeId: string,
  options: { readonly limit?: number | undefined; readonly cursor?: string | undefined } = {},
): Promise<NodeHistoryPage> {
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? 50), 1), MAX_PAGE);
  const after = options.cursor ? parseCursor(options.cursor) : undefined;
  const rows = await sql.all<Stored>(
    `SELECT ${COLUMNS} FROM node_history
WHERE site_id = ? AND node_id = ?${after ? " AND (created_at < ? OR (created_at = ? AND snapshot_id < ?))" : ""}
ORDER BY created_at DESC, snapshot_id DESC LIMIT ?`,
    [
      siteId,
      nodeId,
      ...(after ? [after.createdAt, after.createdAt, after.snapshotId] : []),
      limit + 1,
    ],
  );
  const entries = rows.slice(0, limit).map(entryOf);
  const last = entries.at(-1);
  return rows.length > limit && last
    ? { entries, cursor: `${last.createdAt}|${last.snapshotId}` }
    : { entries };
}

/**
 * The newest history row in which a snapshot added or changed `nodeId` to the body `hash` (RFC-0059
 * §1.6: `revert_node` restores only a version the node's history holds); undefined when there is
 * none. One read over `node_history_node`.
 */
export async function historyEntry(
  sql: SqlDriver,
  siteId: string,
  nodeId: string,
  hash: string,
): Promise<NodeHistoryEntry | undefined> {
  const row = await sql.get<Stored>(
    `SELECT ${COLUMNS} FROM node_history
WHERE site_id = ? AND node_id = ? AND hash = ? AND change IN ('added', 'changed')
ORDER BY created_at DESC, snapshot_id DESC LIMIT 1`,
    [siteId, nodeId, hash],
  );
  return row ? entryOf(row) : undefined;
}

function parseCursor(cursor: string): { createdAt: string; snapshotId: string } {
  const bar = cursor.indexOf("|");
  if (bar <= 0 || bar === cursor.length - 1 || cursor.length > 200)
    throw new Error("invalid node history cursor");
  return { createdAt: cursor.slice(0, bar), snapshotId: cursor.slice(bar + 1) };
}

/**
 * When each of `nodeIds` was removed, for the nodes whose latest history row is a removal. A node
 * whose latest row adds or changes it (re-added since), or that has no row at all (removed before
 * the table existed, or never captured), is left out: the caller asks the snapshots.
 */
export async function removedAt(
  sql: SqlDriver,
  siteId: string,
  nodeIds: readonly string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (nodeIds.length === 0) return out;
  const rows = await sql.all<{ node_id: string; change: string | null; at: string | null }>(
    `SELECT j.value AS node_id, h.change AS change, h.created_at AS at FROM json_each(?) AS j
LEFT JOIN node_history AS h ON h.rowid = (
  SELECT rowid FROM node_history WHERE site_id = ? AND node_id = j.value
  ORDER BY created_at DESC, snapshot_id DESC LIMIT 1
)`,
    [JSON.stringify(nodeIds), siteId],
  );
  for (const r of rows) if (r.change === "removed" && r.at) out.set(r.node_id, r.at);
  return out;
}
