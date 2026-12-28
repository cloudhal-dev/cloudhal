/**
 * `cloudhal gc --move-bodies` (RFC-0059 §4.3, phase 3a-B2, #766): copies under a site's key
 * (`nodes/<siteId>/<hash>.json`) the old global bodies (`nodes/<hash>.json`) the site still names,
 * so its sweep can account for them and readers find them with one blob call.
 *
 * The bodies named are the sweep's live set (`LIVE_BODIES`): the working copy's hashes, every
 * bucket's refs (every snapshot with a tree), the target and base hashes of releases and every
 * version `node_history` names. They are walked in hash order, a page at a time, the set work in SQL; each hash
 * costs a `head` of the site key and, when that misses, a `get` of the global key and a `put`.
 * A run stops when its budget is spent and saves the last hash handled in `gc_moves` (migration
 * `0052_gc_moves`, a CAS on the cursor), so the next run goes on from there; a finished pass is
 * started again from the beginning, which only finds the bodies there. Nothing is ever deleted:
 * the global copy stays, for other sites that may share it and for readers on older Workers.
 *
 * A dry run writes nothing, neither bodies nor the cursor: it starts at `from` and answers the
 * cursor to pass back. Worker-safe: each page is two statements with at most seven parameters.
 */
import type { BlobStore, SqlDriver } from "@cloudhal/storage";
import { BLOB_CONCURRENCY, eachLimited } from "../concurrency.ts";
import { NotFoundError } from "../errors.ts";
import { globalBodyKey, nodeBodyKey } from "../node-bodies.ts";
import { LIVE_BODIES, liveBodiesParams } from "./policies.ts";
import { type GcBudget, GcMeter } from "./state.ts";

/**
 * Per run: `objects` counts blob calls, three for a body to copy. Workers Free allows 1,000 calls
 * to R2 and D1 together an invocation (the 50 are for `fetch()` and the Cache API; limits read
 * 2026-12-28), so they do not bind. Two other Free limits pull apart:
 * - 5 million D1 rows read a day: every run reads the whole live set, about 40,000 rows on a site
 *   of 4,500 bodies. At 13 bodies a run (40 calls, before #907) a pass read 14 million; at 40 a
 *   run it reads 4.6 million.
 * - 10 ms of CPU a request, which is not measured here: so 120 calls, not the 1,000 allowed. A run
 *   that is ended keeps its copies, and the next one finds them.
 */
export const MOVE_BODIES_BUDGETS = {
  paid: { objects: 900, ms: 20_000, statements: 40, roots: 0 },
  free: { objects: 120, ms: 4_000, statements: 10, roots: 0 },
} as const satisfies Record<string, GcBudget>;

/** Hashes per page, at most (a page needs three blob calls per hash in the worst case). */
const PAGE = 200;
const CALLS_PER_HASH = 3;
const HASH = /^[0-9a-f]{64}$/;

export interface MoveBodiesCounts {
  /** Copied from the global key to the site key (a dry run: would be). */
  copied: number;
  /** The site key held them already. */
  present: number;
  /** Named, but under neither key (or not a body hash). */
  missing: number;
}

export interface MoveBodiesOptions {
  readonly sql: SqlDriver;
  readonly blobs: BlobStore;
  readonly siteId: string;
  /** Default: Workers Free's. */
  readonly budget?: GcBudget | undefined;
  /** Copy nothing and keep no cursor; count what a run would do. */
  readonly dryRun?: boolean | undefined;
  /** A dry run's start: the `cursor` the last dry run answered. */
  readonly from?: string | undefined;
  readonly now?: Date | undefined;
  readonly clock?: (() => number) | undefined;
}

export interface MoveBodiesResult {
  readonly siteId: string;
  readonly dryRun: boolean;
  /** The pass is not finished: run again (a dry run: with `from: cursor`). */
  readonly more: boolean;
  /** The last hash handled (null: none yet). */
  readonly cursor: string | null;
  /** What this run did. */
  readonly run: MoveBodiesCounts;
  /** The pass so far (a dry run: this run only). */
  readonly pass: MoveBodiesCounts;
}

interface MoveRow {
  cursor: string | null;
  copied: number;
  present: number;
  missing: number;
  finished_at: string | null;
}

const zero = (): MoveBodiesCounts => ({ copied: 0, present: 0, missing: 0 });

/** The pass's row, started (again) when there is none or the last pass finished. */
async function startOrResume(sql: SqlDriver, siteId: string, now: Date): Promise<MoveRow> {
  const row = await sql.get<MoveRow & Record<string, unknown>>(
    "SELECT cursor, copied, present, missing, finished_at FROM gc_moves WHERE site_id = ?",
    [siteId],
  );
  if (row && row.finished_at === null) return row;
  await sql.run(
    `INSERT INTO gc_moves (site_id, started_at) VALUES (?, ?)
ON CONFLICT (site_id) DO UPDATE SET cursor = NULL, copied = 0, present = 0, missing = 0,
  started_at = excluded.started_at, finished_at = NULL
WHERE gc_moves.finished_at IS NOT NULL`,
    [siteId, now.toISOString()],
  );
  return { cursor: null, ...zero(), finished_at: null };
}

/** One page of the live set after `cursor`, in hash order. */
async function livePage(
  sql: SqlDriver,
  siteId: string,
  o: { cursor: string | null; limit: number },
): Promise<string[]> {
  const rows = await sql.all<{ hash: string }>(
    `SELECT hash FROM (${LIVE_BODIES}) WHERE hash IS NOT NULL AND hash > ? ORDER BY hash LIMIT ?`,
    [...liveBodiesParams(siteId), o.cursor ?? "", o.limit],
  );
  return rows.map((r) => r.hash);
}

/** Copies one page's bodies the site key lacks; the blob calls made. */
async function copyPage(
  o: Pick<MoveBodiesOptions, "blobs" | "siteId" | "dryRun">,
  hashes: readonly string[],
  counts: MoveBodiesCounts,
): Promise<number> {
  let calls = 0;
  await eachLimited(hashes, BLOB_CONCURRENCY, async (hash) => {
    if (typeof hash !== "string" || hash.length !== 64 || !HASH.test(hash)) {
      counts.missing++;
      return;
    }
    const key = nodeBodyKey(o.siteId, hash);
    calls++;
    if (await o.blobs.head(key)) {
      counts.present++;
      return;
    }
    calls++;
    const bytes = await o.blobs.get(globalBodyKey(hash));
    if (!bytes) {
      counts.missing++;
      return;
    }
    if (!o.dryRun) {
      calls++;
      await o.blobs.put(key, bytes, { contentType: "application/json" });
    }
    counts.copied++;
  });
  return calls;
}

const add = (a: MoveBodiesCounts, b: MoveBodiesCounts): MoveBodiesCounts => ({
  copied: a.copied + b.copied,
  present: a.present + b.present,
  missing: a.missing + b.missing,
});

/** Saves a page: the cursor (a CAS on the one it started from), the counts, the end of the pass. */
async function savePage(
  sql: SqlDriver,
  siteId: string,
  o: { from: string | null; to: string | null; page: MoveBodiesCounts; done: boolean; now: Date },
): Promise<boolean> {
  const r = await sql.run(
    `UPDATE gc_moves SET cursor = ?, copied = copied + ?, present = present + ?,
  missing = missing + ?, finished_at = ?
WHERE site_id = ? AND finished_at IS NULL AND cursor IS ?`,
    [
      o.to,
      o.page.copied,
      o.page.present,
      o.page.missing,
      o.done ? o.now.toISOString() : null,
      siteId,
      o.from,
    ],
  );
  return r.changes === 1;
}

/** The pass's counts as saved (after another run moved the cursor first). */
async function passCounts(sql: SqlDriver, siteId: string): Promise<MoveBodiesCounts> {
  const r = await sql.get<MoveBodiesCounts & Record<string, unknown>>(
    "SELECT copied, present, missing FROM gc_moves WHERE site_id = ?",
    [siteId],
  );
  return r ? { copied: r.copied, present: r.present, missing: r.missing } : zero();
}

/** One budgeted run of the site's pass (see the module comment). */
export async function moveBodies(o: MoveBodiesOptions): Promise<MoveBodiesResult> {
  const meter = new GcMeter(o.budget ?? MOVE_BODIES_BUDGETS.free, o.clock);
  const sql = meter.counted(o.sql);
  const now = o.now ?? new Date();
  const dryRun = o.dryRun === true;
  if (o.from !== undefined && !HASH.test(o.from)) throw new Error("from: a body hash");
  const site = await sql.get("SELECT 1 AS ok FROM nodes WHERE id = ? AND kind = 'site'", [
    o.siteId,
  ]);
  if (!site) throw new NotFoundError("site", o.siteId);
  const row = dryRun ? undefined : await startOrResume(sql, o.siteId, now);
  let cursor = dryRun ? (o.from ?? null) : (row?.cursor ?? null);
  const run = zero();
  let more = true;
  let raced = false;
  while (meter.fits(2)) {
    const limit = Math.min(PAGE, Math.floor(meter.objectsLeft() / CALLS_PER_HASH));
    if (limit < 1) break;
    const hashes = await livePage(sql, o.siteId, { cursor, limit });
    const page = zero();
    meter.spend(await copyPage({ ...o, dryRun }, hashes, page));
    const done = hashes.length < limit;
    const to = hashes.at(-1) ?? cursor;
    Object.assign(run, add(run, page));
    if (!dryRun && !(await savePage(sql, o.siteId, { from: cursor, to, page, done, now }))) {
      // Another run moved the cursor first: its cursor and counts stand; this page's copies are
      // there for the next run to find.
      raced = true;
      break;
    }
    cursor = to;
    if (done) {
      more = false;
      break;
    }
  }
  const pass = !row ? run : raced ? await passCounts(o.sql, o.siteId) : add(row, run);
  return { siteId: o.siteId, dryRun, more, cursor, run, pass };
}
