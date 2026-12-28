/**
 * The Worker of the `SiteHistory` measurement (#678, RFC-0059 §7): one route per step, called by
 * `run.ts`. Not product code: no auth, and the caller names the site. How to run it: `run.ts`.
 */
import "../../../cloudflare/src/workerd-prelude.ts";
import { migrate, migrations } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { reachedBuckets } from "../../src/gc/sweep-buckets.ts";
import { GC_BUDGETS, parseGcModes, runGc, runSquash } from "../../src/index.ts";
import { meteredBlobs, meteredD1, zeroCounts } from "./meter.ts";
import type { MoveOptions } from "./move.ts";
import type { BenchEnv } from "./object.ts";
import { lateCall, type SaveInput, save } from "./saves.ts";
import {
  bytesPerSnapshot,
  check,
  createObject,
  fillHistory,
  seedSite,
  twoLevels,
} from "./sites.ts";

export { SiteHistory } from "./object.ts";

const stubOf = (env: BenchEnv, siteId: string) => env.HISTORY.get(env.HISTORY.idFromName(siteId));

/** D1's size and what the history tables hold, by column. */
async function sizes(env: BenchEnv): Promise<unknown> {
  const r = await env.DB.prepare(
    `SELECT (SELECT count(*) FROM snapshots) AS snapshots,
  (SELECT sum(length(tree)) FROM snapshots) AS manifests,
  (SELECT sum(length(body)) FROM snapshots) AS headers,
  (SELECT count(*) FROM snapshot_buckets) AS buckets,
  (SELECT sum(length(body)) FROM snapshot_buckets) AS bucketBytes,
  (SELECT count(*) FROM node_history) AS history,
  (SELECT sum(length(node_id) + length(snapshot_id) + length(hash) + length(actor) + length(created_at) + 40) FROM node_history) AS historyBytes,
  (SELECT count(*) FROM nodes) AS nodes,
  (SELECT sum(length(body)) FROM nodes) AS nodeBytes`,
  ).all();
  const pages = await env.DB.prepare(
    "SELECT (SELECT freelist_count FROM pragma_freelist_count()) AS free, (SELECT page_size FROM pragma_page_size()) AS size",
  )
    .first<{ free: number; size: number }>()
    .catch(() => null);
  return {
    ...r.results[0],
    database: r.meta.size_after,
    free: pages ? pages.free * pages.size : null,
  };
}

/** The sweep's live set over the site's oldest `limit` snapshots, as its own query. */
async function liveSet(env: BenchEnv, o: { siteId: string; before?: string }): Promise<unknown> {
  const where = "s.site_id = ? AND s.tree IS NOT NULL AND s.created_at < ?";
  const t0 = performance.now();
  const r = await env.DB.prepare(`${reachedBuckets(where)} SELECT hash FROM live`)
    .bind(o.siteId, o.before ?? "9", o.siteId)
    .all();
  return { ms: performance.now() - t0, hashes: r.results.length, read: r.meta.rows_read };
}

/** Runs the squash, then the sweep's bucket step, to their ends with the paid plan's budgets. */
async function squash(env: BenchEnv, o: { siteId: string }): Promise<unknown> {
  await env.DB.prepare(
    'UPDATE nodes SET body = json_set(body, \'$.history\', json(\'{"squash":{"after":"P30D"}}\')) WHERE id = ?',
  )
    .bind(o.siteId)
    .run();
  const counts = zeroCounts();
  const sql = new D1Driver(meteredD1(env.DB, counts));
  const out: Record<string, unknown> & { folded: number; runs: number; sweeps: number } = {
    folded: 0,
    runs: 0,
    sweeps: 0,
  };
  for (let more = true; more; out.runs++) {
    const r = await runSquash({ sql, siteId: o.siteId, budget: GC_BUDGETS.paid });
    out.folded += r.folded;
    more = r.more;
  }
  const modes = parseGcModes("off,buckets:on");
  for (let more = true; more; out.sweeps++) {
    const r = await runGc({
      sql,
      blobs: meteredBlobs(counts),
      modes,
      siteId: o.siteId,
      budget: GC_BUDGETS.paid,
    });
    more = r.more;
    if (!more) out.report = r.report?.skipped ?? r.report?.steps.buckets;
  }
  return { ...out, counts };
}

/** Row counts and a sum per table on both sides, after a move. */
async function compareMove(env: BenchEnv, o: { siteId: string }): Promise<unknown> {
  const queries = {
    snapshots: "SELECT count(*) AS n, sum(length(tree)) AS s, max(root) AS m FROM snapshots",
    snapshot_buckets:
      "SELECT count(*) AS n, sum(length(body)) AS s, max(hash) AS m FROM snapshot_buckets",
    node_history: "SELECT count(*) AS n, sum(rev) AS s, max(hash) AS m FROM node_history",
  };
  const stub = stubOf(env, o.siteId);
  const out: Record<string, boolean> = {};
  for (const [table, sql] of Object.entries(queries)) {
    const q = `${sql} WHERE site_id = ?`;
    const there = await stub.query(q, [o.siteId]);
    const here = await env.DB.prepare(q).bind(o.siteId).all();
    out[table] = JSON.stringify(there[0]) === JSON.stringify(here.results[0]);
  }
  return { equal: out, size: await stub.size() };
}

/** When the newest hundredth of a site's snapshots began. */
async function newestPercent(env: BenchEnv, o: { siteId: string }): Promise<unknown> {
  return env.DB.prepare(
    `SELECT created_at AS at FROM snapshots WHERE site_id = ? ORDER BY created_at DESC, rowid DESC
LIMIT 1 OFFSET (SELECT count(*) / 100 FROM snapshots WHERE site_id = ?)`,
  )
    .bind(o.siteId, o.siteId)
    .first();
}

async function setUp(env: BenchEnv): Promise<unknown> {
  await migrate(new D1Driver(env.DB), migrations);
  await env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS site_dirty (site_id TEXT NOT NULL, node_id TEXT NOT NULL, hash TEXT, PRIMARY KEY (site_id, node_id)) WITHOUT ROWID",
  ).run();
  return {};
}

// biome-ignore lint/suspicious/noExplicitAny: each route's body is typed where it is used
type Route = (env: BenchEnv, body: any) => Promise<unknown>;

const ROUTES: Readonly<Record<string, Route>> = {
  "/noop": async () => ({}),
  "/ping-d1": async (env) => ({ ok: await env.DB.prepare("SELECT 1 AS ok").first("ok") }),
  "/ping-object": async (env) => ({ ok: await stubOf(env, "ping").ping() }),
  "/setup": setUp,
  "/seed": seedSite,
  "/save": (env, body: SaveInput) => save(env, body),
  "/late-call": (env, body) => lateCall(env, body),
  "/bytes": async (env, body) => ({ bytes: await bytesPerSnapshot(env, body) }),
  "/two-levels": (env, body) => twoLevels(env, body.siteId),
  "/check": (env, body) => check(env, body.arm, body.siteId),
  "/fill": (env, body) => fillHistory(env, body),
  "/sizes": sizes,
  "/newest": newestPercent,
  "/live-set": liveSet,
  "/live-set-object": (env, body) => stubOf(env, body.siteId).liveSet(body.siteId),
  "/squash": squash,
  "/create-object": (env, body) => createObject(env, body.siteId, body.since),
  "/move": (env, body: MoveOptions) => stubOf(env, body.siteId).startMove(body),
  "/move-state": async (env, body) => stubOf(env, body.siteId).moveState(),
  "/move-compare": compareMove,
};

export default {
  async fetch(request: Request, env: BenchEnv): Promise<Response> {
    const route = ROUTES[new URL(request.url).pathname];
    if (!route) return new Response("not found", { status: 404 });
    try {
      return Response.json((await route(env, await request.json())) ?? {});
    } catch (e) {
      console.error(e);
      return new Response(e instanceof Error ? e.message : "failed", { status: 500 });
    }
  },
};
