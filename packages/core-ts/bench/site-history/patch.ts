/**
 * A snapshot from a dirty set (RFC-0059 §7, point 2): only the buckets that hold a changed node are
 * read, patched and written, and the manifest keeps the other entries. The same code runs in the
 * object (`object.ts`) and over D1 (`saves.ts`), so the two are compared on where the history
 * lives, not on how it is built.
 */
import type { Actor, NodeRef, SnapshotV1 } from "@cloudhal/core-contracts";
import type { SqlDriver, SqlStatement } from "@cloudhal/storage";
import { bucketBlobStatements, newBucketBlobs } from "../../src/bucket-blobs.ts";
import { gcGuard } from "../../src/gc/guard.ts";
import { canonicalJson, sha256Hex } from "../../src/hash.ts";
import { ID_PREFIX, newId } from "../../src/ids.ts";
import { nodeHistoryStatements } from "../../src/node-history.ts";
import {
  type BuiltTree,
  buildTree,
  idKey,
  type LoadedTree,
  type Manifest,
  parseManifest,
  TREE_FORMAT,
  type TreeRef,
  toNodeRef,
} from "../../src/snapshot-tree.ts";
import {
  bucketStatements,
  loadTree,
  snapshotBody,
  TREE_COLUMNS,
  treeParams,
} from "../../src/snapshot-tree-sql.ts";
import type { SnapshotDiff } from "../../src/store/types.ts";

/** A node written since the last snapshot; `ref` is null for a deleted one. */
export interface Dirty {
  readonly id: string;
  readonly ref: TreeRef | null;
}

export interface RecordInput {
  readonly siteId: string;
  readonly siteRev: number;
  readonly actor: Actor;
  readonly label: string;
  readonly startedAt: string;
  readonly dirty: readonly Dirty[];
  /** Take a ref even when the tree holds a newer revision (the RFC's text; `drift` shows why not). */
  readonly unguarded?: boolean;
}

export interface Head {
  readonly id: string;
  readonly root: string;
  readonly manifest: Manifest;
}

export async function readHead(sql: SqlDriver, siteId: string): Promise<Head | undefined> {
  const row = await sql.get<{ id: string; root: string; tree: string }>(
    "SELECT id, root, tree FROM snapshots WHERE site_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
    [siteId],
  );
  return row && { id: row.id, root: row.root, manifest: parseManifest(row.tree) };
}

export interface Patched {
  readonly tree: BuiltTree;
  readonly diff: SnapshotDiff;
}

/** `part` (the dirty nodes' buckets of `manifest`) with `dirty` applied. */
export async function patchTree(
  manifest: Manifest,
  part: LoadedTree,
  dirty: readonly Dirty[],
  o: { readonly keys: ReadonlySet<string>; readonly unguarded?: boolean | undefined },
): Promise<Patched> {
  const refs = new Map<string, TreeRef>();
  for (const leaf of part.leaves.values()) for (const r of leaf) refs.set(r[0], r);
  const diff: SnapshotDiff = { added: [], removed: [], changed: [] };
  for (const d of dirty) {
    const was = refs.get(d.id);
    if (!d.ref) {
      if (was) diff.removed.push(toNodeRef(was));
      refs.delete(d.id);
      continue;
    }
    if (was && (was[3] === d.ref[3] || (!o.unguarded && was[2] > d.ref[2]))) continue;
    refs.set(d.id, d.ref);
    const after: NodeRef = toNodeRef(d.ref);
    if (was) diff.changed.push({ before: toNodeRef(was), after });
    else diff.added.push(after);
  }
  const built = await buildTree([...refs.values()], part);
  const buckets = [
    ...manifest.buckets.filter((e) => !o.keys.has(e[0])),
    ...built.loaded.manifest.buckets,
  ].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const tree = canonicalJson({ v: TREE_FORMAT, buckets } satisfies Manifest);
  return {
    diff,
    tree: {
      ...built,
      tree,
      root: await sha256Hex(tree),
      nodeCount: buckets.reduce((n, e) => n + e[2], 0),
      bodyBytes: buckets.reduce((n, e) => n + e[3], 0),
      loaded: { ...built.loaded, manifest: { v: TREE_FORMAT, buckets } },
    },
  };
}

export async function dirtyKeys(dirty: readonly Dirty[]): Promise<Set<string>> {
  return new Set(await Promise.all(dirty.map(async (d) => (await idKey(d.id)).slice(0, 2))));
}

/** Reads the dirty buckets below `head` and patches them. */
export async function patchHead(sql: SqlDriver, head: Head, input: RecordInput): Promise<Patched> {
  const keys = await dirtyKeys(input.dirty);
  const part = await loadTree(sql, input.siteId, head.manifest, { keep: (k) => keys.has(k) });
  return patchTree(head.manifest, part, input.dirty, { keys, unguarded: input.unguarded });
}

/**
 * The statements that store the snapshot, the ones `SnapshotEngine.create` writes. With `onHead`,
 * each lands only while `head` is still the site's newest snapshot (the D1 arm: nothing else keeps
 * two writers from patching the same parent).
 */
export function recordStatements(
  input: RecordInput,
  head: Head,
  patched: Patched,
  o: { readonly createdAt: string; readonly onHead: boolean },
): { readonly id: string; readonly statements: SqlStatement[] } {
  const { tree, diff } = patched;
  const id = newId(ID_PREFIX.snapshot);
  const snapshot: SnapshotV1 = {
    schemaVersion: 1,
    id,
    siteId: input.siteId,
    parentId: head.id,
    siteRev: input.siteRev,
    reason: "agentMutation",
    label: input.label,
    actor: input.actor,
    nodes: [],
    summary: {
      added: diff.added.length,
      changed: diff.changed.length,
      removed: diff.removed.length,
    },
    createdAt: o.createdAt,
  };
  const landed: SqlStatement | undefined = o.onHead
    ? { sql: "EXISTS (SELECT 1 FROM snapshots WHERE id = ?)", params: [id] }
    : undefined;
  // No media assets in the measured sites: a leaf that holds one is left to the backfill.
  const media = newBucketBlobs(tree, () => undefined);
  const row = `INSERT INTO snapshots (id, site_id, parent_id, site_rev, body, created_at, ${TREE_COLUMNS}, published) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0`;
  const params = [
    id,
    input.siteId,
    head.id,
    input.siteRev,
    snapshotBody(snapshot, tree),
    o.createdAt,
    ...treeParams(tree),
  ];
  const fresh = input.dirty.flatMap((d) => (d.ref ? [d.ref[3]] : []));
  return {
    id,
    statements: [
      o.onHead
        ? {
            sql: `${row} WHERE (SELECT id FROM snapshots WHERE site_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1) = ?`,
            params: [...params, input.siteId, head.id],
          }
        : { sql: row, params },
      ...bucketBlobStatements(input.siteId, media.rows, landed),
      ...bucketStatements(
        input.siteId,
        { writes: tree.writes, recorded: media.recorded },
        o.createdAt,
        landed,
      ),
      ...nodeHistoryStatements(snapshot, diff, { guard: landed }),
      ...gcGuard(input.siteId, fresh, new Date(input.startedAt), landed),
    ],
  };
}

export interface Recorded {
  /** The snapshot written, or the newest one when the set changed nothing (a repeated call). */
  readonly id: string;
  readonly skipped: boolean;
}

/** `SiteHistory.record`: patches the newest tree of `sql`, whose owner lets one call in at a time. */
export async function recordDirty(sql: SqlDriver, input: RecordInput): Promise<Recorded> {
  const head = await readHead(sql, input.siteId);
  if (!head) throw new Error("bench: no snapshot of the site here");
  const patched = await patchHead(sql, head, input);
  if (patched.tree.root === head.root) return { id: head.id, skipped: true };
  const createdAt = new Date().toISOString();
  const w = recordStatements(input, head, patched, { createdAt, onHead: false });
  await sql.batch(w.statements);
  return { id: w.id, skipped: false };
}
