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
  type Manifest,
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

/** The site's newest snapshot as a new one is made from it. */
export interface Head extends HeadAt {
  /** Its refs. They never change, so they may be read beside anything else. */
  readonly refs: () => Promise<BaseRefs>;
  /** Asked for with `patch`: its tree when it copies the whole working copy (`working = 1`). */
  readonly working: { readonly manifest: Manifest; readonly root: string } | undefined;
  /** Asked for with `patch`: the site has a whole-site mark. */
  readonly wholeSite: boolean;
}

/** What a patch needs to know of the newest snapshot, in the same row (RFC-0059 A2, #944). */
const FOR_PATCH = `, root, working,
  EXISTS (SELECT 1 FROM site_dirty AS d WHERE d.site_id = snapshots.site_id AND d.node_id = '*') AS whole`;

/**
 * The site's newest snapshot; undefined for a site without one. `records` keeps the buckets read,
 * for a snapshot that is tried again.
 */
export async function readHead(
  sql: SqlDriver,
  siteId: string,
  o: { readonly records?: Map<string, TreeRecord>; readonly patch?: boolean } = {},
): Promise<Head | undefined> {
  const { records, patch } = o;
  const row = await sql.get<{
    id: string;
    created_at: string;
    tree: string | null;
    root?: string | null;
    working?: number | null;
    whole?: number;
  }>(
    `SELECT id, created_at, tree${patch ? FOR_PATCH : ""} FROM snapshots WHERE site_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`,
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
  const working =
    row.working === 1 && row.root && tree !== null
      ? { manifest: parseManifest(tree), root: row.root }
      : undefined;
  return { id, createdAt: row.created_at, refs, working, wholeSite: row.whole === 1 };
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
