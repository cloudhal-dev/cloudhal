/** Frozen with `plan.ts` (see there). */
import type { SnapshotV1 } from "@cloudhal/core-contracts";
import type { SqlStatement } from "@cloudhal/storage";
import { SnapshotSquashedError } from "../../src/errors.ts";
import { gcImportFront } from "../../src/gc/import-hold.ts";
import { headNodeBody } from "../../src/node-bodies.ts";
import { snapshotV1ToV2 } from "../../src/snapshot-migrate.ts";
import {
  type BucketWrite,
  type BuiltTree,
  type LoadedTree,
  utf8Bytes,
} from "../../src/snapshot-tree.ts";
import {
  bucketStatements,
  snapshotBody,
  TREE_COLUMNS,
  treeParams,
} from "../../src/snapshot-tree-sql.ts";
import { squashedInto } from "../../src/squash/pointer.ts";
import type { SiteBundleV1, SnapshotRow, StoragePair } from "../../src/sync-bundle.ts";
import { treeRecordHashes } from "../../src/sync-bundle-trees.ts";

/** Each body's size, for the refs of `snapshots`. */
async function bodySizes(
  to: StoragePair,
  bundle: SiteBundleV1,
  snapshots: readonly SnapshotV1[],
): Promise<Map<string, number>> {
  const sizes = new Map<string, number>();
  for (const s of snapshots)
    for (const n of s.nodes) {
      if (sizes.has(n.hash)) continue;
      const text = Object.hasOwn(bundle.blobs, n.hash) ? bundle.blobs[n.hash] : undefined;
      const size =
        text !== undefined
          ? utf8Bytes(text)
          : (await headNodeBody(to.blobs, bundle.siteId, n.hash))?.size;
      if (size === undefined)
        throw new Error(`snapshot ${s.id} references a missing blob ${n.hash}`);
      sizes.set(n.hash, size);
    }
  return sizes;
}

function insertRow(row: SnapshotRow, snapshot: SnapshotV1, tree: BuiltTree): SqlStatement {
  return {
    sql: `INSERT INTO snapshots (id, site_id, parent_id, site_rev, body, created_at, ${TREE_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    params: [
      row.id,
      row.site_id,
      row.parent_id,
      row.site_rev,
      snapshotBody(snapshot, tree),
      row.created_at,
      ...treeParams(tree),
    ],
  };
}

/** The target's folded row `row.id` with its nodes again, and marked live so it stays that way. */
function restoreRow(row: SnapshotRow, snapshot: SnapshotV1, tree: BuiltTree): SqlStatement {
  return {
    sql: "UPDATE snapshots SET body = ?, root = ?, tree = ?, node_count = ?, body_bytes = ?, published = 1 WHERE id = ? AND site_id = ? AND squashed_into IS NOT NULL",
    params: [snapshotBody(snapshot, tree), ...treeParams(tree), row.id, row.site_id],
  };
}

/**
 * RFC-0059 §4.4 (#677): the snapshot a written site node will point production at, when the target
 * folded it: the bundle's copy brings its nodes back. A target may well have folded a snapshot the
 * source later published. Refused when the bundle does not carry it. Any other folded snapshot
 * stays folded, as every snapshot the target has stays as it is.
 */
export async function foldedPointer(
  to: StoragePair,
  bundle: SiteBundleV1,
  published: string | undefined,
): Promise<string | undefined> {
  const into = published ? await squashedInto(to.sql, published) : undefined;
  if (!published || into === undefined) return undefined;
  if (!bundle.snapshots.some((s) => s.id === published))
    throw new SnapshotSquashedError(published, into);
  return published;
}

/**
 * The statements that add the snapshots in `added` (ids of `bundle`'s rows the target lacks) and
 * bring back `restored` (`foldedPointer`): the tree records first, then the rows. The bundle's
 * checks have passed: every body is a valid v1 snapshot and every ref is backed by a blob.
 */
export async function importSnapshotStatements(
  to: StoragePair,
  bundle: SiteBundleV1,
  added: ReadonlySet<string>,
  restored?: string,
): Promise<SqlStatement[]> {
  const rows = bundle.snapshots.filter((s) => added.has(s.id) || s.id === restored);
  if (rows.length === 0) return [];
  const parsed = rows.map((r) => JSON.parse(r.body) as SnapshotV1);
  const sizes = await bodySizes(to, bundle, parsed);
  const written = new Map<string, BucketWrite>();
  const reached = new Set<string>();
  const inserts: SqlStatement[] = [];
  let parent: LoadedTree | undefined;
  for (const [i, row] of rows.entries()) {
    const { tree } = await snapshotV1ToV2(parsed[i] as SnapshotV1, sizes, parent);
    for (const w of tree.writes) written.set(w.hash, w);
    for (const hash of treeRecordHashes(tree.loaded)) reached.add(hash);
    const write = row.id === restored ? restoreRow : insertRow;
    inserts.push(write(row, parsed[i] as SnapshotV1, tree));
    parent = tree.loaded;
  }
  // The first tree has no base, so each later one's reused records were written by an earlier one.
  const writes = [...reached].map((hash) => {
    const w = written.get(hash);
    if (!w) throw new Error(`snapshot tree record ${hash} was not built`);
    return w;
  });
  return [
    // RFC-0059 3a-C: first, before any snapshot write: the guard and the site's import hold
    ...gcImportFront(bundle.siteId, sizes.keys()),
    ...bucketStatements(bundle.siteId, { writes }, new Date().toISOString()),
    ...inserts,
  ];
}
