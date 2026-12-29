/**
 * The snapshot after a save as the product took it before #942, kept as the arm the head guard is
 * measured against: it reads the site, the newest snapshot, its tree and the nodes one after the
 * other, and writes without asking whether that snapshot is still the newest. Writers that overlap
 * fork the history and record each other's changes again. No holds and no assets: the measured
 * saves have neither.
 */
import { assertValid, type NodeRef, type SnapshotV1 } from "@cloudhal/core-contracts";
import { bucketBlobStatements, newBucketBlobs } from "../../src/bucket-blobs.ts";
import { gcGuard } from "../../src/gc/guard.ts";
import { ID_PREFIX, newId } from "../../src/ids.ts";
import type { SiteGraphStore, SnapshotInput } from "../../src/index.ts";
import { putNodeBody } from "../../src/node-bodies.ts";
import { nodeHistoryStatements } from "../../src/node-history.ts";
import {
  bucketStatements,
  snapshotBody,
  TREE_COLUMNS,
  treeParams,
} from "../../src/snapshot-tree-sql.ts";
import {
  baseRefs,
  bytesByHash,
  latestSnapshotId,
  snapshotTree,
} from "../../src/snapshot-tree-write.ts";
import { diffNodeRefs } from "../../src/store/validation.ts";

export async function snapshotBefore(
  store: SiteGraphStore,
  siteId: string,
  input: SnapshotInput,
): Promise<void> {
  const { sql, blobs } = store;
  const startedAt = new Date();
  const site = await store.getSite(siteId);
  if (!site) throw new Error("bench: the site is gone");
  const id = await latestSnapshotId(sql, siteId);
  const parent = id ? await baseRefs(sql, id) : undefined;
  if (!parent) throw new Error("bench: the site has no snapshot");
  const stored = new Set(parent.nodes.map((n) => n.hash));
  const nodes: NodeRef[] = await store.currentNodeRefs(siteId);
  const missing = nodes.filter((n) => !stored.has(n.hash)).map((n) => n.id);
  const rows = await sql.all<{ hash: string; body: string }>(
    "SELECT hash, body FROM nodes WHERE id IN (SELECT value FROM json_each(?))",
    [JSON.stringify(missing)],
  );
  const bodies = new Map(rows.map((r) => [r.hash, r.body]));
  await Promise.all([...bodies].map(([hash, body]) => putNodeBody(blobs, siteId, hash, body)));
  const diff = diffNodeRefs(parent.nodes, nodes);
  const snapshot: SnapshotV1 = {
    schemaVersion: 1,
    id: newId(ID_PREFIX.snapshot),
    siteId,
    parentId: parent.id,
    siteRev: site.rev,
    reason: input.reason,
    ...(input.label ? { label: input.label } : {}),
    actor: input.actor,
    nodes,
    summary: {
      added: diff.added.length,
      changed: diff.changed.length,
      removed: diff.removed.length,
    },
    createdAt: new Date().toISOString(),
  };
  assertValid("snapshot", snapshot);
  const known = bytesByHash(parent.tree);
  const tree = await snapshotTree({ siteId, refs: nodes, base: parent.tree, known, bodies, blobs });
  const media = newBucketBlobs(tree, () => undefined);
  await sql.batch([
    {
      sql: `INSERT INTO snapshots (id, site_id, parent_id, site_rev, body, created_at, ${TREE_COLUMNS}, published) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      params: [
        snapshot.id,
        siteId,
        parent.id,
        site.rev,
        snapshotBody(snapshot, tree),
        snapshot.createdAt,
        ...treeParams(tree),
      ],
    },
    ...bucketBlobStatements(siteId, media.rows),
    ...bucketStatements(
      siteId,
      { writes: tree.writes, recorded: media.recorded },
      snapshot.createdAt,
    ),
    ...nodeHistoryStatements(snapshot, diff),
    ...gcGuard(siteId, bodies.keys(), startedAt),
  ]);
}
