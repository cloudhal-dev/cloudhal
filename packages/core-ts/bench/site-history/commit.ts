/**
 * RFC-0063 phase 4, measured before it is built: how long D1 takes for the one batch that puts a
 * staged import in place. The staging tables and the batch are the RFC's (§3); not product code.
 *
 * A node is one language of a long post: about 17 KB, three to a translation group, each with one
 * asset and one entry reference (assumed). Left out, being small whatever the site's size: the
 * import hold, releases, hosts and the list values' reset. The Worker makes the bodies itself, so
 * no upload is timed.
 */
import type { BenchEnv } from "./object.ts";
import type { Bench } from "./runtime.ts";
import { median, table } from "./stats.ts";

/** Nodes of one staging statement: about 1 MB, as a page of the import would hold. */
const PAGE = 55;
const LOCALES = ["en", "tr", "de"] as const;
const SENTENCE = "lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor. ";

const TABLES = [
  `CREATE TABLE IF NOT EXISTS site_imports (
  site_id TEXT PRIMARY KEY, id TEXT NOT NULL, mode TEXT NOT NULL, state TEXT NOT NULL,
  result TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS site_import_nodes (
  site_id TEXT NOT NULL, node_id TEXT NOT NULL, import_id TEXT NOT NULL, base_hash TEXT,
  body TEXT, meta TEXT, refs TEXT, PRIMARY KEY (site_id, node_id))`,
];

export interface StageInput {
  readonly siteId: string;
  readonly importId: string;
  /** The revision written: over 1, the nodes are there already. */
  readonly rev: number;
  readonly from: number;
  readonly count: number;
  readonly bodyBytes: number;
}

const nodeId = (siteId: string, i: number) => `ent_${siteId}_${i}`;
const hashOf = (rev: number, i: number) => `${rev}`.padStart(4, "0") + `${i}`.padStart(60, "0");

function staged(o: StageInput, i: number): unknown[] {
  const id = nodeId(o.siteId, i);
  const post = Math.floor(i / LOCALES.length);
  const locale = LOCALES[i % LOCALES.length] as string;
  const at = "2026-12-30T00:00:00.000Z";
  const body = JSON.stringify({
    id,
    siteId: o.siteId,
    schemaVersion: 1,
    rev: o.rev,
    collection: "posts",
    slug: `post-${post}`,
    locale,
    status: "published",
    title: `Post ${post}, revision ${o.rev}`,
    translation: { group: `trg_${o.siteId}_${post}` },
    body: {
      format: "markdown",
      value: SENTENCE.repeat(Math.ceil(o.bodyBytes / SENTENCE.length)).slice(0, o.bodyBytes),
    },
    createdAt: at,
    updatedAt: at,
  });
  return [
    id,
    o.rev > 1 ? hashOf(o.rev - 1, i) : null,
    body,
    JSON.stringify(["contentEntry", `posts/${locale}/post-${post}`, o.rev, hashOf(o.rev, i), at]),
    JSON.stringify({ a: [[`ast_${post % 500}`, "body"]], e: [[`ent_target_${post % 500}`]] }),
  ];
}

export async function stage(env: BenchEnv, o: StageInput): Promise<unknown> {
  if (o.from === 0) {
    await env.DB.batch(TABLES.map((sql) => env.DB.prepare(sql)));
    await env.DB.prepare(
      "INSERT OR REPLACE INTO site_imports (site_id, id, mode, state, created_at) VALUES (?, ?, 'replace', 'open', '')",
    )
      .bind(o.siteId, o.importId)
      .run();
  }
  for (let i = o.from; i < o.from + o.count; i += PAGE) {
    const size = Math.min(PAGE, o.from + o.count - i);
    const rows = Array.from({ length: size }, (_, k) => staged(o, i + k));
    await env.DB.prepare(
      `INSERT INTO site_import_nodes (site_id, node_id, import_id, base_hash, body, meta, refs)
SELECT ?, json_extract(value, '$[0]'), ?, json_extract(value, '$[1]'), json_extract(value, '$[2]'),
  json_extract(value, '$[3]'), json_extract(value, '$[4]') FROM json_each(?)`,
    )
      .bind(o.siteId, o.importId, JSON.stringify(rows))
      .run();
  }
  return {};
}

const MINE = "SELECT node_id FROM site_import_nodes WHERE site_id = ?1 AND import_id = ?2";
const STAGED = "site_import_nodes i WHERE i.site_id = ?1 AND i.import_id = ?2";

const COMMIT: readonly (readonly [name: string, sql: string])[] = [
  [
    "guard",
    `INSERT INTO site_imports (site_id, id, mode, state, created_at)
SELECT ?1, ?2, '', NULL, '' WHERE NOT EXISTS (
    SELECT 1 FROM site_imports WHERE site_id = ?1 AND id = ?2 AND state = 'open')
  OR (SELECT count(*) FROM site_import_nodes WHERE site_id = ?1 AND import_id = ?2) <> ?3
  OR EXISTS (SELECT 1 FROM site_import_nodes i LEFT JOIN nodes n ON n.id = i.node_id
             WHERE i.site_id = ?1 AND i.import_id = ?2 AND n.hash IS NOT i.base_hash)`,
  ],
  ["delete nodes", `DELETE FROM nodes WHERE site_id = ?1 AND id IN (${MINE})`],
  [
    "insert nodes",
    `INSERT INTO nodes (id, site_id, kind, key, rev, hash, body, created_at, updated_at, marked)
SELECT i.node_id, i.site_id, json_extract(i.meta, '$[0]'), json_extract(i.meta, '$[1]'),
  json_extract(i.meta, '$[2]'), json_extract(i.meta, '$[3]'), i.body, json_extract(i.meta, '$[4]'),
  json_extract(i.meta, '$[4]'), json_extract(i.meta, '$[3]') FROM ${STAGED} AND i.body IS NOT NULL`,
  ],
  ["delete asset_refs", `DELETE FROM asset_refs WHERE site_id = ?1 AND node_id IN (${MINE})`],
  [
    "insert asset_refs",
    `INSERT INTO asset_refs (site_id, asset_id, node_id, node_kind, field)
SELECT i.site_id, json_extract(r.value, '$[0]'), i.node_id, 'contentEntry', json_extract(r.value, '$[1]')
FROM site_import_nodes i JOIN json_each(i.refs, '$.a') r WHERE i.site_id = ?1 AND i.import_id = ?2`,
  ],
  ["delete entry_refs", `DELETE FROM entry_refs WHERE site_id = ?1 AND source_id IN (${MINE})`],
  [
    "insert entry_refs",
    `INSERT INTO entry_refs (site_id, target_id, source_id, source_collection, field, root_key, shared, source_status)
SELECT i.site_id, json_extract(r.value, '$[0]'), i.node_id, 'posts', 'related', 'related', 0, 'published'
FROM site_import_nodes i JOIN json_each(i.refs, '$.e') r WHERE i.site_id = ?1 AND i.import_id = ?2`,
  ],
  ["done", "UPDATE site_imports SET state = 'committed' WHERE site_id = ?1 AND id = ?2"],
];

export interface CommitResult {
  /** SQL time of each statement, as D1 reports it. */
  readonly statements: Readonly<Record<string, number>>;
  readonly written: number;
}

export async function commit(
  env: BenchEnv,
  o: { readonly siteId: string; readonly importId: string; readonly count: number },
): Promise<CommitResult> {
  const results = await env.DB.batch(
    COMMIT.map(([name, sql]) =>
      name === "guard"
        ? env.DB.prepare(sql).bind(o.siteId, o.importId, o.count)
        : env.DB.prepare(sql).bind(o.siteId, o.importId),
    ),
  );
  return {
    statements: Object.fromEntries(
      results.map((r, i) => [COMMIT[i]?.[0] as string, Math.round(r.meta.duration)]),
    ),
    written: results.reduce((n, r) => n + (r.meta.rows_written ?? 0), 0),
  };
}

/** Drops the committed rows, as the import after it would. */
export const unstage = (env: BenchEnv, o: { readonly siteId: string }): Promise<unknown> =>
  env.DB.prepare("DELETE FROM site_import_nodes WHERE site_id = ?").bind(o.siteId).run();

/** One-query requests in a row until `stop`: how long another site's query waits meanwhile. */
async function pings(bench: Bench, stop: { now: boolean }): Promise<number[]> {
  const ms: number[] = [];
  while (!stop.now) {
    const t0 = performance.now();
    await bench.call("/ping-d1").catch(() => {});
    ms.push(performance.now() - t0);
    await new Promise((r) => setTimeout(r, 50));
  }
  return ms;
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** A new site, then the same one replaced as a whole, twice. */
export async function commits(
  bench: Bench,
  o: { readonly sizes: readonly number[]; readonly bodyBytes: number },
): Promise<string> {
  const rows: (string | number)[][] = [];
  for (const count of o.sizes) {
    const siteId = `c${count}x${Date.now().toString(36)}`;
    for (const rev of [1, 2, 3]) {
      const importId = `imp_${rev}`;
      const t0 = performance.now();
      const step = PAGE * 4;
      for (let from = 0; from < count; from += step)
        await bench.call("/stage", {
          siteId,
          importId,
          rev,
          from,
          count: Math.min(step, count - from),
          bodyBytes: o.bodyBytes,
        });
      const stagedMs = performance.now() - t0;
      const stop = { now: false };
      const waiting = pings(bench, stop);
      const t1 = performance.now();
      let result: CommitResult | string;
      try {
        result = await bench.call<CommitResult>("/commit", { siteId, importId, count });
      } catch (e) {
        result = String((e as Error).message).slice(0, 200);
      }
      const ms = performance.now() - t1;
      stop.now = true;
      const waited = await waiting;
      const failed = typeof result === "string";
      const sql = typeof result === "string" ? {} : result.statements;
      rows.push([
        count,
        rev === 1 ? "new site" : "replaced",
        seconds(stagedMs),
        seconds(ms),
        typeof result === "string"
          ? result
          : `${seconds(Object.values(sql).reduce((n, x) => n + x, 0))}: ${Object.entries(sql)
              .filter(([, x]) => x >= 50)
              .map(([name, x]) => `${name} ${x}`)
              .join(", ")}`,
        typeof result === "string" ? "" : result.written,
        `${Math.round(median(waited))} / ${Math.round(Math.max(...waited))}`,
      ]);
      console.log(`! ${rows.at(-1)?.join(" | ")}`);
      if (failed) break;
      await bench.call("/unstage", { siteId });
    }
  }
  return table(
    [
      "nodes",
      "import",
      "staging",
      "commit, whole request",
      "SQL time, and the statements over 50 ms",
      "rows written",
      "another query meanwhile, ms p50 / longest",
    ],
    rows,
  );
}
