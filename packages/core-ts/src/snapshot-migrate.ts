/**
 * The Snapshot contract's first forward migration, version 1 → 2 (RFC-0059 §5.1, phase 1c-1, #688).
 * Version 1 lists its node refs inline. Version 2 names them by the root of a tree, built here with
 * the same format the store writes (`snapshot-tree.ts`). Each ref records its body's size, so the
 * caller passes the sizes by hash; a missing one is an error, never a guess. The tree's records
 * come back with the header, for the caller to store beside it.
 */
import type { SnapshotV1, SnapshotV2 } from "@cloudhal/core-contracts";
import {
  type BuiltTree,
  buildTree,
  type LoadedTree,
  TREE_FORMAT,
  type TreeRef,
} from "./snapshot-tree.ts";

export interface MigratedSnapshot {
  readonly snapshot: SnapshotV2;
  readonly tree: BuiltTree;
}

export async function snapshotV1ToV2(
  snapshot: SnapshotV1,
  bytes: ReadonlyMap<string, number>,
  parent?: LoadedTree,
): Promise<MigratedSnapshot> {
  const refs: TreeRef[] = snapshot.nodes.map((n) => {
    const size = bytes.get(n.hash);
    if (size === undefined)
      throw new Error(`snapshot ${snapshot.id}: no body size for ${n.id} (${n.hash})`);
    return [n.id, n.kind, n.rev, n.hash, size];
  });
  const tree = await buildTree(refs, parent);
  const { nodes: _, schemaVersion: __, ...header } = snapshot;
  return {
    snapshot: {
      ...header,
      schemaVersion: 2,
      refs: { format: TREE_FORMAT, root: tree.root, count: tree.nodeCount, bytes: tree.bodyBytes },
    },
    tree,
  };
}
