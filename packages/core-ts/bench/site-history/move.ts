/**
 * The copy of one site's history rows from D1 into its object (RFC-0059 §7, "The move"): pages in
 * index order, each one D1 query and one batch in the object. Every row is content-addressed or
 * immutable, so `INSERT OR REPLACE` makes a page safe to copy twice.
 */
import type { SqlDriver, SqlStatement, SqlValue } from "@cloudhal/storage";

interface MoveTable {
  readonly name: string;
  readonly columns: readonly string[];
  /** Page order: a prefix of an index after `site_id`, so a page reads its own rows only. */
  readonly order: readonly string[];
  /** Rows a page: a snapshot row carries a manifest of up to 23 KB. */
  readonly page: number;
}

const TABLES: readonly MoveTable[] = [
  {
    name: "snapshot_buckets",
    columns: ["site_id", "hash", "body", "refs", "bytes", "created_at", "blobs"],
    order: ["hash"],
    page: 1000,
  },
  {
    name: "bucket_blobs",
    columns: ["site_id", "bucket_hash", "asset_id", "sha256"],
    order: ["bucket_hash", "asset_id"],
    page: 1000,
  },
  {
    name: "node_history",
    columns: [
      "site_id",
      "node_id",
      "snapshot_id",
      "kind",
      "change",
      "rev",
      "hash",
      "reason",
      "actor",
      "created_at",
    ],
    order: ["node_id", "created_at", "rowid"],
    page: 1000,
  },
  {
    // Last, and oldest first: a snapshot never arrives before its buckets, and `rowid` breaks ties
    // in the object as it does in D1.
    name: "snapshots",
    columns: [
      "id",
      "site_id",
      "parent_id",
      "site_rev",
      "body",
      "created_at",
      "root",
      "tree",
      "node_count",
      "body_bytes",
      "published",
    ],
    order: ["created_at", "rowid"],
    page: 200,
  },
];
export const MOVED_TABLES: readonly string[] = TABLES.map((t) => t.name);

export interface MoveOptions {
  readonly siteId: string;
  /** How long one alarm copies before it hands over to the next. */
  readonly alarmMs: number;
  /** Copy only rows created since (the top-up before the switch). */
  readonly since?: string | undefined;
}

export interface MoveCursor {
  readonly table: number;
  readonly after: readonly SqlValue[];
}

export interface MoveLog {
  /** Each alarm's wall time. */
  alarms: number[];
  /** D1 queries. */
  calls: number;
  d1Read: number;
  /** Statements run in the object, and the rows they wrote (index entries included). */
  statements: number;
  written: number;
  rows: number;
  bytes: number;
}

export const nextTable = (c: MoveCursor): MoveTable | undefined => TABLES[c.table];

const textBytes = (v: unknown) => (typeof v === "string" ? v.length : 8);

export async function copyPage(o: {
  readonly db: D1Database;
  readonly sql: SqlDriver;
  readonly cursor: MoveCursor;
  readonly options: MoveOptions;
  readonly log: MoveLog;
}): Promise<MoveCursor> {
  const { cursor, log, options } = o;
  const t = nextTable(cursor) as MoveTable;
  const marks = t.order.map(() => "?").join(", ");
  const after = cursor.after.length > 0 ? ` AND (${t.order.join(", ")}) > (${marks})` : "";
  const since = options.since && t.columns.includes("created_at") ? " AND created_at >= ?" : "";
  const keys = t.order.map((c, i) => `${c} AS k${i}`).join(", ");
  const r = await o.db
    .prepare(
      `SELECT ${t.columns.join(", ")}, ${keys} FROM ${t.name} WHERE site_id = ?${since}${after} ORDER BY ${t.order.join(", ")} LIMIT ?`,
    )
    .bind(options.siteId, ...(since ? [options.since] : []), ...cursor.after, t.page)
    .all<Record<string, SqlValue>>();
  log.calls++;
  log.d1Read += r.meta.rows_read ?? 0;
  const insert = `INSERT OR REPLACE INTO ${t.name} (${t.columns.join(", ")}) VALUES (${t.columns.map(() => "?").join(", ")})`;
  const statements: SqlStatement[] = r.results.map((row) => {
    const params = t.columns.map((c) => row[c] ?? null);
    log.bytes += params.reduce<number>((n, v) => n + textBytes(v), 0);
    return { sql: insert, params };
  });
  if (statements.length > 0) await o.sql.batch(statements);
  log.statements += statements.length;
  log.rows += statements.length;
  const last = r.results.at(-1);
  if (!last || r.results.length < t.page) return { table: cursor.table + 1, after: [] };
  return { table: cursor.table, after: t.order.map((_, i) => last[`k${i}`] ?? null) };
}
