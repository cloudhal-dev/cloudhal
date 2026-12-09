/**
 * The working copy a snapshot captures (#638 0.1, #640).
 *
 * A snapshot needs the refs of every node, but bodies only for:
 * - hashes the parent snapshot does not hold (written to the blob store);
 * - assets (their blobs are recorded in `snapshot_blobs`);
 * - a publish (its bundle holds every body).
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

/** A node as a snapshot refers to it. */
export type RefRow = Pick<Row, "id" | "kind" | "rev" | "hash">;

export interface SnapshotRows {
  /** Every node of the site, ordered by id. */
  readonly rows: readonly RefRow[];
  /** Bodies by node id: every node's for `all`, else the fresh nodes' and the assets'. */
  readonly bodies: ReadonlyMap<string, string>;
}

/** Ids per `id IN (…)` read: D1's bound-parameter cap, less the site id. */
export const IDS_PER_READ = SQL_LIMITS.maxBoundParams - 1;

type BodyRow = { id: string; hash: string; body: string };

/** The single consistent read: every row with its body, in id order. */
async function readAll(sql: SqlDriver, siteId: string): Promise<SnapshotRows> {
  const rows = await sql.all<Row>("SELECT * FROM nodes WHERE site_id = ? ORDER BY id", [siteId]);
  return { rows, bodies: new Map(rows.map((r) => [r.id, r.body])) };
}

async function readBodies(
  sql: SqlDriver,
  siteId: string,
  fresh: readonly RefRow[],
  assets: boolean,
): Promise<BodyRow[]> {
  // Past one chunk (a site's first snapshot, an import), one unsorted read of the site beats many
  // small ones, and stays inside D1's per-invocation query budget.
  if (fresh.length > IDS_PER_READ)
    return sql.all<BodyRow>("SELECT id, hash, body FROM nodes WHERE site_id = ?", [siteId]);
  const read: BodyRow[] = [];
  if (fresh.length > 0)
    read.push(
      ...(await sql.all<BodyRow>(
        `SELECT id, hash, body FROM nodes WHERE site_id = ? AND id IN (${fresh.map(() => "?").join(", ")})`,
        [siteId, ...fresh.map((r) => r.id)],
      )),
    );
  if (assets)
    read.push(
      ...(await sql.all<BodyRow>(
        "SELECT id, hash, body FROM nodes WHERE site_id = ? AND kind = 'asset'",
        [siteId],
      )),
    );
  return read;
}

/**
 * The site's nodes for a snapshot. `all` reads every body (a publish); otherwise `stored` is the
 * set of hashes the parent snapshot holds, and only the other nodes' and the assets' bodies are read.
 */
export async function readSnapshotRows(
  sql: SqlDriver,
  siteId: string,
  options: { readonly all: boolean; readonly stored: ReadonlySet<string> },
): Promise<SnapshotRows> {
  if (options.all) return readAll(sql, siteId);
  const rows = await sql.all<RefRow>(
    "SELECT id, kind, rev, hash FROM nodes WHERE site_id = ? ORDER BY id",
    [siteId],
  );
  const fresh = rows.filter((r) => !options.stored.has(r.hash));
  const needed = [...fresh, ...rows.filter((r) => r.kind === "asset")];
  if (needed.length === 0) return { rows, bodies: new Map() };
  const got = new Map<string, BodyRow>();
  for (const b of await readBodies(sql, siteId, fresh, needed.length > fresh.length))
    got.set(b.id, b);
  const bodies = new Map<string, string>();
  for (const r of needed) {
    const b = got.get(r.id);
    if (!b || b.hash !== r.hash) return readAll(sql, siteId);
    bodies.set(r.id, b.body);
  }
  return { rows, bodies };
}
