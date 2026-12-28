/**
 * The `scheduled` snapshot's statements in release apply's batch (RFC-0059 §1.3–§1.4, phase 1b,
 * #672): the row, its tree and its `node_history`. Every one is guarded on the site's new hash,
 * like the rest of the batch.
 *
 * The tree patches the live snapshot's: leaves the release does not touch are reused, and `bytes`
 * for the release's targets is their stored body's size (pinning wrote them). The row stores the
 * header only (#685). A live snapshot written before trees gives an inline-only row, as
 * `SnapshotEngine.create` does.
 */
import type { SnapshotV1 } from "@cloudhal/core-contracts";
import type { BlobStore, SqlDriver, SqlStatement } from "@cloudhal/storage";
import { bucketBlobStatements } from "./bucket-blobs.ts";
import { type PinnedAsset, releaseBucketBlobs } from "./bucket-blobs-release.ts";
import { freshHashes, gcGuard } from "./gc/guard.ts";
import { nodeHistoryStatements } from "./node-history.ts";
import { bucketStatements, snapshotBody, TREE_COLUMNS, treeParams } from "./snapshot-tree-sql.ts";
import { type BaseRefs, bytesByHash, snapshotTree } from "./snapshot-tree-write.ts";
import { diffNodeRefs } from "./store/validation.ts";

export interface ReleaseSnapshotInput {
  readonly ctx: { readonly sql: SqlDriver; readonly blobs: BlobStore };
  /** The pinned items, whose asset blobs give the new buckets' `bucket_blobs` rows (§4.2). */
  readonly items: readonly PinnedAsset[];
  /** `createdAt` is when the run began, which the sweep's writer guard needs (`gc/guard.ts`). */
  readonly snapshot: SnapshotV1;
  /** What the release composes on: the live snapshot, else the latest one. */
  readonly base: BaseRefs | undefined;
  /** The snapshot's parent, for `node_history`. */
  readonly parent: BaseRefs | undefined;
  /** Bodies at hand by hash (the site row's). */
  readonly bodies: ReadonlyMap<string, string>;
  readonly guard: SqlStatement;
}

export async function releaseSnapshotStatements(
  input: ReleaseSnapshotInput,
): Promise<SqlStatement[]> {
  const { snapshot, base, guard } = input;
  const tree =
    !base || base.tree
      ? await snapshotTree({
          siteId: snapshot.siteId,
          refs: snapshot.nodes,
          base: base?.tree,
          known: bytesByHash(base?.tree, input.parent?.tree),
          bodies: input.bodies,
          blobs: input.ctx.blobs,
        })
      : undefined;
  const media =
    tree &&
    (await releaseBucketBlobs({
      sql: input.ctx.sql,
      siteId: snapshot.siteId,
      built: tree,
      base: base?.tree,
      items: input.items,
    }));
  const where = ` WHERE ${guard.sql}`;
  const guardParams = guard.params ?? [];
  return [
    {
      sql: `INSERT INTO snapshots (id, site_id, parent_id, site_rev, body, created_at, ${TREE_COLUMNS}, published) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1${where}`,
      params: [
        snapshot.id,
        snapshot.siteId,
        snapshot.parentId ?? null,
        snapshot.siteRev,
        snapshotBody(snapshot, tree),
        snapshot.createdAt,
        ...treeParams(tree),
        ...guardParams,
      ],
    },
    // RFC-0059 §4.2: the new records' `bucket_blobs` rows, then the records, marked recorded.
    ...bucketBlobStatements(snapshot.siteId, media?.rows ?? [], guard),
    ...(tree
      ? bucketStatements(
          snapshot.siteId,
          { writes: tree.writes, recorded: media?.recorded },
          snapshot.createdAt,
          guard,
        )
      : []),
    // #644: the release's changes against the parent, which release apply did not record before.
    ...nodeHistoryStatements(
      snapshot,
      diffNodeRefs(input.parent?.nodes ?? [], snapshot.nodes),
      guard,
    ),
    ...gcGuard(
      snapshot.siteId,
      freshHashes(snapshot.nodes, base),
      new Date(snapshot.createdAt),
      guard,
    ), // RFC-0059 3a-C
  ];
}
