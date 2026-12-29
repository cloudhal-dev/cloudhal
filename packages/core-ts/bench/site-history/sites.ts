/** The measured sites: seeding, a long synthetic history, and what a run left behind. */
import type { ContentEntry } from "@cloudhal/core-contracts";
import type { SqlDriver } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { canonicalJson, sha256Hex } from "../../src/hash.ts";
import { ID_PREFIX, newId } from "../../src/ids.ts";
import { seedStarterSite } from "../../src/index.ts";
import { graphBatch } from "../../src/node-marks.ts";
import { insertNodeStatement } from "../../src/node-sql.ts";
import { type LoadedTree, parseManifest, type TreeRef } from "../../src/snapshot-tree.ts";
import { loadTree } from "../../src/snapshot-tree-sql.ts";
import { MOVED_TABLES } from "./move.ts";
import type { BenchEnv } from "./object.ts";
import { dirtyKeys, patchTree, readHead, recordStatements } from "./patch.ts";
import { ACTOR, type Arm, LABEL, side } from "./saves.ts";

const WORDS =
  "lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore";

function markdown(bytes: number): string {
  let out = "Revision 0.\n";
  for (let i = 1; out.length < bytes; i++)
    out += `\n## Section ${i}\n\n${`${WORDS}. `.repeat(4).trimEnd()}\n`;
  return out;
}

export interface SeededSite {
  readonly siteId: string;
  readonly entryIds: readonly string[];
  readonly nodes: number;
}

/** A starter site filled to `nodes` nodes with articles of `bodyBytes`, and its first snapshot. */
export async function seedSite(
  env: BenchEnv,
  o: { readonly arm: Arm; readonly nodes: number; readonly bodyBytes: number },
): Promise<SeededSite> {
  const { store, sql } = side(env);
  const site = await seedStarterSite(store, {
    name: "Bench",
    slug: `bench-${crypto.randomUUID()}`,
  });
  const terms = await sql.all<{ body: string }>(
    "SELECT body FROM nodes WHERE site_id = ? AND kind = 'term'",
    [site.id],
  );
  const news = terms
    .map((t) => JSON.parse(t.body) as { id: string; slug: string })
    .find((t) => t.slug === "news");
  if (!news) throw new Error("bench: the starter has no news term");
  const first = await store.createContentEntry({
    siteId: site.id,
    collection: "posts",
    slug: "entry-0",
    locale: "en",
    status: "published",
    title: "Entry, revision 0",
    summary: "A synthetic article.",
    body: { format: "markdown", value: markdown(o.bodyBytes) },
    fields: {},
    tags: [],
    terms: { category: { ids: [news.id], primary: news.id } },
    author: ACTOR,
  });
  const count = await countNodes(sql, site.id);
  const entries: ContentEntry[] = Array.from({ length: Math.max(0, o.nodes - count) }, (_, i) => ({
    ...first,
    id: newId(ID_PREFIX.contentEntry),
    slug: `entry-${i + 1}`,
  }));
  for (let i = 0; i < entries.length; i += 100)
    await graphBatch(
      sql,
      await Promise.all(
        entries
          .slice(i, i + 100)
          .map((e) => insertNodeStatement("contentEntry", e, first.createdAt)),
      ),
      { actor: ACTOR, at: first.createdAt },
    );
  await store.createSnapshot(site.id, { actor: ACTOR, reason: "agentMutation", label: LABEL });
  // That snapshot holds everything, so the measured saves start from an empty dirty set.
  await sql.run("DELETE FROM site_dirty WHERE site_id = ?", [site.id]);
  if (o.arm === "object") await createObject(env, site.id);
  return {
    siteId: site.id,
    entryIds: [first.id, ...entries.map((e) => e.id)],
    nodes: await countNodes(sql, site.id),
  };
}

async function countNodes(sql: SqlDriver, siteId: string): Promise<number> {
  const row = await sql.get<{ n: number }>("SELECT count(*) AS n FROM nodes WHERE site_id = ?", [
    siteId,
  ]);
  return row?.n ?? 0;
}

/**
 * The object of a site with D1's own history tables, and the site's rows copied into it: those
 * created since `since`, when given (a far date copies none).
 */
export async function createObject(env: BenchEnv, siteId: string, since?: string): Promise<void> {
  const tables = [...MOVED_TABLES, "gc_objects", "gc_state"];
  const { results } = await env.DB.prepare(
    `SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL AND tbl_name IN (${tables.map(() => "?").join(", ")})
ORDER BY type = 'table' DESC, rowid`,
  )
    .bind(...tables)
    .all<{ sql: string }>();
  const stub = env.HISTORY.get(env.HISTORY.idFromName(siteId));
  await stub.create(results.map((r) => r.sql));
  await stub.startMove({ siteId, alarmMs: 5_000, since });
  while (!(await stub.moveState())?.done) await new Promise((r) => setTimeout(r, 5));
}

/**
 * One agent's work: sessions of 20 saves a minute apart, half an hour between sessions, and four
 * saves in a row on each of a session's five articles. An assumption, and it decides what a squash
 * frees: a session that never returns to an article leaves no record to collect.
 */
const SESSION = 20;
const SAVES_AN_ARTICLE = 4;
const MINUTE = 60_000;
const at = (start: number, i: number) =>
  new Date(start + (i + Math.floor(i / SESSION) * 30) * MINUTE).toISOString();

/**
 * `count` one-article snapshots after the site's newest, `from` on in the sequence, written with
 * the product's statements 40 to a batch. The history is real in shape and size (rows, indexes,
 * records); the hashes name no body.
 */
export async function fillHistory(
  env: BenchEnv,
  o: { siteId: string; from: number; count: number; start: number },
): Promise<void> {
  const sql = new D1Driver(env.DB);
  // The seed's own snapshot becomes the oldest, so the sequence goes on from its newest each call.
  if (o.from === 0)
    for (const t of ["snapshots", "snapshot_buckets", "node_history"])
      await sql.run(`UPDATE ${t} SET created_at = ? WHERE site_id = ?`, [
        at(o.start, -1),
        o.siteId,
      ]);
  let head = await readHead(sql, o.siteId);
  if (!head) throw new Error("bench: the site has no snapshot");
  const full = await loadTree(sql, o.siteId, head.manifest);
  const leaves = new Map(full.leaves);
  const hashes = new Map(full.leafHashes);
  const refs = new Map<string, TreeRef>();
  for (const leaf of leaves.values())
    for (const r of leaf) if (r[1] === "contentEntry") refs.set(r[0], r);
  const ids = [...refs.keys()];
  let batch: Parameters<typeof sql.batch>[0][number][] = [];
  for (let i = o.from; i < o.from + o.count; i++) {
    const id = ids[(Math.floor(i / SAVES_AN_ARTICLE) * 7919) % ids.length] as string;
    const was = refs.get(id) as TreeRef;
    const ref: TreeRef = [id, was[1], was[2] + 1, await sha256Hex(`${id} ${i}`), was[4]];
    refs.set(id, ref);
    const createdAt = at(o.start, i);
    const input = {
      siteId: o.siteId,
      siteRev: 1,
      actor: ACTOR,
      label: LABEL,
      startedAt: createdAt,
      dirty: [{ id, ref }],
    };
    const keys = await dirtyKeys(input.dirty);
    const pick = <T>(m: ReadonlyMap<string, T>) =>
      new Map([...keys].flatMap((k) => (m.has(k) ? [[k, m.get(k) as T] as const] : [])));
    const part: LoadedTree = {
      manifest: head.manifest,
      leaves: pick(leaves),
      leafHashes: pick(hashes),
    };
    const patched = await patchTree(head.manifest, part, input.dirty, { keys });
    const w = recordStatements(input, head, patched, { createdAt, onHead: false });
    for (const [k, v] of patched.tree.loaded.leaves) leaves.set(k, v);
    for (const [k, v] of patched.tree.loaded.leafHashes) hashes.set(k, v);
    head = { id: w.id, root: patched.tree.root, manifest: patched.tree.loaded.manifest };
    batch.push(...w.statements);
    if ((i + 1) % 40 === 0 || i + 1 === o.from + o.count) {
      await sql.batch(batch);
      batch = [];
    }
  }
}

type Query = (sql: string, params: readonly (string | number)[]) => Promise<unknown[]>;

function historyQuery(env: BenchEnv, arm: Arm, siteId: string): Query {
  if (arm !== "object") return (sql, params) => new D1Driver(env.DB).all(sql, params);
  const stub = env.HISTORY.get(env.HISTORY.idFromName(siteId));
  return (sql, params) => stub.query(sql, params) as Promise<unknown[]>;
}

export interface Check {
  /** Nodes whose ref in the newest snapshot is not the working copy's and that nothing marks. */
  readonly drift: number;
  /** The same with the marked ones: the next snapshot takes those. */
  readonly behind: number;
  /** What those are: the kind, and whether the mark names the version the node has now. */
  readonly waiting: readonly string[];
  /** Nodes still marked dirty (the next save takes them). */
  readonly pending: number;
  readonly snapshots: number;
  /** Snapshots that changed nothing (another one had taken the save's change). */
  readonly empty: number;
  /** Snapshots that share their parent with an earlier one. */
  readonly forks: number;
  /** `node_history` rows that repeat a version another snapshot already recorded. */
  readonly repeated: number;
}

/** Compares the newest tree with the working copy and counts what concurrency left behind. */
export async function check(env: BenchEnv, arm: Arm, siteId: string): Promise<Check> {
  const d1 = new D1Driver(env.DB);
  const q = historyQuery(env, arm, siteId);
  const n = async (sql: string) => ((await q(sql, [siteId])) as { n: number }[])[0]?.n ?? 0;
  const history: Pick<SqlDriver, "get" | "all"> = {
    all: (sql, params) => q(sql, (params ?? []) as string[]) as Promise<never[]>,
    get: async (sql, params) => (await q(sql, (params ?? []) as string[]))[0] as never,
  };
  const head = await readHead(history as SqlDriver, siteId);
  const tree = head && (await loadTree(history as SqlDriver, siteId, head.manifest));
  const refs = new Map([...(tree?.leaves.values() ?? [])].flat().map((r) => [r[0], r[3]]));
  const rows = await d1.all<{ id: string; kind: string; hash: string }>(
    "SELECT id, kind, hash FROM nodes WHERE site_id = ?",
    [siteId],
  );
  const marked = new Map(
    (
      await d1.all<{ id: string; hash: string }>(
        "SELECT node_id AS id, hash FROM site_dirty WHERE site_id = ? AND node_id <> '*'",
        [siteId],
      )
    ).map((r) => [r.id, r.hash]),
  );
  const behind = rows.filter((r) => refs.get(r.id) !== r.hash);
  return {
    behind: behind.length,
    waiting: behind.map(
      (r) => `${r.kind} (${marked.get(r.id) === r.hash ? "marked at this version" : "NOT MARKED"})`,
    ),
    drift: behind.filter((r) => marked.get(r.id) !== r.hash).length,
    pending: marked.size,
    snapshots: await n("SELECT count(*) AS n FROM snapshots WHERE site_id = ?"),
    empty: await n(
      "SELECT count(*) AS n FROM snapshots s WHERE site_id = ? AND NOT EXISTS (SELECT 1 FROM node_history h WHERE h.snapshot_id = s.id)",
    ),
    forks: await n(
      "SELECT count(*) - count(DISTINCT parent_id) AS n FROM snapshots WHERE site_id = ? AND parent_id IS NOT NULL",
    ),
    repeated: await n(
      "SELECT count(*) - count(DISTINCT node_id || hash) AS n FROM node_history WHERE site_id = ?",
    ),
  };
}

/**
 * What the site's manifests would take cut in two levels: 16 groups of 16 buckets by the key's
 * first digit, each group a record shared like a bucket, and a top list of 16 in the row. Counted
 * over the stored trees, nothing written.
 */
export async function twoLevels(env: BenchEnv, siteId: string): Promise<unknown> {
  const out = { snapshots: 0, now: 0, top: 0, groups: 0, groupBytes: 0 };
  const seen = new Set<string>();
  for (let offset = 0; ; offset += 200) {
    const { results } = await env.DB.prepare(
      "SELECT tree FROM snapshots WHERE site_id = ? ORDER BY created_at, rowid LIMIT 200 OFFSET ?",
    )
      .bind(siteId, offset)
      .all<{ tree: string }>();
    for (const { tree } of results) {
      const groups = new Map<string, unknown[]>();
      for (const e of parseManifest(tree).buckets) {
        const key = e[0].slice(0, 1);
        groups.set(key, [...(groups.get(key) ?? []), e]);
      }
      const top: unknown[] = [];
      for (const [key, buckets] of groups) {
        const text = canonicalJson({ v: 1, buckets });
        const hash = await sha256Hex(text);
        top.push([key, hash, buckets.length, text.length, 2]);
        if (!seen.has(hash)) out.groupBytes += text.length;
        seen.add(hash);
      }
      out.snapshots++;
      out.now += tree.length;
      out.top += canonicalJson({ v: "tree/1", buckets: top }).length;
    }
    if (results.length < 200) return { ...out, groups: seen.size };
  }
}

/** Stored bytes of the site's newest `count` snapshots: row, new records and history rows. */
export async function bytesPerSnapshot(
  env: BenchEnv,
  o: { readonly arm: Arm; readonly siteId: string; readonly count: number },
): Promise<number> {
  const q = historyQuery(env, o.arm, o.siteId);
  const newest = (columns: string) =>
    `(SELECT ${columns} FROM snapshots WHERE site_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?)`;
  // The constants are the ids, dates and index entries beside each text.
  const rows = (await q(
    `SELECT (SELECT sum(n) FROM ${newest("length(tree) + length(body) + 350 AS n")}) AS rows,
  (SELECT sum(length(body) + 250) FROM snapshot_buckets WHERE site_id = ?
    AND created_at >= (SELECT min(created_at) FROM ${newest("created_at")})) AS records,
  (SELECT sum(length(actor) + 450) FROM node_history WHERE snapshot_id IN ${newest("id")}) AS history`,
    [o.siteId, o.count, o.siteId, o.siteId, o.count, o.siteId, o.count],
  )) as { rows: number; records: number; history: number }[];
  const r = rows[0];
  return r ? (r.rows + r.records + r.history) / o.count : 0;
}
