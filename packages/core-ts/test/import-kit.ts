/** Shared by the suites of an import that reads tree records (RFC-0063 phase 3, #980). */
import type { NodeRef, SnapshotV1 } from "@cloudhal/core-contracts";
import type { SqlDriver } from "@cloudhal/storage";
import { listResetTables } from "@cloudhal/storage/testing";
import { canonicalJson, sha256Hex } from "../src/hash.ts";
import { TREE_FORMAT, type TreeEntry, type TreeRef } from "../src/snapshot-tree.ts";
import type { SiteBundleV2, SnapshotTreeRow, StoragePair } from "../src/sync.ts";
import { manifestOf } from "../src/sync.ts";

/** What two stores cannot have in common: their tokens, and when they were made. */
const OWN = new Set(["lease_token", "op_id", "site_dirty.hash", "organization.createdAt"]);

/** Those of `tables` that have a row: most have none, and each is a round trip on Miniflare's D1. */
async function filled(sql: SqlDriver, tables: readonly string[]): Promise<string[]> {
  const out: string[] = [];
  // D1 gives at most 100 columns.
  for (let i = 0; i < tables.length; i += 50) {
    const some = tables.slice(i, i + 50);
    const row = await sql.get(
      `SELECT ${some.map((t) => `EXISTS (SELECT 1 FROM "${t}") AS "${t}"`).join(", ")}`,
    );
    out.push(...some.filter((t) => row?.[t] === 1));
  }
  return out;
}

/** Every row of every table and every blob, as text; not SQLite's, D1's or a search index's own. */
export async function everything(to: StoragePair): Promise<Record<string, string[]>> {
  const tables = (await listResetTables(to.sql)).sort();
  const out: Record<string, string[]> = {};
  for (const name of await filled(to.sql, tables)) {
    const rows = await to.sql.all(`SELECT * FROM "${name}"`);
    out[name] = rows
      .map((r) =>
        JSON.stringify(Object.entries(r).filter(([c]) => !OWN.has(c) && !OWN.has(`${name}.${c}`))),
      )
      .sort();
  }
  const text = new TextDecoder();
  out.blobs = [];
  for (const key of (await to.blobs.list()).sort())
    out.blobs.push(`${key} ${text.decode((await to.blobs.get(key)) ?? undefined)}`);
  return out;
}

export const copyOf = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** A record of a tree while a test edits it. */
export interface Leaf {
  /** The entry's key. */
  key: string;
  refs: TreeRef[];
  /** The entry's count and bytes when they are not the refs'. */
  count?: number;
  bytes?: number;
}

export function leavesOf(bundle: SiteBundleV2, id: string): Leaf[] {
  const row = bundle.snapshots.find((s) => s.id === id) as SnapshotTreeRow;
  return manifestOf(row.tree as string).buckets.map((e) => ({
    key: e[0],
    refs: (JSON.parse(bundle.buckets[e[1]] as string) as { refs: TreeRef[] }).refs,
  }));
}

const sumOf = (refs: readonly TreeRef[]) => refs.reduce((n, r) => n + r[4], 0);

export async function putRecord(bundle: SiteBundleV2, text: string): Promise<string> {
  const hash = await sha256Hex(text);
  bundle.buckets[hash] = text;
  return hash;
}

/** The header, root and columns of `id` for a manifest of `entries`: every hash and sum is right. */
export async function sealed(
  bundle: SiteBundleV2,
  id: string,
  entries: readonly TreeEntry[],
  totals?: { count: number; bytes: number },
): Promise<void> {
  const row = bundle.snapshots.find((s) => s.id === id) as SnapshotTreeRow;
  row.tree = canonicalJson({ v: TREE_FORMAT, buckets: entries });
  row.root = await sha256Hex(row.tree);
  const count = totals?.count ?? entries.reduce((n, e) => n + e[2], 0);
  const bytes = totals?.bytes ?? entries.reduce((n, e) => n + e[3], 0);
  row.node_count = count;
  row.body_bytes = bytes;
  const refs = { format: TREE_FORMAT, root: row.root, count, bytes };
  row.body = canonicalJson({ ...(JSON.parse(row.body) as object), refs });
}

/** `bundle` with the tree of `id` made of `leaves`, consistent but for what the leaves say. */
export async function withLeaves(
  bundle: SiteBundleV2,
  id: string,
  leaves: readonly Leaf[],
): Promise<SiteBundleV2> {
  const out = copyOf(bundle);
  const entries: TreeEntry[] = [];
  for (const { key, refs, count, bytes } of leaves) {
    const hash = await putRecord(out, canonicalJson({ v: 1, refs }));
    entries.push([key, hash, count ?? refs.length, bytes ?? sumOf(refs), 1]);
  }
  const all = leaves.flatMap((l) => l.refs);
  await sealed(out, id, entries, { count: all.length, bytes: sumOf(all) });
  return out;
}

/** `bundle` with the refs of `id` passed through `edit`, bucket by bucket. */
export const withRefs = (
  bundle: SiteBundleV2,
  id: string,
  edit: (ref: TreeRef) => TreeRef,
): Promise<SiteBundleV2> =>
  withLeaves(
    bundle,
    id,
    leavesOf(bundle, id).map((l) => ({ ...l, refs: l.refs.map(edit) })),
  );

/** `bundle` with the row of `id` as one without a tree: its v1 body. */
export function asV1Row(bundle: SiteBundleV2, id: string): SiteBundleV2 {
  const nodes: NodeRef[] = leavesOf(bundle, id)
    .flatMap((l) => l.refs)
    .map((r) => ({ id: r[0], kind: r[1], rev: r[2], hash: r[3] }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const snapshots = bundle.snapshots.map((row) => {
    if (row.id !== id) return row;
    const { refs: _, ...header } = JSON.parse(row.body) as Record<string, unknown>;
    const body = canonicalJson({ ...header, schemaVersion: 1, nodes } as unknown as SnapshotV1);
    return { ...row, body, root: null, tree: null, node_count: null, body_bytes: null };
  });
  return { ...bundle, snapshots };
}

/** The history rows of `siteId`, as `snapshot node change rev`. */
export const historyRows = async (sql: SqlDriver, siteId: string): Promise<string[]> =>
  (
    await sql.all<{ row: string }>(
      "SELECT snapshot_id || ' ' || node_id || ' ' || change || ' ' || rev AS row FROM node_history WHERE site_id = ? ORDER BY 1",
      [siteId],
    )
  ).map((r) => r.row);
