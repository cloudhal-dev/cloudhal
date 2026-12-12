/**
 * The snapshot tree backfill (RFC-0059 §6, phase 1b-2, #684): gives every row written before trees
 * (`root IS NULL`) its tree, a few rows per run, resumable.
 *
 * **Order.** Newest first, per site. A site's writers add trees only once its latest snapshot has
 * one (`snapshot-tree-write.ts`), so the first row done is the one that switches the site's new
 * writes to trees. Each row's base is the tree done just before it: the next newer snapshot,
 * usually one edit away. So a row reuses all but a few leaves, and a hash is looked up once on its
 * way back in time.
 *
 * **Bytes.** A ref's byte count comes from one of:
 * - the base tree;
 * - the working copy (`nodes`), for hashes still current;
 * - the stored body's size (`head`).
 * The `head` calls are subrequests, so they are budgeted. The sizes a stopped run learned are kept
 * in `snapshot_hash_bytes` for the next run.
 *
 * **Safety.**
 * - Each row is one batch: its new bucket records, then an `UPDATE … WHERE root IS NULL`. A
 *   concurrent run computes the same tree, and only one update lands.
 * - Rows whose body has no node list are marked `root = 'invalid'` with no tree. They count as
 *   inline-only rows and are never picked again.
 *
 * **Headers only (1b-3, #685).** A converted row keeps only its header in `body`: the update that
 * sets its tree also removes `nodes`. Rows that already had a tree but still carry `nodes` (written
 * by 0.14–0.16) are stripped once a site has no row left to convert, `CHUNK` rows per statement at
 * most, counted against the row budget. Migration 0049's partial index finds them.
 */
import type { NodeRef } from "@cloudhal/core-contracts";
import type { BlobStore, SqlDriver, SqlStatement } from "@cloudhal/storage";
import { ListValuesMeter } from "./list-values/meter.ts";
import { headNodeBody } from "./node-bodies.ts";
import { buildTree, type LoadedTree, type TreeRef } from "./snapshot-tree.ts";
import { bucketStatements, loadTree, storedTree } from "./snapshot-tree-sql.ts";
import { bytesByHash } from "./snapshot-tree-write.ts";

/** Rows one run converts by default (RFC-0059 §8; tuned per runtime by the callers' budgets). */
export const BACKFILL_ROWS = 500;

export interface BackfillBudget {
  /** Rows to convert. */
  readonly rows: number;
  readonly ms: number;
  /** SQL statements (absent: no bound). */
  readonly statements?: number | undefined;
  /** Blob `head` calls (subrequests; absent: no bound). */
  readonly heads?: number | undefined;
}

export interface BackfilledSite {
  readonly siteId: string;
  /** Rows given a tree. */
  readonly rows: number;
  /** Rows with a tree whose inline `nodes` were removed (#685). */
  readonly stripped: number;
  readonly done: boolean;
}

export interface BackfillResult {
  readonly sites: readonly BackfilledSite[];
  /** The budget ran out before every pending row was done. */
  readonly exhausted: boolean;
  /** Rows without a node list, marked so they are not picked again. */
  readonly invalid: number;
  /** Rows stripped of their inline `nodes`, over all sites. */
  readonly stripped: number;
}

/**
 * Statements a row may take at most:
 * - its pending read;
 * - its size lookup;
 * - the cache write a `head` stop makes;
 * - its batch (up to five record statements at 30k nodes, plus the update).
 * A site's first row also reads its base tree (a row, its manifest and up to three record reads).
 */
const ROW_COST = 9;
const FIRST_ROW_COST = ROW_COST + 5;
/** Sites one run looks at. */
const SITES_PER_RUN = 20;
/** A row still carrying `nodes`: exactly migration 0049's partial index term, so SQLite uses it. */
const INLINE_NODES = "CASE WHEN json_valid(body) THEN json_type(body, '$.nodes') END IS NOT NULL";
/** Removes `nodes` from up to `?` rows of site `?` that have a tree. */
const STRIP = `UPDATE snapshots SET body = json_remove(body, '$.nodes') WHERE id IN (
  SELECT id FROM snapshots WHERE site_id = ? AND ${INLINE_NODES} AND root IS NOT NULL AND root <> 'invalid' LIMIT ?)`;

interface Run {
  readonly sql: SqlDriver;
  readonly blobs: BlobStore;
  readonly meter: ListValuesMeter;
  heads: number;
  invalid: number;
  /** Byte counts the caller already knows by hash (an import's bodies). */
  readonly hint: ReadonlyMap<string, number>;
}

type Pending = { id: string; body: string; created_at: string };

/** The tree of the oldest snapshot newer than `createdAt` that has one: the first row's base. */
async function nearestTree(run: Run, siteId: string, createdAt: string) {
  const row = await run.meter.sql.get<{ id: string }>(
    "SELECT id FROM snapshots WHERE site_id = ? AND created_at >= ? AND tree IS NOT NULL ORDER BY created_at, rowid LIMIT 1",
    [siteId, createdAt],
  );
  const stored = row && (await storedTree(run.meter.sql, row.id));
  return stored?.kind === "tree" ? loadTree(run.meter.sql, siteId, stored.manifest) : undefined;
}

/** Byte counts for `hashes` from the cache and the working copy, in one read. */
async function lookUp(run: Run, siteId: string, hashes: readonly string[]) {
  const json = JSON.stringify(hashes);
  const rows = await run.meter.sql.all<{ hash: string; bytes: number }>(
    `SELECT hash, bytes FROM snapshot_hash_bytes WHERE site_id = ? AND hash IN (SELECT value FROM json_each(?))
     UNION ALL
     SELECT hash, length(CAST(body AS BLOB)) AS bytes FROM nodes WHERE site_id = ? AND hash IN (SELECT value FROM json_each(?))`,
    [siteId, json, siteId, json],
  );
  return new Map(rows.map((r) => [r.hash, r.bytes]));
}

/** Learns the missing byte counts; false when the `head` budget ran out first (sizes kept). */
async function learnBytes(
  run: Run,
  siteId: string,
  missing: readonly string[],
  known: Map<string, number>,
): Promise<boolean> {
  const learned: [string, number][] = [];
  for (const hash of missing) {
    if (run.heads <= 0) break;
    // Each head counts: a body under `BODY_KEY_ORDER`'s second key costs two (RFC-0059 §4.3).
    const head = await headNodeBody(run.blobs, siteId, hash, { onRead: () => run.heads-- });
    if (!head) throw new Error(`snapshot tree backfill: no body stored at ${hash} (${siteId})`);
    known.set(hash, head.size);
    learned.push([hash, head.size]);
  }
  if (learned.length === missing.length) return true;
  if (learned.length > 0)
    await run.meter.sql.run(
      `INSERT OR IGNORE INTO snapshot_hash_bytes (site_id, hash, bytes)
       SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?)`,
      [siteId, JSON.stringify(learned)],
    );
  return false;
}

function nodesOf(body: string): NodeRef[] | undefined {
  try {
    const nodes = (JSON.parse(body) as { nodes?: unknown }).nodes;
    return Array.isArray(nodes) ? (nodes as NodeRef[]) : undefined;
  } catch {
    return undefined;
  }
}

/** Converts one row; the loaded tree (the next row's base), `invalid`, or `budget`. */
async function convert(
  run: Run,
  siteId: string,
  row: Pending,
  base: LoadedTree | undefined,
): Promise<LoadedTree | "invalid" | "budget"> {
  const nodes = nodesOf(row.body);
  if (!nodes) {
    await run.meter.sql.run("UPDATE snapshots SET root = 'invalid' WHERE id = ? AND root IS NULL", [
      row.id,
    ]);
    run.invalid++;
    return "invalid";
  }
  const known = bytesByHash(base);
  let missing: string[] = [];
  for (const hash of new Set(nodes.map((n) => n.hash))) {
    if (known.has(hash)) continue;
    const hinted = run.hint.get(hash);
    if (hinted === undefined) missing.push(hash);
    else known.set(hash, hinted);
  }
  if (missing.length > 0) {
    for (const [hash, bytes] of await lookUp(run, siteId, missing)) known.set(hash, bytes);
    missing = missing.filter((h) => !known.has(h));
    if (!(await learnBytes(run, siteId, missing, known))) return "budget";
  }
  const refs = nodes.map(
    (n): TreeRef => [n.id, n.kind, n.rev, n.hash, known.get(n.hash) as number],
  );
  const built = await buildTree(refs, base);
  const statements: SqlStatement[] = [
    ...bucketStatements(siteId, built, row.created_at),
    {
      // #685: the row keeps its header only; the tree holds its refs.
      sql: "UPDATE snapshots SET root = ?, tree = ?, node_count = ?, body_bytes = ?, body = json_remove(body, '$.nodes') WHERE id = ? AND root IS NULL",
      params: [built.root, built.tree, built.nodeCount, built.bodyBytes, row.id],
    },
  ];
  await run.meter.sql.batch(statements);
  run.meter.take(1);
  return built.loaded;
}

async function convertSite(run: Run, siteId: string): Promise<{ rows: number; done: boolean }> {
  let rows = 0;
  let base: LoadedTree | undefined;
  let first = true;
  for (;;) {
    if (run.meter.out(first ? FIRST_ROW_COST : ROW_COST)) return { rows, done: false };
    const row = await run.meter.sql.get<Pending>(
      "SELECT id, body, created_at FROM snapshots WHERE site_id = ? AND root IS NULL ORDER BY created_at DESC, rowid DESC LIMIT 1",
      [siteId],
    );
    if (!row) {
      await run.meter.sql.run("DELETE FROM snapshot_hash_bytes WHERE site_id = ?", [siteId]);
      return { rows, done: true };
    }
    if (first) base = await nearestTree(run, siteId, row.created_at);
    first = false;
    const out = await convert(run, siteId, row, base);
    if (out === "budget") return { rows, done: false };
    if (out !== "invalid") {
      base = out;
      rows++;
    }
  }
}

/** Strips `nodes` from the site's rows that have a tree; `done` once none is left. */
async function stripSite(run: Run, siteId: string): Promise<{ stripped: number; done: boolean }> {
  let stripped = 0;
  for (;;) {
    if (run.meter.out(1)) return { stripped, done: false };
    const limit = run.meter.room();
    const { changes } = await run.meter.sql.run(STRIP, [siteId, limit]);
    run.meter.take(changes);
    stripped += changes;
    if (changes < limit) return { stripped, done: true };
  }
}

async function backfillSite(run: Run, siteId: string): Promise<BackfilledSite> {
  const converted = await convertSite(run, siteId);
  if (!converted.done) return { siteId, rows: converted.rows, stripped: 0, done: false };
  const { stripped, done } = await stripSite(run, siteId);
  return { siteId, rows: converted.rows, stripped, done };
}

/**
 * Sites with a row to convert or to strip. Each arm walks only the rows of its partial index; an
 * invalid row that still has a `nodes` value (not a list) is never stripped, so it is left out.
 */
async function pendingSites(sql: SqlDriver): Promise<string[]> {
  const rows = await sql.all<{ site_id: string }>(
    `SELECT site_id FROM snapshots WHERE root IS NULL
     UNION SELECT site_id FROM snapshots WHERE ${INLINE_NODES} AND root <> 'invalid' LIMIT ?`,
    [SITES_PER_RUN],
  );
  return rows.map((r) => r.site_id);
}

/**
 * Gives rows without a tree their tree, newest first per site, then strips `nodes` from the site's
 * rows that have one (#685), within `budget` (no bound without one): every site with pending rows,
 * or only `siteId`. Safe to run beside writers and itself.
 */
export async function backfillSnapshotTrees(
  sql: SqlDriver,
  blobs: BlobStore,
  options: {
    readonly budget?: BackfillBudget;
    readonly siteId?: string;
    /** Byte counts already known by hash, so no `head` is needed for them. */
    readonly bytes?: ReadonlyMap<string, number>;
  } = {},
): Promise<BackfillResult> {
  const b = options.budget;
  const meter = new ListValuesMeter(
    sql,
    b ? { entries: b.rows, ms: b.ms, statements: b.statements } : undefined,
  );
  const run: Run = {
    sql,
    blobs,
    meter,
    heads: b?.heads ?? Number.POSITIVE_INFINITY,
    invalid: 0,
    hint: options.bytes ?? new Map(),
  };
  const siteIds = options.siteId ? [options.siteId] : await pendingSites(meter.sql);
  const sites: BackfilledSite[] = [];
  for (const siteId of siteIds) {
    const site = await backfillSite(run, siteId);
    sites.push(site);
    if (!site.done) break;
  }
  return {
    sites,
    exhausted: sites.some((s) => !s.done) || siteIds.length === SITES_PER_RUN,
    invalid: run.invalid,
    stripped: sites.reduce((n, s) => n + s.stripped, 0),
  };
}
