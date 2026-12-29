/**
 * What a snapshot writer needs to add a tree (RFC-0059 §1.3, phase 1b, #672): the parent's refs,
 * its tree when it has one, and every ref's `bytes`.
 *
 * A snapshot gets a tree when its base has one, or when it has no base: unchanged refs then take
 * `bytes` from the base's buckets, and no write reads every body. A site whose latest snapshot was
 * written before trees keeps writing inline-only rows until the backfill (1b-2) gives that snapshot
 * a tree.
 */
import type { NodeRef } from "@cloudhal/core-contracts";
import type { BlobStore, SqlDriver } from "@cloudhal/storage";
import { headNodeBody } from "./node-bodies.ts";
import type { HeadAt } from "./snapshot-insert.ts";
import {
  type BuiltTree,
  buildTree,
  type LoadedTree,
  parseManifest,
  type TreeRecord,
  type TreeRef,
  toNodeRef,
  treeRefs,
  utf8Bytes,
} from "./snapshot-tree.ts";
import { loadTree, storedTree } from "./snapshot-tree-sql.ts";

/** A base snapshot's refs, with its loaded tree when it has one. */
export interface BaseRefs {
  readonly id: string;
  readonly nodes: readonly NodeRef[];
  /** Absent for a row written before trees. */
  readonly tree?: LoadedTree;
}

function fromTree(id: string, tree: LoadedTree): BaseRefs {
  return { id, nodes: treeRefs(tree).map(toNodeRef), tree };
}

/** The refs of snapshot `id`, read from its tree when it has one; undefined when it is missing. */
export async function baseRefs(sql: SqlDriver, id: string): Promise<BaseRefs | undefined> {
  const stored = await storedTree(sql, id);
  if (!stored) return undefined;
  if (stored.kind === "tree")
    return fromTree(id, await loadTree(sql, stored.siteId, stored.manifest));
  const row = await sql.get<{ nodes: string }>(
    "SELECT json_extract(body, '$.nodes') AS nodes FROM snapshots WHERE id = ?",
    [id],
  );
  return { id, nodes: row ? (JSON.parse(row.nodes) as NodeRef[]) : [] };
}

/** The site's newest snapshot's id (a new snapshot's parent). */
export async function latestSnapshotId(
  sql: SqlDriver,
  siteId: string,
): Promise<string | undefined> {
  const row = await sql.get<{ id: string }>(
    "SELECT id FROM snapshots WHERE site_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
    [siteId],
  );
  return row?.id;
}

const RECORDING = `EXISTS (SELECT 1 FROM snapshot_recorder AS r
  WHERE r.site_id = s.site_id AND r.until > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;

/** The site's newest snapshot as a new one is made from it. */
export interface Head extends HeadAt {
  /** One of the saves that lost is recording for the others now (`store/snapshot-retry.ts`). */
  readonly recording: boolean;
  /** Its refs. They never change, so they may be read beside anything else. */
  readonly refs: () => Promise<BaseRefs>;
}

/**
 * The site's newest snapshot; undefined for a site without one. `records` keeps the buckets read,
 * for a snapshot that is tried again.
 */
export async function readHead(
  sql: SqlDriver,
  siteId: string,
  records?: Map<string, TreeRecord>,
): Promise<Head | undefined> {
  const row = await sql.get<{ id: string; created_at: string; tree: string | null; busy: number }>(
    `SELECT id, created_at, tree, ${RECORDING} AS busy FROM snapshots AS s WHERE site_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    [siteId],
  );
  if (!row) return undefined;
  const { id, tree } = row;
  const refs = async (): Promise<BaseRefs> => {
    if (tree !== null)
      return fromTree(id, await loadTree(sql, siteId, parseManifest(tree), { records }));
    // Written before trees; or folded, which the newest never is: `baseRefs` refuses it.
    const base = await baseRefs(sql, id);
    if (!base) throw new Error(`snapshot ${id} of ${siteId} is gone`);
    return base;
  };
  return { id, createdAt: row.created_at, recording: row.busy === 1, refs };
}

/** Bytes by hash from loaded trees. */
export function bytesByHash(...trees: (LoadedTree | undefined)[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const tree of trees)
    for (const refs of tree?.leaves.values() ?? []) for (const r of refs) out.set(r[3], r[4]);
  return out;
}

export interface TreeInput {
  /** The snapshot's site: a stored body is looked up under its key too (RFC-0059 §4.3). */
  readonly siteId: string;
  readonly refs: readonly NodeRef[];
  /** The tree to reuse leaves from (the parent, or the live snapshot a release patches). */
  readonly base: LoadedTree | undefined;
  /** Bytes already known by hash (from the base and any other loaded tree). */
  readonly known: ReadonlyMap<string, number>;
  /** Bodies at hand by hash (the ones a writer has just read). */
  readonly bodies: ReadonlyMap<string, string>;
  /** Asked for the rest: the stored body's size. */
  readonly blobs: BlobStore;
}

/** Every ref with its `bytes`: known, else the body at hand, else the stored body's size. */
async function withBytes(input: TreeInput): Promise<TreeRef[]> {
  const out: TreeRef[] = [];
  for (const r of input.refs) {
    let bytes = input.known.get(r.hash);
    if (bytes === undefined) {
      const body = input.bodies.get(r.hash);
      if (body !== undefined) bytes = utf8Bytes(body);
    }
    if (bytes === undefined) {
      const head = await headNodeBody(input.blobs, input.siteId, r.hash);
      if (!head) throw new Error(`snapshot tree: no body stored for ${r.id} at ${r.hash}`);
      bytes = head.size;
    }
    out.push([r.id, r.kind, r.rev, r.hash, bytes]);
  }
  return out;
}

/** The tree of `input.refs`, reusing `input.base`'s unchanged leaves. */
export async function snapshotTree(input: TreeInput): Promise<BuiltTree> {
  return buildTree(await withBytes(input), input.base);
}
