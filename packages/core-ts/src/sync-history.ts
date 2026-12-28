/**
 * `node_history` for imported snapshots (RFC-0059 §1.3, phase 1b-2, #684). Each added snapshot's
 * diff against its parent, as `SnapshotEngine.create` records it for snapshots written here. The
 * parent comes from the bundle, or from the target when the bundle builds on a snapshot it already
 * holds. A site's first snapshot records every node as added, as `create` does. A snapshot whose
 * parent is in neither gets no rows, so a history never claims a whole site was added at once.
 */
import type { NodeRef, SnapshotV1 } from "@cloudhal/core-contracts";
import type { SqlStatement } from "@cloudhal/storage";
import { SnapshotSquashedError } from "./errors.ts";
import { nodeHistoryStatements } from "./node-history.ts";
import { type BaseRefs, baseRefs } from "./snapshot-tree-write.ts";
import { diffNodeRefs } from "./store/validation.ts";
import type { SiteBundleV1, StoragePair } from "./sync-bundle.ts";

/** The target's snapshot `id`; undefined also when the target folded it (RFC-0059 §4.4). */
async function parentRefs(to: StoragePair, id: string): Promise<BaseRefs | undefined> {
  try {
    return await baseRefs(to.sql, id);
  } catch (e) {
    if (e instanceof SnapshotSquashedError) return undefined;
    throw e;
  }
}

export async function importHistoryStatements(
  to: StoragePair,
  bundle: SiteBundleV1,
  added: readonly string[],
): Promise<SqlStatement[]> {
  const inBundle = new Map(bundle.snapshots.map((s) => [s.id, s.body]));
  const parsed = new Map<string, SnapshotV1>();
  const snapshotOf = (id: string) => {
    let s = parsed.get(id);
    if (!s) {
      s = JSON.parse(inBundle.get(id) as string) as SnapshotV1;
      parsed.set(id, s);
    }
    return s;
  };
  const statements: SqlStatement[] = [];
  for (const id of added) {
    const snapshot = snapshotOf(id);
    const parentId = snapshot.parentId;
    const parent: readonly NodeRef[] | undefined = !parentId
      ? []
      : inBundle.has(parentId)
        ? snapshotOf(parentId).nodes
        : (await parentRefs(to, parentId))?.nodes;
    if (!parent) continue;
    statements.push(...nodeHistoryStatements(snapshot, diffNodeRefs(parent, snapshot.nodes)));
  }
  return statements;
}
