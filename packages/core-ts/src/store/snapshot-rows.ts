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
 * read is checked against the hash its ref names: with every hash matched, the bodies are those of
 * the instant the refs were read at. A mismatch, or a node gone in between, means a write landed
 * between the reads.
 *
 * The site's marks (`site_dirty`, RFC-0059's amendment, #942) come from the statement that reads
 * the refs, so both are of one instant: a mark read here names a version these refs hold, or one
 * that was already gone. A snapshot of these refs may drop exactly these marks.
 *
 * Bodies come `BODIES_PER_READ` at a time (`node-pages.ts`: D1 ends a query with a result over
 * 50 MB, #907). A site within one page still falls back to the single consistent read it always
 * took. A larger one reads the refs again and then only the bodies that moved. So does a snapshot
 * that is tried again (`bodies` of the options keeps what it has read).
 */
import type { NodeRef } from "@cloudhal/core-contracts";
import type { SqlDriver } from "@cloudhal/storage";
import { BODIES_PER_READ } from "../node-pages.ts";
import type { Row } from "../node-sql.ts";

/**
 * A node as a snapshot refers to it, with `blob`: an asset's media SHA-256 when its bytes are in
 * the blob store, else null.
 */
export type RefRow = Pick<Row, "id" | "kind" | "rev" | "hash"> & {
  readonly blob: string | null;
  /**
   * 1 when an older build wrote over a stamped version (`nodes.marked`, RFC-0059 A7). With the
   * dirty set on, 2 when the row never had a stamp.
   */
  readonly stale: 1 | 2 | null;
};

/**
 * The `blob` column: `nodes.key` is an asset's SHA-256 (`NODE_SPEC.asset.key`). A `CASE` runs its
 * branches in order, so only asset bodies are parsed, and only valid ones (a bare `json_extract`
 * fails the whole read with "malformed JSON").
 */
export const BLOB = `CASE WHEN kind <> 'asset' OR NOT json_valid(body) THEN NULL
  WHEN json_extract(body, '$.storage.kind') = 'blob' THEN key END AS blob`;

const STALE = "CASE WHEN marked IS NOT NULL AND marked IS NOT hash THEN 1 END AS stale";
/** {@link STALE} with the rows that never had a stamp (#944). */
const UNSTAMPED =
  "CASE WHEN marked IS NOT hash THEN CASE WHEN marked IS NULL THEN 2 ELSE 1 END END AS stale";

/** One mark of the site: the version of a node someone wrote, and who (`node-marks.ts`). */
export interface MarkRow {
  readonly id: string;
  /** `''` for a deletion; a token for the whole site (`*`). */
  readonly hash: string;
  /** Actor JSON; null when the writer did not say. */
  readonly actor: string | null;
  /** When it was written; for `*`, the instant before which it may not be dropped. */
  readonly at: string;
}

export interface SnapshotRows {
  /** Every node of the site, ordered by id. */
  readonly rows: readonly RefRow[];
  /** Bodies by node id: every node's for `all`, else the fresh nodes'. */
  readonly bodies: ReadonlyMap<string, string>;
  /** Every mark of the site at the instant `rows` were read. */
  readonly marks: readonly MarkRow[];
}

/** Reads of the refs before a large site's snapshot takes the one read of everything. */
const ATTEMPTS = 5;

export type BodyRow = { id: string; hash: string; body: string };

type FullRow = RefRow & BodyRow;

/** A row of the union below: a node (`at` null), or a mark in the same columns. */
type Read<T> =
  | (T & { readonly actor: null; readonly at: null })
  | {
      id: string;
      kind: null;
      hash: string;
      body: string | null;
      /** Of a mark: the hash of `body`. */
      blob: string | null;
      actor: string | null;
      at: string;
    };

const MARKS =
  "SELECT node_id, NULL, NULL, hash, NULL, NULL, NULL, actor, at FROM site_dirty WHERE site_id = ?";
/**
 * The marks with the bodies of their nodes: a marked node is one no snapshot holds yet, so its body
 * is needed, and one read less is a shorter time for another snapshot to land in. Not with more of
 * them than one read may answer.
 */
const MARKED_BODIES = `SELECT d.node_id, NULL, NULL, d.hash, n.body, n.hash, NULL, d.actor, d.at FROM site_dirty AS d
LEFT JOIN nodes AS n ON n.id = d.node_id
  AND (SELECT count(*) FROM site_dirty WHERE site_id = ?) <= ${BODIES_PER_READ}
WHERE d.site_id = ?`;

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The site's nodes (at most `limit`) and all its marks, read by one statement. */
async function readWithMarks<T extends RefRow & Record<string, unknown>>(
  sql: SqlDriver,
  siteId: string,
  o: { readonly unstamped: boolean | undefined } & (
    | { readonly bodies: Map<string, BodyRow> }
    | { readonly every: true; readonly limit?: number }
  ),
): Promise<{ rows: T[]; marks: MarkRow[] }> {
  const every = "every" in o;
  const nodes = `SELECT id, kind, rev, hash, ${every ? "body" : "NULL AS body"}, ${BLOB}, ${o.unstamped ? UNSTAMPED : STALE}, NULL AS actor, NULL AS at FROM nodes WHERE site_id = ?`;
  const limited = every && o.limit !== undefined;
  const all = await sql.all<Read<T>>(
    `${limited ? `SELECT * FROM (${nodes} LIMIT ${o.limit})` : nodes}
UNION ALL ${every ? MARKS : MARKED_BODIES}`,
    every ? [siteId, siteId] : [siteId, siteId, siteId],
  );
  const rows: T[] = [];
  const marks: MarkRow[] = [];
  for (const r of all) {
    if (r.at === null) {
      rows.push(r as T);
      continue;
    }
    marks.push({ id: r.id, hash: r.hash, actor: r.actor, at: r.at });
    if (!every && r.body !== null && r.blob !== null)
      o.bodies.set(r.id, { id: r.id, hash: r.blob, body: r.body });
  }
  // Here, not in the database: it would sort every body to answer the first page.
  return { rows: rows.sort(byId), marks };
}

const whole = (read: { rows: FullRow[]; marks: MarkRow[] }): SnapshotRows => ({
  ...read,
  bodies: new Map(read.rows.map((r) => [r.id, r.body])),
});

/** All node refs of a site at this instant, sorted by id. */
export async function currentRefs(sql: SqlDriver, siteId: string): Promise<NodeRef[]> {
  const rows = await sql.all<Pick<Row, "id" | "kind" | "rev" | "hash">>(
    "SELECT id, kind, rev, hash FROM nodes WHERE site_id = ? ORDER BY id",
    [siteId],
  );
  return rows.map((r) => ({ id: r.id, kind: r.kind, rev: r.rev, hash: r.hash }));
}

/** Bodies by id, a page per read. `+site_id` keeps the primary key's index (not the site's). */
async function readBodies(
  sql: SqlDriver,
  siteId: string,
  ids: readonly string[],
  into: Map<string, BodyRow>,
): Promise<void> {
  for (let i = 0; i < ids.length; i += BODIES_PER_READ) {
    const rows = await sql.all<BodyRow>(
      "SELECT id, hash, body FROM nodes WHERE id IN (SELECT value FROM json_each(?)) AND +site_id = ?",
      [JSON.stringify(ids.slice(i, i + BODIES_PER_READ)), siteId],
    );
    for (const r of rows) into.set(r.id, r);
  }
}

export interface SnapshotRead {
  /** Every body (a publish), or only those `stored` does not hold. */
  readonly all: boolean;
  /** The hashes the parent snapshot holds; read beside the refs. */
  readonly stored: Promise<ReadonlySet<string>>;
  /** Bodies read so far, by node id: a snapshot tried again reads only what moved. */
  readonly bodies: Map<string, BodyRow>;
  /** Tell the rows that never had a stamp too (`RefRow.stale` 2; the dirty set is on). */
  readonly unstamped?: boolean | undefined;
}

/** The refs, with the bodies the snapshot needs; undefined when a body is not its ref's. */
async function matched(
  sql: SqlDriver,
  siteId: string,
  { all, stored, bodies: got, unstamped }: SnapshotRead,
): Promise<SnapshotRows | undefined> {
  const [{ rows, marks }, held] = await Promise.all([
    readWithMarks<RefRow>(sql, siteId, { bodies: got, unstamped }),
    stored,
  ]);
  const wanted = rows.filter((r) => all || !held.has(r.hash));
  const has = (r: RefRow) => got.get(r.id)?.hash === r.hash;
  const missing = wanted.filter((r) => !has(r)).map((r) => r.id);
  await readBodies(sql, siteId, missing, got);
  if (!wanted.every(has)) return undefined;
  return { rows, marks, bodies: new Map(wanted.map((r) => [r.id, got.get(r.id)?.body ?? ""])) };
}

/** Every node with its body (a large site's: those a snapshot needs). */
async function readAll(
  sql: SqlDriver,
  siteId: string,
  options: SnapshotRead,
): Promise<SnapshotRows> {
  const limit = BODIES_PER_READ + 1;
  const { unstamped } = options;
  const first = await readWithMarks<FullRow>(sql, siteId, { every: true, limit, unstamped });
  for (const r of first.rows) options.bodies.set(r.id, { id: r.id, hash: r.hash, body: r.body });
  if (first.rows.length <= BODIES_PER_READ) return whole(first);
  for (let i = 0; i < ATTEMPTS; i++) {
    const read = await matched(sql, siteId, options);
    if (read) return read;
  }
  // A write between the reads every time: one read is one point in time, whatever its size.
  return whole(await readWithMarks<FullRow>(sql, siteId, { every: true, unstamped }));
}

/** The site's nodes and marks for a snapshot, of one instant after the call. */
export async function readSnapshotRows(
  sql: SqlDriver,
  siteId: string,
  options: SnapshotRead,
): Promise<SnapshotRows> {
  const read = async () => {
    const first = options.all && options.bodies.size === 0;
    return (
      (first ? undefined : await matched(sql, siteId, options)) ?? readAll(sql, siteId, options)
    );
  };
  // `stored` is waited for on every path, so a failure of it is never left unhandled.
  const [rows] = await Promise.all([read(), options.stored]);
  return rows;
}
