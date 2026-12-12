/**
 * The working copy a snapshot captures (#638 0.1, #640).
 *
 * A snapshot needs the refs of every node, but bodies only for:
 * - hashes the parent snapshot does not hold (written to the blob store);
 * - a publish (its bundle holds every body).
 * Its new buckets' media roots (`bucket_blobs`, RFC-0059 §4.2) need each blob asset's SHA-256,
 * which the refs read takes from the row (`nodes.key`, when the body stores a blob): no asset
 * body leaves the database (RFC-0059 3a-E, #769).
 *
 * Reading every row with its body and sorting it (`SELECT * … ORDER BY id`) made one agent edit cost
 * O(site size) in bytes read: about 240 MB and seconds at 10k entries.
 *
 * Refs and bodies are separate reads, and there is no transaction (D1 has none). So every body
 * read is checked against the hash its ref names. A mismatch, or a node gone in between, means a
 * write landed between the reads; the snapshot then takes the single consistent read it always
 * took.
 */
import { SQL_LIMITS, type SqlDriver } from "@cloudhal/storage";
import type { Row } from "../node-sql.ts";

/**
 * A node as a snapshot refers to it, with `blob`: an asset's media SHA-256 when its bytes are in
 * the blob store, else null.
 */
export type RefRow = Pick<Row, "id" | "kind" | "rev" | "hash"> & { readonly blob: string | null };

/**
 * The `blob` column: `nodes.key` is an asset's SHA-256 (`NODE_SPEC.asset.key`). A `CASE` runs its
 * branches in order, so only asset bodies are parsed, and only valid ones (a bare `json_extract`
 * fails the whole read with "malformed JSON").
 */
const BLOB = `CASE WHEN kind <> 'asset' OR NOT json_valid(body) THEN NULL
  WHEN json_extract(body, '$.storage.kind') = 'blob' THEN key END AS blob`;

export interface SnapshotRows {
  /** Every node of the site, ordered by id. */
  readonly rows: readonly RefRow[];
  /** Bodies by node id: every node's for `all`, else the fresh nodes'. */
  readonly bodies: ReadonlyMap<string, string>;
}

/** Ids per `id IN (…)` read: D1's bound-parameter cap, less the site id. */
export const IDS_PER_READ = SQL_LIMITS.maxBoundParams - 1;

type BodyRow = { id: string; hash: string; body: string };

/** The single consistent read: every row with its body, in id order. */
async function readAll(sql: SqlDriver, siteId: string): Promise<SnapshotRows> {
  const rows = await sql.all<Row & { blob: string | null }>(
    `SELECT *, ${BLOB} FROM nodes WHERE site_id = ? ORDER BY id`,
    [siteId],
  );
  return { rows, bodies: new Map(rows.map((r) => [r.id, r.body])) };
}

async function readBodies(
  sql: SqlDriver,
  siteId: string,
  fresh: readonly RefRow[],
): Promise<BodyRow[]> {
  // Past one chunk (a site's first snapshot, an import), one unsorted read of the site beats many
  // small ones, and stays inside D1's per-invocation query budget.
  if (fresh.length > IDS_PER_READ)
    return sql.all<BodyRow>("SELECT id, hash, body FROM nodes WHERE site_id = ?", [siteId]);
  return sql.all<BodyRow>(
    `SELECT id, hash, body FROM nodes WHERE site_id = ? AND id IN (${fresh.map(() => "?").join(", ")})`,
    [siteId, ...fresh.map((r) => r.id)],
  );
}

/**
 * The site's nodes for a snapshot. `all` reads every body (a publish); otherwise `stored` is the
 * set of hashes the parent snapshot holds, and only the other nodes' bodies are read.
 */
export async function readSnapshotRows(
  sql: SqlDriver,
  siteId: string,
  options: { readonly all: boolean; readonly stored: ReadonlySet<string> },
): Promise<SnapshotRows> {
  if (options.all) return readAll(sql, siteId);
  const rows = await sql.all<RefRow>(
    `SELECT id, kind, rev, hash, ${BLOB} FROM nodes WHERE site_id = ? ORDER BY id`,
    [siteId],
  );
  const fresh = rows.filter((r) => !options.stored.has(r.hash));
  if (fresh.length === 0) return { rows, bodies: new Map() };
  const got = new Map<string, BodyRow>();
  for (const b of await readBodies(sql, siteId, fresh)) got.set(b.id, b);
  const bodies = new Map<string, string>();
  for (const r of fresh) {
    const b = got.get(r.id);
    if (!b || b.hash !== r.hash) return readAll(sql, siteId);
    bodies.set(r.id, b.body);
  }
  return { rows, bodies };
}
