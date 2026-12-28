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
 * Bodies come `BODIES_PER_READ` at a time (`node-pages.ts`: D1 ends a query with a result over
 * 50 MB, #907). A site within one page still falls back to the single consistent read it always
 * took. A larger one reads the refs again and then only the bodies that moved.
 */
import type { SqlDriver } from "@cloudhal/storage";
import { BODIES_PER_READ } from "../node-pages.ts";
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

/** Reads of the refs before a large site's snapshot takes the one read of everything. */
const ATTEMPTS = 5;

type BodyRow = { id: string; hash: string; body: string };

type FullRow = RefRow & BodyRow;

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const whole = (rows: readonly FullRow[]): SnapshotRows => ({
  rows,
  bodies: new Map(rows.map((r) => [r.id, r.body])),
});

function readRefs(sql: SqlDriver, siteId: string): Promise<RefRow[]> {
  return sql.all<RefRow>(
    `SELECT id, kind, rev, hash, ${BLOB} FROM nodes WHERE site_id = ? ORDER BY id`,
    [siteId],
  );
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

/** The refs, with the bodies of those `needs` names; undefined when a body is not its ref's. */
async function matched(
  sql: SqlDriver,
  siteId: string,
  needs: (ref: RefRow) => boolean,
  got: Map<string, BodyRow>,
): Promise<SnapshotRows | undefined> {
  const rows = await readRefs(sql, siteId);
  const wanted = rows.filter(needs);
  const has = (r: RefRow) => got.get(r.id)?.hash === r.hash;
  const missing = wanted.filter((r) => !has(r)).map((r) => r.id);
  await readBodies(sql, siteId, missing, got);
  if (!wanted.every(has)) return undefined;
  return { rows, bodies: new Map(wanted.map((r) => [r.id, got.get(r.id)?.body ?? ""])) };
}

/**
 * Every node with its body (`needs` narrows a large site's to those a snapshot stores). Rows
 * unsorted: the database would sort every body to answer the first page.
 */
async function readAll(
  sql: SqlDriver,
  siteId: string,
  needs: (ref: RefRow) => boolean,
): Promise<SnapshotRows> {
  const first = await sql.all<FullRow>(
    `SELECT id, kind, rev, hash, body, ${BLOB} FROM nodes WHERE site_id = ? LIMIT ${BODIES_PER_READ + 1}`,
    [siteId],
  );
  if (first.length <= BODIES_PER_READ) return whole(first.sort(byId));
  const got = new Map<string, BodyRow>(first.map((r) => [r.id, r]));
  for (let i = 0; i < ATTEMPTS; i++) {
    const read = await matched(sql, siteId, needs, got);
    if (read) return read;
  }
  // A write between the reads every time: one read is one point in time, whatever its size.
  return whole(
    await sql.all<FullRow>(
      `SELECT id, kind, rev, hash, body, ${BLOB} FROM nodes WHERE site_id = ? ORDER BY id`,
      [siteId],
    ),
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
  const needs = (r: RefRow) => options.all || !options.stored.has(r.hash);
  const read = options.all ? undefined : await matched(sql, siteId, needs, new Map());
  return read ?? readAll(sql, siteId, needs);
}
