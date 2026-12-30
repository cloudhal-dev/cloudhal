/**
 * `node_history` for imported snapshots (RFC-0059 §1.3, phase 1b-2, #684). Each added snapshot's
 * diff against its parent, as `SnapshotEngine.create` records it for snapshots written here. The
 * parent comes from the bundle, or from the target when the bundle builds on a snapshot it already
 * holds. A site's first snapshot records every node as added, as `create` does. A snapshot whose
 * parent is in neither gets no rows, so a history never claims a whole site was added at once.
 *
 * Two trees are compared by their top-level buckets (RFC-0063 phase 3): a node never changes
 * bucket and a record's hash names its refs, so only the buckets that differ are looked at.
 */
import type { NodeRef } from "@cloudhal/core-contracts";
import type { SqlDriver, SqlStatement } from "@cloudhal/storage";
import { SnapshotSquashedError } from "./errors.ts";
import { nodeHistoryStatements } from "./node-history.ts";
import { type TreeRecord, toNodeRef, treeRefs } from "./snapshot-tree.ts";
import { loadTree, storedTree } from "./snapshot-tree-sql.ts";
import { baseRefs } from "./snapshot-tree-write.ts";
import { diffNodeRefs } from "./store/validation.ts";
import type { StoragePair } from "./sync-bundle.ts";
import { inlineNodes } from "./sync-bundle-trees.ts";
import { type ImportBundle, type ImportRow, inIdOrder } from "./sync-import-bundle.ts";
import type { TopBucket, WrittenSnapshot } from "./sync-import-trees.ts";

const keyOf = (b: TopBucket) => b.prefix.slice(0, 2);

const refsIn = (buckets: readonly TopBucket[]): NodeRef[] =>
  inIdOrder(buckets.map((b) => b.refs)).map(toNodeRef);

/** What a snapshot is compared with. */
interface Parent {
  /** Its top-level buckets' hashes by key; none for one that has only a list of refs. */
  readonly hashes: ReadonlyMap<string, string>;
  /** Its refs in the buckets whose key passes `differs` (all of them, from a list). */
  readonly refs: (differs: (key: string) => boolean) => Promise<readonly NodeRef[]>;
}

const listed = (nodes: readonly NodeRef[]): Parent => ({
  hashes: new Map(),
  refs: async () => nodes,
});

const ofBuckets = (buckets: readonly TopBucket[]): Parent => ({
  hashes: new Map(buckets.map((b) => [keyOf(b), b.hash])),
  refs: async (differs) => refsIn(buckets.filter((b) => differs(keyOf(b)))),
});

const ofRow = (row: ImportRow): Parent =>
  row.parts ? ofBuckets(row.parts) : listed(inlineNodes(row));

/**
 * The target's snapshot `id`; undefined also when the target folded it (RFC-0059 §4.4). `records`
 * keeps what was read, for the next one.
 */
async function ofTarget(
  sql: SqlDriver,
  id: string,
  records: Map<string, TreeRecord>,
): Promise<Parent | undefined> {
  try {
    const stored = await storedTree(sql, id);
    if (!stored) return undefined;
    if (stored.kind === "legacy") return listed((await baseRefs(sql, id))?.nodes ?? []);
    const { siteId, manifest } = stored;
    return {
      hashes: new Map(manifest.buckets.map((e) => [e[0], e[1]])),
      refs: async (keep) =>
        treeRefs(await loadTree(sql, siteId, manifest, { keep, records })).map(toNodeRef),
    };
  } catch (e) {
    if (e instanceof SnapshotSquashedError) return undefined;
    throw e;
  }
}

/** The history rows of the snapshots in `added`, all of them `written` by this import. */
export async function importHistoryStatements(
  to: StoragePair,
  bundle: ImportBundle,
  added: readonly string[],
  written: ReadonlyMap<string, WrittenSnapshot>,
): Promise<SqlStatement[]> {
  const inBundle = new Map(bundle.snapshots.map((s) => [s.id, s]));
  const records = new Map<string, TreeRecord>();
  const parentOf = async (id: string | undefined): Promise<Parent | undefined> => {
    if (!id) return listed([]);
    const mine = written.get(id);
    if (mine) return ofBuckets(mine.buckets);
    const row = inBundle.get(id);
    return row ? ofRow(row) : ofTarget(to.sql, id, records);
  };
  const statements: SqlStatement[] = [];
  for (const id of added) {
    const { header, buckets } = written.get(id) as WrittenSnapshot;
    const parent = await parentOf(header.parentId);
    if (!parent) continue;
    const mine = new Map(buckets.map((b) => [keyOf(b), b.hash]));
    const differs = (key: string) => mine.get(key) !== parent.hashes.get(key);
    const before = await parent.refs(differs);
    const after = refsIn(buckets.filter((b) => differs(keyOf(b))));
    statements.push(...nodeHistoryStatements(header, diffNodeRefs(before, after)));
  }
  return statements;
}
