/**
 * The snapshots of an import in pages (RFC-0063 §3, #986), each with its tree.
 *
 * **The tree is checked against the records the site has**, not read: `objects.ts` stored each of
 * them only as the record its refs build, with its bodies there. So what is left to ask of a
 * snapshot is that its manifest names such records under their own keys, with their counts and
 * bytes, and that the header and the columns add them up. A page therefore costs what its rows
 * weigh, whatever the site does.
 *
 * **History rows** (`node_history`) are the diff with the parent's tree, by the top-level buckets
 * that differ (`sync-history.ts` says why); here in SQL, so that a first snapshot of a large site
 * brings none of its refs into the Worker. A parent the site does not have, or has folded, gives
 * no rows.
 *
 * Snapshots are immutable: one the site has is left as it is, and so is a folded one, but for the
 * one the site's node points production at (`foldedPointer`). Worker-safe.
 */
import { assertValid, type Site, type SnapshotV2 } from "@cloudhal/core-contracts";
import type { SqlStatement } from "@cloudhal/storage";
import { canonicalJson, sha256Hex } from "../hash.ts";
import { type Manifest, TREE_FORMAT, topKeyOf } from "../snapshot-tree.ts";
import type { SnapshotTreeRow } from "../sync-bundle.ts";
import { manifestOf } from "../sync-bundle-trees.ts";
import { assertIdsFree } from "../sync-checks.ts";
import { isAscending, oddTree } from "../sync-import-bundle.ts";
import { insertRow, restoreRow, type SnapshotHeader } from "../sync-import-trees.ts";
import { distinct, isCount, isId, isPlainText, isRecord, listOf } from "./check.ts";
import type { ImportContext } from "./context.ts";
import { type OpenImport, runImportBatch } from "./state.ts";

interface CheckedRow {
  readonly row: SnapshotTreeRow;
  readonly header: SnapshotHeader;
  readonly manifest: Manifest;
  readonly tree: { root: string; tree: string; nodeCount: number; bodyBytes: number };
}

const isRow = (v: unknown): v is SnapshotTreeRow =>
  isRecord(v) &&
  isId(v.id) &&
  typeof v.site_id === "string" &&
  (v.parent_id === null || isId(v.parent_id)) &&
  isCount(v.site_rev) &&
  isPlainText(v.created_at, 64) &&
  typeof v.body === "string" &&
  typeof v.root === "string" &&
  typeof v.tree === "string";

/** What a row says by itself. */
async function readRow(siteId: string, row: SnapshotTreeRow): Promise<CheckedRow> {
  const what = `snapshot ${row.id}`;
  const text = row.tree as string;
  if ((await sha256Hex(text)) !== row.root)
    throw new Error(`${what}: its tree does not match its root`);
  let header: SnapshotV2;
  try {
    header = JSON.parse(row.body) as SnapshotV2;
  } catch {
    throw new Error(`${what}: body is not JSON`);
  }
  try {
    assertValid("snapshot", header);
  } catch {
    throw new Error(`${what}: not a valid snapshot`);
  }
  if (header.schemaVersion !== 2 || header.refs.root !== row.root || header.squashedInto)
    throw new Error(`${what}: body is not the v2 header of its tree`);
  if (header.id !== row.id || header.siteId !== siteId || row.site_id !== siteId)
    throw new Error(`${what}: columns do not match its body`);
  const manifest = manifestOf(text, `${what}: tree`);
  if (canonicalJson(manifest) !== text || !isAscending(manifest.buckets.map((e) => e[0])))
    throw oddTree(what);
  const nodeCount = manifest.buckets.reduce((n, e) => n + e[2], 0);
  const bodyBytes = manifest.buckets.reduce((n, e) => n + e[3], 0);
  if (header.refs.count !== nodeCount || row.node_count !== nodeCount)
    throw new Error(`${what}: it counts other refs than its tree holds`);
  if (header.refs.bytes !== bodyBytes || row.body_bytes !== bodyBytes)
    throw new Error(`${what}: it counts other bytes than its tree holds`);
  const { refs: _, ...rest } = header;
  return {
    row,
    header: { ...rest, schemaVersion: 1 },
    manifest,
    tree: { root: row.root as string, tree: text, nodeCount, bodyBytes },
  };
}

/** Records of one query. */
const RECORDS_PER_READ = 2_000;

/** What the site's record says a manifest's entry for it must be. */
type RecordEntry = { hash: string; refs: number; bytes: number; id: string | null; split: number };

/** The records of all rows: there, whole, and under their own keys. */
async function assertBacked(ctx: ImportContext, rows: readonly CheckedRow[]): Promise<void> {
  const hashes = [...new Set(rows.flatMap((r) => r.manifest.buckets.map((e) => e[1])))];
  const entries = new Map<string, string>();
  for (let i = 0; i < hashes.length; i += RECORDS_PER_READ) {
    // A split bucket counts only with all of its leaves.
    const found = await ctx.to.sql.all<RecordEntry>(
      `SELECT b.hash, b.refs, b.bytes, json_type(b.body, '$.buckets') IS 'array' AS split,
  coalesce(json_extract(b.body, '$.refs[0][0]'), json_extract(b.body, '$.buckets[0][0]')) AS id
FROM snapshot_buckets b WHERE b.site_id = ? AND b.hash IN (SELECT value FROM json_each(?))
  AND NOT EXISTS (SELECT 1 FROM json_each(b.body, '$.buckets') c WHERE NOT EXISTS (
    SELECT 1 FROM snapshot_buckets l WHERE l.site_id = b.site_id AND l.hash = json_extract(c.value, '$[1]')))`,
      [ctx.siteId, JSON.stringify(hashes.slice(i, i + RECORDS_PER_READ))],
    );
    for (const r of found) {
      if (r.id === null) continue;
      const key = r.split ? r.id.slice(0, 2) : await topKeyOf(r.id);
      entries.set(r.hash, JSON.stringify([key, r.hash, r.refs, r.bytes, r.split ? 2 : 1]));
    }
  }
  for (const { row, manifest } of rows)
    for (const e of manifest.buckets) {
      const is = entries.get(e[1]);
      if (is === undefined) throw new Error(`snapshot tree record ${e[1]} is missing`);
      if (is !== JSON.stringify(e)) throw oddTree(`snapshot ${row.id}`);
    }
}

// ── history ──

const REF = ["id", "kind", "rev", "hash"]
  .map((name, i) => `json_extract(r.value, '$[${i}]') AS ${name}`)
  .join(", ");

/**
 * The diff of two trees' differing top-level buckets as `node_history` rows (`diffNodeRefs`). Side
 * 0 is the parent, 1 the snapshot. A parent from before the trees gives its inline list.
 */
const HISTORY_SQL = `WITH top(side, hash) AS (
  SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?)
), record AS (
  SELECT t.side, b.body FROM top t JOIN snapshot_buckets b ON b.site_id = ? AND b.hash = t.hash
), leaf(side, body) AS (
  SELECT side, body FROM record WHERE json_type(body, '$.refs') = 'array'
  UNION ALL
  SELECT r.side, l.body FROM record r JOIN json_each(r.body, '$.buckets') c
  JOIN snapshot_buckets l ON l.site_id = ? AND l.hash = json_extract(c.value, '$[1]')
), ref AS MATERIALIZED (
  SELECT l.side AS side, ${REF} FROM leaf l JOIN json_each(l.body, '$.refs') r
  UNION ALL
  SELECT 0, json_extract(r.value, '$.id'), json_extract(r.value, '$.kind'), json_extract(r.value, '$.rev'), json_extract(r.value, '$.hash')
  FROM snapshots s JOIN json_each(s.body, '$.nodes') r WHERE s.id = ? AND s.site_id = ?
), was AS MATERIALIZED (SELECT * FROM ref WHERE side = 0), is_now AS MATERIALIZED (SELECT * FROM ref WHERE side = 1),
change AS (
  SELECT n.id, n.kind, CASE WHEN w.id IS NULL THEN 'added' ELSE 'changed' END AS change, n.rev, n.hash
  FROM is_now n LEFT JOIN was w ON w.id = n.id WHERE w.hash IS NOT n.hash
  UNION ALL
  SELECT w.id, w.kind, 'removed', w.rev, w.hash FROM was w WHERE w.id NOT IN (SELECT id FROM is_now)
)
INSERT OR IGNORE INTO node_history (site_id, node_id, snapshot_id, kind, change, rev, hash, reason, actor, created_at)
SELECT ?, id, ?, kind, change, rev, hash, ?, ?, ? FROM change`;

type Parent = { readonly manifest: Manifest | undefined; readonly legacy: string | null };

/** What `row` is compared with; undefined when its history would claim more than is known. */
async function parentOf(
  ctx: ImportContext,
  row: CheckedRow,
  before: ReadonlyMap<string, CheckedRow>,
): Promise<Parent | undefined> {
  const id = row.header.parentId;
  if (!id) return { manifest: undefined, legacy: null };
  const mine = before.get(id);
  if (mine) return { manifest: mine.manifest, legacy: null };
  // One at a time, so that no more than one tree from outside the page is held.
  const stored = await ctx.to.sql.get<{ tree: string | null }>(
    "SELECT tree FROM snapshots WHERE id = ? AND site_id = ? AND squashed_into IS NULL",
    [id, ctx.siteId],
  );
  if (!stored) return undefined;
  return stored.tree === null
    ? { manifest: undefined, legacy: id }
    : { manifest: manifestOf(stored.tree, `snapshot ${id}: tree`), legacy: null };
}

function historyRows(siteId: string, row: CheckedRow, parent: Parent): SqlStatement[] {
  const was = parent.manifest?.buckets ?? [];
  const is = row.manifest.buckets;
  const [had, has] = [new Set(was.map((e) => e[1])), new Set(is.map((e) => e[1]))];
  const top = [
    ...was.flatMap((e) => (has.has(e[1]) ? [] : [[0, e[1]]])),
    ...is.flatMap((e) => (had.has(e[1]) ? [] : [[1, e[1]]])),
  ];
  if (top.length === 0 && parent.legacy === null) return [];
  const { id, reason, actor, createdAt } = row.header;
  return [
    {
      sql: HISTORY_SQL,
      params: [
        ...[JSON.stringify(top), siteId, siteId, parent.legacy, siteId],
        ...[siteId, id, reason, JSON.stringify(actor), createdAt],
      ],
    },
  ];
}

// ── the page ──

/** The snapshot the site's node points production at once the import is committed. */
async function pointer(ctx: ImportContext, open: OpenImport): Promise<string | undefined> {
  const table = open.plan.siteStaged
    ? "site_import_nodes WHERE site_id = ? AND node_id = ?"
    : "nodes WHERE site_id = ? AND id = ?";
  const row = await ctx.to.sql.get<{ body: string }>(`SELECT body FROM ${table}`, [
    ctx.siteId,
    ctx.siteId,
  ]);
  return row && (JSON.parse(row.body) as Site).publishedSnapshotId;
}

export async function putSnapshots(
  ctx: ImportContext,
  open: OpenImport,
  given: unknown,
): Promise<void> {
  const { siteId, to } = ctx;
  const sent = listOf(given, { what: "snapshots", max: ctx.limits.rows, is: isRow });
  if (!distinct(sent.map((r) => r.id))) throw new Error("a snapshot appears twice");
  const rows: CheckedRow[] = [];
  for (const row of sent) rows.push(await readRow(siteId, row));
  await assertBacked(ctx, rows);
  await assertIdsFree(to, { siteId, nodes: [], snapshots: sent });
  const stored = new Map(
    (
      await to.sql.all<{ id: string; folded: number }>(
        "SELECT id, squashed_into IS NOT NULL AS folded FROM snapshots WHERE site_id = ? AND id IN (SELECT value FROM json_each(?))",
        [siteId, JSON.stringify(sent.map((r) => r.id))],
      )
    ).map((r) => [r.id, r.folded === 1]),
  );
  const live = [...stored.values()].includes(true) ? await pointer(ctx, open) : undefined;
  const statements: SqlStatement[] = [];
  const before = new Map<string, CheckedRow>();
  for (const r of rows) {
    const { row, header, tree } = r;
    const folded = stored.get(row.id);
    // A row that is not written says nothing: a later one's parent is then the site's own.
    if (folded === undefined) {
      statements.push(insertRow(row, header, tree));
      const parent = await parentOf(ctx, r, before);
      if (parent) statements.push(...historyRows(siteId, r, parent));
      before.set(row.id, r);
    } else if (folded && row.id === live) {
      statements.push(restoreRow(row, header, tree));
      before.set(row.id, r);
    }
  }
  const now = ctx.now();
  await runImportBatch(to.sql, { open, now, history: statements.length > 0 }, statements);
}
