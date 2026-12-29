/**
 * Snapshots as the API serves them (RFC-0059 §5.2, phase 1c-2, #689).
 *
 * A row with a tree is served as a Snapshot v2 header: its `refs` names the tree by root, count and
 * bytes, and `GET /snapshots/:id/refs` pages through it. A row the backfill (#684) has not reached
 * yet, or one it marked invalid, has no tree: it is served as it was written, a Snapshot v1 with its
 * `nodes`, so every answer is a valid Snapshot and none needs a write to produce it.
 */
import type { NodeRef, RefTree, Snapshot, SnapshotV1 } from "@cloudhal/core-contracts";
import type { SqlDriver, SqlValue } from "@cloudhal/storage";
import type { SnapshotHeader } from "./snapshot-refs.ts";
import { TREE_FORMAT, type TreeEntry, toNodeRef, treeRefs } from "./snapshot-tree.ts";
import { loadTree, storedTree } from "./snapshot-tree-sql.ts";

/** Every `NodeRef.kind`, for `?kind=` (a test keeps it equal to the contract's enum). */
export const NODE_REF_KINDS = [
  "site",
  "page",
  "contentEntry",
  "taxonomy",
  "term",
  "redirect",
  "menu",
  "asset",
  "glossary",
] as const satisfies readonly NodeRef["kind"][];

/** A snapshot's header and, when it has one, its tree as the contract names it. */
export interface SnapshotSummaryRow {
  readonly header: SnapshotHeader;
  readonly refs?: RefTree;
}

/** One page of a snapshot's refs; `cursor` asks for the next one and is absent on the last. */
export interface SnapshotRefPage {
  readonly refs: NodeRef[];
  readonly cursor?: string;
}

/** Refs a page aims at: whole buckets are added while the page stays under it (at least one). */
export const REF_PAGE_TARGET = 1000;

type Row = {
  header: string;
  nodes: string | null;
  root: string | null;
  node_count: number | null;
  body_bytes: number | null;
};

const NEWEST = "ORDER BY created_at DESC, rowid DESC";

/** `nodes` is read only for rows without a tree, and only when `withNodes`. */
function rowSql(where: string, withNodes: boolean): string {
  const nodes = withNodes
    ? "CASE WHEN tree IS NULL THEN json_extract(body, '$.nodes') END"
    : "NULL";
  return `SELECT json_remove(body, '$.nodes') AS header, ${nodes} AS nodes, root, node_count, body_bytes
FROM snapshots WHERE ${where}`;
}

function refTreeOf(row: Row): RefTree | undefined {
  if (row.root === null || row.node_count === null || row.body_bytes === null) return undefined;
  if (!/^[0-9a-f]{64}$/.test(row.root)) return undefined;
  return { format: TREE_FORMAT, root: row.root, count: row.node_count, bytes: row.body_bytes };
}

function summaryOf(row: Row): SnapshotSummaryRow {
  const header = JSON.parse(row.header) as SnapshotHeader;
  const refs = refTreeOf(row);
  return refs ? { header, refs } : { header };
}

function servedOf(row: Row): Snapshot {
  const { header, refs } = summaryOf(row);
  if (refs) {
    const { schemaVersion: _v, ...rest } = header;
    return { schemaVersion: 2, ...rest, refs };
  }
  const nodes = row.nodes === null ? [] : (JSON.parse(row.nodes) as NodeRef[]);
  return { ...header, nodes } satisfies SnapshotV1;
}

export async function summaryRow(
  sql: SqlDriver,
  id: string,
): Promise<SnapshotSummaryRow | undefined> {
  const row = await sql.get<Row>(rowSql("id = ?", false), [id]);
  return row ? summaryOf(row) : undefined;
}

export async function summaryRows(
  sql: SqlDriver,
  siteId: string,
  limit: number,
): Promise<SnapshotSummaryRow[]> {
  const rows = await sql.all<Row>(`${rowSql("site_id = ?", false)} ${NEWEST} LIMIT ?`, [
    siteId,
    limit,
  ]);
  return rows.map(summaryOf);
}

export async function servedRow(sql: SqlDriver, id: string): Promise<Snapshot | undefined> {
  const row = await sql.get<Row>(rowSql("id = ?", true), [id]);
  return row ? servedOf(row) : undefined;
}

export async function servedRows(
  sql: SqlDriver,
  siteId: string,
  limit: number,
): Promise<Snapshot[]> {
  const params: SqlValue[] = [siteId, limit];
  const rows = await sql.all<Row>(`${rowSql("site_id = ?", true)} ${NEWEST} LIMIT ?`, params);
  return rows.map(servedOf);
}

const CURSOR_PREFIX = "t1:";

function encodeCursor(key: string): string {
  return btoa(`${CURSOR_PREFIX}${key}`)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

/** The bucket key a cursor names; throws `RangeError` on anything this module did not write. */
export function decodeRefCursor(cursor: string): string {
  if (cursor.length > 16) throw new RangeError("invalid cursor");
  let text: string;
  try {
    text = atob(cursor.replaceAll("-", "+").replaceAll("_", "/"));
  } catch {
    throw new RangeError("invalid cursor");
  }
  const key = text.slice(CURSOR_PREFIX.length);
  if (!text.startsWith(CURSOR_PREFIX) || !/^[0-9a-f]{2}$/.test(key))
    throw new RangeError("invalid cursor");
  return key;
}

export interface RefPageInput {
  readonly cursor?: string;
  readonly kinds?: readonly NodeRef["kind"][];
  /** Refs a page aims at; `REF_PAGE_TARGET` by default (tests use small pages). */
  readonly target?: number;
}

/** The top-level buckets after `after`, in key order, while their refs stay under the target. */
function pick(
  entries: readonly TreeEntry[],
  after: string | undefined,
  target: number,
): {
  picked: TreeEntry[];
  more: boolean;
} {
  const rest = entries.filter((e) => after === undefined || e[0] > after);
  rest.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const picked: TreeEntry[] = [];
  let count = 0;
  for (const e of rest) {
    if (picked.length > 0 && count + e[2] > target) break;
    picked.push(e);
    count += e[2];
  }
  return { picked, more: picked.length < rest.length };
}

/**
 * One page of snapshot `id`'s refs, sorted by id within the page; pages follow the tree's bucket
 * order. A row without a tree answers every ref in one page. Undefined when the snapshot is missing.
 * `legacyRefs` reads a tree-less row's inline list (filtered by kind).
 */
export async function refPage(
  sql: SqlDriver,
  id: string,
  input: RefPageInput,
  legacyRefs: (kinds?: readonly NodeRef["kind"][]) => Promise<NodeRef[] | undefined>,
): Promise<SnapshotRefPage | undefined> {
  const after = input.cursor === undefined ? undefined : decodeRefCursor(input.cursor);
  const stored = await storedTree(sql, id);
  if (!stored) return undefined;
  const kinds = input.kinds && new Set(input.kinds);
  if (stored.kind !== "tree") {
    // A tree-less row has one page; a cursor can only point past it.
    if (after !== undefined) return { refs: [] };
    const refs = await legacyRefs(input.kinds);
    return refs && { refs };
  }
  const { picked, more } = pick(stored.manifest.buckets, after, input.target ?? REF_PAGE_TARGET);
  const keys = new Set(picked.map((e) => e[0]));
  const tree =
    picked.length === 0
      ? undefined
      : await loadTree(sql, stored.siteId, stored.manifest, { keep: (k) => keys.has(k) });
  const refs = (tree ? treeRefs(tree) : []).filter((r) => !kinds || kinds.has(r[1])).map(toNodeRef);
  const last = picked.at(-1);
  return more && last ? { refs, cursor: encodeCursor(last[0]) } : { refs };
}
