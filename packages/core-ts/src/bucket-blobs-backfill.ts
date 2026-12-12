/**
 * The `bucket_blobs` backfill (RFC-0059 §4.2, phase 3a-A, #763): records the media rows of every
 * `snapshot_buckets` record a writer left unrecorded (`blobs IS NULL`: written before migration
 * 0046, by an import, by the tree backfill, or by release apply without a base row), a page at a
 * time, resumable and idempotent. It runs as the admin Worker's `snapshots.blobs` job and once at
 * `cloudhal studio` start.
 *
 * **Resolving an asset ref** `[id, "asset", rev, hash]`, cheapest first:
 * 1. a row already in `bucket_blobs` for the bucket and asset (a run that stopped part-way);
 * 2. the working copy's node with the same id and hash (`nodes.body`), in the page's own query;
 * 3. the stored body (`readNodeBody`: global key, then site key), one budgeted read each (subrequests on Workers).
 * A body missing from the blob store has no blob to keep: the ref gets no row and is counted.
 *
 * **Writing.** One batch per page: the rows of every bucket of the page (`INSERT OR IGNORE`), then
 * `blobs = 1` for the buckets whose every asset ref was resolved. A bucket some of whose refs
 * wait for a read the budget did not allow keeps its resolved rows and stays NULL, so the next run
 * reads only what is left. Sub-manifests carry no refs and are recorded with no rows.
 */
import type { BlobStore, SqlDriver, SqlStatement } from "@cloudhal/storage";
import {
  assetBlobSha,
  type BucketBlobRow,
  bucketBlobStatements,
  markRecordedStatements,
} from "./bucket-blobs.ts";
import { ListValuesMeter } from "./list-values/meter.ts";
import { readNodeBody } from "./node-bodies.ts";

export interface BucketBlobsBudget {
  /** Bucket records to look at. */
  readonly buckets: number;
  readonly ms: number;
  /** SQL statements (absent: no bound). */
  readonly statements?: number | undefined;
  /** Blob `get` calls for asset bodies the working copy no longer holds (absent: no bound). */
  readonly reads?: number | undefined;
}

export interface BucketBlobsResult {
  /** No unrecorded record is left (of `siteId`, or of every site). */
  readonly done: boolean;
  /** Records looked at. */
  readonly scanned: number;
  /** Records marked recorded (`blobs = 1`). */
  readonly written: number;
  /** Asset refs whose body is in neither the working copy nor the blob store. */
  readonly missing: number;
}

/** Records one page reads at most. */
const PAGE = 50;
/** Statements a page may take: its read, then its batch (rows and the mark, rarely more). */
const PAGE_COST = 4;
/** Sites one run looks at. */
const SITES_PER_RUN = 20;
/**
 * Reads a run may take past its budget, once, to record a single record when nothing else moved.
 * Refs with no blob (or a missing body) leave no row, so they are read again on every run: without
 * this floor a record holding more of them than the budget would never be recorded. A leaf holds
 * about a 256th of the site's nodes, so 400 covers ~100k nodes; on Workers they are subrequests to
 * internal services (1,000 per invocation).
 */
const FLOOR_READS = 400;

interface Run {
  readonly meter: ListValuesMeter;
  readonly blobs: BlobStore;
  reads: number;
  /** SHAs learned from stored bodies in this run, by node hash (`null`: no blob, or missing). */
  readonly learned: Map<string, string | null>;
  scanned: number;
  written: number;
  missing: number;
  /** The floor (`FLOOR_READS`) was used. */
  floored: boolean;
}

/** One row per record of the page, or per asset ref of a leaf (`asset_id` NULL otherwise). */
type PageRow = {
  bucket: string;
  asset_id: string | null;
  node_hash: string | null;
  /** From a row already recorded for this bucket and asset. */
  kept: string | null;
  /** From the working copy's body at the same hash: storage kind and sha256. */
  storage: string | null;
  sha256: string | null;
  found: number | null;
};

const PAGE_SQL = `WITH page AS (
  SELECT hash, body FROM snapshot_buckets WHERE site_id = ? AND blobs IS NULL LIMIT ?
)
SELECT p.hash AS bucket, json_extract(r.value, '$[0]') AS asset_id,
  json_extract(r.value, '$[3]') AS node_hash, bb.sha256 AS kept,
  json_extract(n.body, '$.storage.kind') AS storage, json_extract(n.body, '$.sha256') AS sha256,
  CASE WHEN n.id IS NULL THEN NULL ELSE 1 END AS found
FROM page p
LEFT JOIN json_each(p.body, '$.refs') r ON json_extract(r.value, '$[1]') = 'asset'
LEFT JOIN bucket_blobs bb ON bb.site_id = ? AND bb.bucket_hash = p.hash
  AND bb.asset_id = json_extract(r.value, '$[0]')
LEFT JOIN nodes n ON n.id = json_extract(r.value, '$[0]') AND n.hash = json_extract(r.value, '$[3]')
  AND n.site_id = ?`;

/** A ref's media SHA from SQL alone: a string, `null` for no blob, `undefined` for a read. */
function fromSql(row: PageRow): string | null | undefined {
  if (row.kept !== null) return row.kept;
  if (row.found === null) return undefined;
  return row.storage === "blob" && typeof row.sha256 === "string" ? row.sha256 : null;
}

/** The stored body's SHA; `undefined` when the read budget is spent. */
async function fromBody(
  run: Run,
  siteId: string,
  hash: string,
): Promise<string | null | undefined> {
  if (run.learned.has(hash)) return run.learned.get(hash);
  if (run.reads <= 0) return undefined;
  run.reads--;
  const bytes = await readNodeBody(run.blobs, siteId, hash);
  const sha = bytes ? assetBlobSha(new TextDecoder().decode(bytes)) : null;
  if (!bytes) run.missing++;
  run.learned.set(hash, sha);
  return sha;
}

/** Records one page of `siteId`; false when the site has none left. */
async function page(run: Run, siteId: string, size: number): Promise<boolean> {
  const rows = await run.meter.sql.all<PageRow>(PAGE_SQL, [siteId, size, siteId, siteId]);
  if (rows.length === 0) return false;
  const buckets = new Set<string>();
  const waiting = new Set<string>();
  const out: BucketBlobRow[] = [];
  for (const row of rows) {
    buckets.add(row.bucket);
    if (row.asset_id === null || row.node_hash === null) continue;
    const sha = fromSql(row) ?? (await fromBody(run, siteId, row.node_hash));
    if (sha === undefined) waiting.add(row.bucket);
    else if (sha !== null && row.kept === null) out.push([row.bucket, row.asset_id, sha]);
  }
  const recorded = [...buckets].filter((b) => !waiting.has(b));
  const statements: SqlStatement[] = [
    ...bucketBlobStatements(siteId, out),
    ...markRecordedStatements(siteId, recorded),
  ];
  if (statements.length > 0) await run.meter.sql.batch(statements);
  run.meter.take(buckets.size);
  run.scanned += buckets.size;
  run.written += recorded.length;
  // A page whose every record waits for a read cannot move: stop here, the next run goes on.
  return recorded.length > 0;
}

/** Pages through `siteId`'s unrecorded records; true when none is left. */
async function backfillSite(run: Run, siteId: string): Promise<boolean> {
  for (;;) {
    if (run.meter.out(PAGE_COST)) return false;
    const moved = await page(run, siteId, Math.min(PAGE, run.meter.room()));
    if (!moved && run.written === 0 && !run.floored && !run.meter.out(PAGE_COST)) {
      run.floored = true;
      run.reads = FLOOR_READS;
      const one = await page(run, siteId, 1);
      run.reads = 0;
      if (one) continue;
    }
    if (!moved) {
      const left = await run.meter.sql.get<{ ok: number }>(
        "SELECT 1 AS ok FROM snapshot_buckets WHERE site_id = ? AND blobs IS NULL LIMIT 1",
        [siteId],
      );
      return left === undefined;
    }
  }
}

/**
 * Records `bucket_blobs` for unrecorded tree records within `budget` (no bound without one): every
 * site with some, or only `siteId`. Safe to run beside writers and itself.
 */
export async function backfillBucketBlobs(
  sql: SqlDriver,
  blobs: BlobStore,
  options: { readonly budget?: BucketBlobsBudget; readonly siteId?: string } = {},
): Promise<BucketBlobsResult> {
  const b = options.budget;
  const meter = new ListValuesMeter(
    sql,
    b ? { entries: b.buckets, ms: b.ms, statements: b.statements } : undefined,
  );
  const run: Run = {
    meter,
    blobs,
    reads: b?.reads ?? Number.POSITIVE_INFINITY,
    learned: new Map(),
    scanned: 0,
    written: 0,
    missing: 0,
    floored: false,
  };
  const siteIds = options.siteId
    ? [options.siteId]
    : (
        await meter.sql.all<{ site_id: string }>(
          "SELECT DISTINCT site_id FROM snapshot_buckets WHERE blobs IS NULL LIMIT ?",
          [SITES_PER_RUN],
        )
      ).map((r) => r.site_id);
  let done = siteIds.length < SITES_PER_RUN || options.siteId !== undefined;
  for (const siteId of siteIds)
    if (!(await backfillSite(run, siteId))) {
      done = false;
      break;
    }
  return { done, scanned: run.scanned, written: run.written, missing: run.missing };
}
