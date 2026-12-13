/** Snapshots: node refs with content hashes, bodies in the blob store, holds, asset blobs. */
import { assertValid, type NodeRef, type SnapshotV1 } from "@cloudhal/core-contracts";
import type { SqlDriver } from "@cloudhal/storage";
import { bucketBlobStatements, newBucketBlobs, shaByHash } from "../bucket-blobs.ts";
import { casBatch } from "../cas-settle.ts";
import { BLOB_CONCURRENCY, eachLimited } from "../concurrency.ts";
import { NotFoundError } from "../errors.ts";
import { gcGuard } from "../gc/guard.ts";
import { canonicalJson } from "../hash.ts";
import { composeWithHolds, readHolds } from "../holds.ts";
import { ID_PREFIX } from "../ids.ts";
import { putNodeBody } from "../node-bodies.ts";
import { nodeHistoryStatements } from "../node-history.ts";
import { bucketStatements, snapshotBody, TREE_COLUMNS, treeParams } from "../snapshot-tree-sql.ts";
import { bytesByHash, latestRefs, snapshotTree } from "../snapshot-tree-write.ts";
import type { StoreContext } from "./context.ts";
import { type RefRow, readSnapshotRows } from "./snapshot-rows.ts";
import type { SnapshotInput } from "./types.ts";
import { diffNodeRefs } from "./validation.ts";

export class SnapshotEngine {
  readonly #ctx: StoreContext;

  constructor(ctx: StoreContext) {
    this.#ctx = ctx;
  }

  async create(siteId: string, input: SnapshotInput): Promise<SnapshotV1> {
    const site = await this.#ctx.graph.getSite(siteId);
    if (!site) throw new NotFoundError("site", siteId);
    // Node bodies are content-addressed, and the sweep never takes one a snapshot names, so a hash
    // the previous snapshot holds is already stored (under the site key, or under the global key
    // before 3a-B2, which readers fall back to): only new hashes are read, checked and written, a
    // few at a time. (Every agent edit snapshots; reading or checking every node cost O(site size)
    // per edit, #638.)
    // RFC-0059 §1.3: the parent's refs come from its tree when it has one.
    const parent = await latestRefs(this.#ctx.sql, siteId);
    const stored = new Set((parent?.nodes ?? []).map((n) => n.hash));
    const read = await readSnapshotRows(this.#ctx.sql, siteId, {
      all: input.reason === "publish",
      stored,
    });
    const bodyOf = (r: RefRow): string => {
      const body = read.bodies.get(r.id);
      if (body === undefined) throw new Error(`snapshot of ${siteId}: no body read for ${r.id}`);
      return body;
    };
    let rows = read.rows;
    // RFC-0008 §6.2 (S5): an ordinary publish keeps nodes held by a release at their live version
    // (or leaves them out when they are not live). History snapshots capture the whole working copy.
    let heldRefs: NodeRef[] = [];
    if (input.reason === "publish") {
      const held = new Set((await readHolds(this.#ctx.sql, siteId)).keys());
      if (held.size > 0) {
        rows = rows.filter((r) => !held.has(r.id));
        // Only the held nodes' live refs (RFC-0059 §1.5).
        heldRefs = site.publishedSnapshotId
          ? ((await this.#ctx.graph.snapshotRefs.refs(site.publishedSnapshotId, {
              ids: [...held],
            })) ?? [])
          : [];
      }
    }
    const fresh = new Map<string, string>();
    for (const row of rows) if (!stored.has(row.hash)) fresh.set(row.hash, bodyOf(row));
    // RFC-0059 3a-B2 (#766): under the site key, even when only the global key holds the body.
    await eachLimited([...fresh], BLOB_CONCURRENCY, async ([hash, body]) => {
      await putNodeBody(this.#ctx.blobs, siteId, hash, body);
    });
    const nodes: NodeRef[] = composeWithHolds(
      rows.map((r) => ({ id: r.id, kind: r.kind, rev: r.rev, hash: r.hash })),
      heldRefs,
      new Set(heldRefs.map((n) => n.id)),
    );
    const diff = diffNodeRefs(parent?.nodes ?? [], nodes);
    const snapshot: SnapshotV1 = {
      schemaVersion: 1,
      id: this.#ctx.newId(ID_PREFIX.snapshot),
      siteId,
      ...(parent ? { parentId: parent.id } : {}),
      siteRev: site.rev,
      reason: input.reason,
      ...(input.label !== undefined ? { label: input.label } : {}),
      actor: input.actor,
      nodes,
      summary: {
        added: diff.added.length,
        changed: diff.changed.length,
        removed: diff.removed.length,
      },
      createdAt: this.#ctx.stamp(),
      ...(input.metadata ? { metadata: { ...input.metadata } } : {}),
    };
    assertValid("snapshot", snapshot);
    // RFC-0059 1b: the tree, when the parent has one (or there is no parent); a row with a tree
    // stores the header only (`snapshotBody`, #685), one without keeps `nodes` inline.
    const tree =
      !parent || parent.tree
        ? await snapshotTree({
            siteId,
            refs: nodes,
            base: parent?.tree,
            known: bytesByHash(parent?.tree),
            bodies: new Map(
              rows.flatMap((r) => (read.bodies.has(r.id) ? [[r.hash, bodyOf(r)]] : [])),
            ),
            blobs: this.#ctx.blobs,
          })
        : undefined;
    // Snapshots record the content their blob assets need, in the same batch (RFC-0004 §4.4).
    // RFC-0059 §4.2: the same bodies give the new buckets' `bucket_blobs` rows, by node hash.
    const assets = new Map<string, string>([
      ...rows.filter((r) => r.kind === "asset").map((r): [string, string] => [r.hash, bodyOf(r)]),
      ...(await Promise.all(
        heldRefs
          .filter((r) => r.kind === "asset")
          .map(
            async (r): Promise<[string, string]> => [
              r.hash,
              canonicalJson(await this.#ctx.graph.readSnapshotNode(r, siteId)),
            ],
          ),
      )),
    ]);
    const blobs = this.#ctx.assets.snapshotBlobsStatement(snapshot.id, siteId, [
      ...assets.values(),
    ]);
    const media = tree ? newBucketBlobs(tree, shaByHash(assets)) : undefined;
    // #324: a snapshot that exists after a transient error was written; one that does not, was not.
    await casBatch(this.#ctx.sql, [
      {
        aim: {
          probe: { sql: "SELECT 1 AS ok FROM snapshots WHERE id = ?", params: [snapshot.id] },
        },
        sql: `INSERT INTO snapshots (id, site_id, parent_id, site_rev, body, created_at, ${TREE_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          snapshot.id,
          siteId,
          snapshot.parentId ?? null,
          snapshot.siteRev,
          snapshotBody(snapshot, tree),
          snapshot.createdAt,
          ...treeParams(tree),
        ],
      },
      // RFC-0059 §4.2: the new records' `bucket_blobs` rows, then the records, marked recorded.
      ...bucketBlobStatements(siteId, media?.rows ?? []),
      ...(tree
        ? bucketStatements(
            siteId,
            { writes: tree.writes, recorded: media?.recorded },
            snapshot.createdAt,
          )
        : []),
      ...(blobs ? [blobs] : []),
      // #644: one row per node this snapshot adds, changes or removes, in the same batch.
      ...nodeHistoryStatements(snapshot, diff),
      ...gcGuard(siteId, fresh.keys()), // RFC-0059 3a-C: fails while a fresh body is collected
    ]);
    // RFC-0010: a snapshot made to be published gets its bundle now, while the bodies are at hand,
    // so the site Worker's first render after the flip reads a few shards. A bundle is a cache:
    // failing to write it never fails the snapshot (the site Worker writes it on first render).
    if (input.reason === "publish") {
      const bodies = new Map(rows.map((r) => [r.hash, bodyOf(r)]));
      await this.#ctx.graph.writeSnapshotBundle(snapshot, bodies, tree?.loaded).catch(() => {});
    }
    return snapshot;
  }
}

/**
 * Whether `ancestorId` is on `descendantId`'s parent chain (rollback targets an ancestor).
 *
 * The chain is walked in SQL by primary key, `parent_id` only, so no snapshot body is read or
 * parsed (#641; it was one full snapshot per hop, O(depth × site size)). `UNION` keeps each id
 * once, so a cycle ends the walk, and the walk stops at `ancestorId`. A missing snapshot ends the
 * chain: `false`.
 */
export async function isAncestor(
  sql: SqlDriver,
  ancestorId: string,
  descendantId: string,
): Promise<boolean> {
  const hit = await sql.get<{ ok: number }>(
    `WITH RECURSIVE chain(id) AS (
  SELECT parent_id FROM snapshots WHERE id = ?
  UNION
  SELECT s.parent_id FROM snapshots s JOIN chain c ON s.id = c.id WHERE c.id <> ?
)
SELECT 1 AS ok FROM chain WHERE id = ? LIMIT 1`,
    [descendantId, ancestorId, ancestorId],
  );
  return hit !== undefined;
}
