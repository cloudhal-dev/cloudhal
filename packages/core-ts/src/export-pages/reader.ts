/**
 * One site read in pages (RFC-0063 §2, #979): the server side. Nothing is kept between two pages.
 *
 * **Sizes first.** A row can be 2 MB and D1 answers at most 50 MB, so each page first reads the
 * keys and lengths of the next rows (`octet_length` reads no overflow page), then the rows that
 * fit, by id. A row that changed in between cannot make the page larger: a node that grew is left
 * out, and the export's next pass over the refs finds it.
 *
 * **Every query carries the site id**, so no cursor or hash reads another site's rows. Worker-safe.
 */
import type { SqlValue } from "@cloudhal/storage";
import { IMPORT_HOLD_PREFIX } from "../gc/import-hold.ts";
import type { NodeRow, ProjectRow, SnapshotTreeRow, StoragePair } from "../sync-bundle.ts";
import { pageRow, withParent } from "../sync-export-trees.ts";
import { NODE_COLUMNS } from "../sync-nodes.ts";
import { type TakedownRow, takedownOf } from "../sync-restore.ts";
import { cursorOf, nodeCursor, parseCursor, snapshotCursor } from "./cursor.ts";
import { readObjects } from "./objects.ts";
import {
  type ExportPage,
  type NodeRefRow,
  PAGE_LIMITS,
  type PageLimits,
  type PageMark,
  type PageQuery,
  PageQueryError,
  type SitePages,
} from "./types.ts";

export interface SitePagesOptions {
  readonly limits?: PageLimits | undefined;
  readonly now?: (() => Date) | undefined;
}

/** What a row's other columns take, and its place in the answer: added to each measured length. */
const ROW_BYTES = 400;

/** How many of the measured rows a page takes: those that fit, and at least one. */
export function fitting(sizes: readonly number[], bytes: number): number {
  let total = 0;
  let n = 0;
  for (const size of sizes) {
    total += size;
    if (n > 0 && total > bytes) break;
    n++;
  }
  return n;
}

function rowLimit(limit: number | undefined, max: number): number {
  if (limit === undefined) return max;
  if (!Number.isSafeInteger(limit) || limit < 1) throw new PageQueryError("limit must be positive");
  return Math.min(limit, max);
}

/** `rows` read one past the limit: whether there are more, and the page's own. */
function cut<R>(rows: readonly R[], take: number, key: (row: R) => string) {
  const page = rows.slice(0, take);
  const last = page.at(-1);
  return { page, next: rows.length > take && last ? key(last) : null };
}

const NODE_SIZE = `octet_length(body) + octet_length(key) + ${ROW_BYTES}`;
const SNAPSHOT_SIZE = `octet_length(body) + coalesce(octet_length(tree), 0) + ${ROW_BYTES}`;
const TAKEDOWN_SIZE = `coalesce(octet_length(purge_reason), 0) + ${ROW_BYTES}`;

/** Each folded id's nearest ancestor that is not folded; absent when there is none. */
async function livingParents(
  from: StoragePair,
  siteId: string,
  parents: readonly string[],
): Promise<Map<string, string>> {
  if (parents.length === 0) return new Map();
  // UNION, not UNION ALL: a chain that loops ends.
  const rows = await from.sql.all<{ start: string; id: string }>(
    `WITH RECURSIVE up(start, id) AS (
  SELECT value, value FROM json_each(?)
  UNION
  SELECT up.start, s.parent_id FROM up JOIN snapshots s ON s.id = up.id
  WHERE s.site_id = ? AND s.squashed_into IS NOT NULL AND s.parent_id IS NOT NULL
)
SELECT start, id FROM up WHERE NOT EXISTS (
  SELECT 1 FROM snapshots f WHERE f.id = up.id AND f.site_id = ? AND f.squashed_into IS NOT NULL)`,
    [JSON.stringify(parents), siteId, siteId],
  );
  return new Map(rows.map((r) => [r.start, r.id]));
}

type Unmarked<Row> = Omit<ExportPage<Row>, keyof PageMark>;

export function sitePages(
  from: StoragePair,
  siteId: string,
  options: SitePagesOptions = {},
): SitePages {
  const { sql } = from;
  const limits = options.limits ?? PAGE_LIMITS;
  const now = options.now ?? (() => new Date());

  /** `read` with its mark: the clock before it, the last import after it (see `PageMark`). */
  async function marked<T>(read: () => Promise<T>): Promise<T & PageMark> {
    const at = now().toISOString();
    const page = await read();
    const hold = await sql.get<{ lease_token: string }>(
      `SELECT lease_token FROM gc_state WHERE site_id = ? AND lease_token LIKE '${IMPORT_HOLD_PREFIX}%'`,
      [siteId],
    );
    return { ...page, at, lastImport: hold?.lease_token ?? null };
  }

  /** The next rows' keys and sizes, cut to a page. */
  async function measured<R extends { size: number }>(
    query: { sql: string; params: readonly SqlValue[]; key: (row: R) => string },
    limit: number | undefined,
  ) {
    const most = rowLimit(limit, limits.rows);
    const rows = await sql.all<R>(query.sql, [siteId, ...query.params, most + 1]);
    const sizes = rows.slice(0, most).map((r) => r.size);
    return cut(rows, fitting(sizes, limits.bytes), query.key);
  }

  const nodes = async ({ after, limit }: PageQuery): Promise<Unmarked<NodeRow>> => {
    const key = parseCursor(after, 3);
    const { page, next } = await measured<NodeRefRow & { size: number }>(
      {
        sql: `SELECT kind, created_at, id, ${NODE_SIZE} AS size FROM nodes
WHERE site_id = ?${key ? " AND (kind, created_at, id) > (?, ?, ?)" : ""} ORDER BY kind, created_at, id LIMIT ?`,
        params: key ?? [],
        key: nodeCursor,
      },
      limit,
    );
    const rows = await sql.all<NodeRow>(
      `SELECT ${NODE_COLUMNS} FROM nodes JOIN (
  SELECT json_extract(value, '$[0]') AS want, json_extract(value, '$[1]') AS size FROM json_each(?)
) ON id = want WHERE site_id = ? AND ${NODE_SIZE} <= size ORDER BY kind, created_at, id`,
      [JSON.stringify(page.map((r) => [r.id, r.size])), siteId],
    );
    return { rows, next };
  };

  const refs = async ({ after, limit }: PageQuery): Promise<Unmarked<NodeRefRow>> => {
    const key = parseCursor(after, 3);
    const take = rowLimit(limit, limits.refs);
    const rows = await sql.all<NodeRefRow>(
      `SELECT id, kind, rev, hash, created_at FROM nodes
WHERE site_id = ?${key ? " AND (kind, created_at, id) > (?, ?, ?)" : ""} ORDER BY kind, created_at, id LIMIT ?`,
      [siteId, ...(key ?? []), take + 1],
    );
    const { page, next } = cut(rows, take, nodeCursor);
    return { rows: page, next };
  };

  const snapshots = async ({ after, limit }: PageQuery): Promise<Unmarked<SnapshotTreeRow>> => {
    const key = parseCursor(after, 2);
    const { page, next } = await measured<{ created_at: string; id: string; size: number }>(
      {
        sql: `SELECT created_at, id, ${SNAPSHOT_SIZE} AS size FROM snapshots
WHERE site_id = ?${key ? " AND (created_at, id) > (?, ?)" : ""} AND squashed_into IS NULL ORDER BY created_at, id LIMIT ?`,
        params: key ?? [],
        key: snapshotCursor,
      },
      limit,
    );
    // No size asked for here: a row only shrinks (the squash, the backfill) or gains a manifest.
    const rows = await sql.all<SnapshotTreeRow>(
      `SELECT id, site_id, parent_id, site_rev, body, created_at, root, tree, node_count, body_bytes FROM snapshots
WHERE id IN (SELECT value FROM json_each(?)) AND site_id = ? AND squashed_into IS NULL ORDER BY created_at, id`,
      [JSON.stringify(page.map((r) => r.id)), siteId],
    );
    const parents = [...new Set(rows.flatMap((r) => r.parent_id ?? []))];
    const living = await livingParents(from, siteId, parents);
    return {
      rows: rows.map((row) => {
        const parent = row.parent_id === null ? null : (living.get(row.parent_id) ?? null);
        return pageRow(parent === row.parent_id ? row : withParent(row, parent));
      }),
      next,
    };
  };

  const ledger = async ({ after, limit }: PageQuery) => {
    const key = parseCursor(after, 1);
    const { page, next } = await measured<{ sha256: string; size: number }>(
      {
        sql: `SELECT sha256, ${TAKEDOWN_SIZE} AS size FROM media_blobs
WHERE site_id = ? AND state = 'purged'${key ? " AND sha256 > ?" : ""} ORDER BY sha256 LIMIT ?`,
        params: key ?? [],
        key: (r) => cursorOf(r.sha256),
      },
      limit,
    );
    const rows = await sql.all<TakedownRow>(
      `SELECT sha256, purge_reason, purge_legal, purged_by, purged_at FROM media_blobs
WHERE site_id = ? AND sha256 IN (SELECT value FROM json_each(?)) AND state = 'purged' ORDER BY sha256`,
      [siteId, JSON.stringify(page.map((r) => r.sha256))],
    );
    return { rows: rows.map(takedownOf), next };
  };

  const head = async () => {
    const project = await sql.get<ProjectRow>(
      `SELECT p.id, p.rev, p.body, p.created_at, p.updated_at FROM nodes n
JOIN projects p ON p.id = json_extract(n.body, '$.projectId') WHERE n.id = ? AND n.site_id = ? AND n.kind = 'site'`,
      [siteId, siteId],
    );
    return project ? { project } : {};
  };

  return {
    head: () => marked(head),
    nodes: (q = {}) => marked(() => nodes(q)),
    refs: (q = {}) => marked(() => refs(q)),
    snapshots: (q = {}) => marked(() => snapshots(q)),
    objects: (want) => marked(() => readObjects(from, siteId, want, limits)),
    ledger: (q = {}) => marked(() => ledger(q)),
  };
}
