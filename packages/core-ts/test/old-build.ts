/**
 * An older build at work beside the one under test (RFC-0059, amendment A7, #944): the statements
 * a version before migration 0054 sends. They name their columns, so they leave no mark, no stamp
 * and no `working`. Raw SQL on purpose: nothing here may follow a change of the product code.
 */
import type { Actor, NodeRef } from "@cloudhal/core-contracts";
import type { BlobStore, SqlDriver, SqlStatement } from "@cloudhal/storage";
import { gcGuard } from "../src/gc/guard.ts";
import { nodeHash } from "../src/hash.ts";
import { ID_PREFIX, newId } from "../src/ids.ts";
import { putNodeBody } from "../src/node-bodies.ts";
import { buildTree } from "../src/snapshot-tree.ts";
import { bucketStatements } from "../src/snapshot-tree-sql.ts";
import { diffNodeRefs } from "../src/store/validation.ts";

type NodeRow = { id: string; kind: NodeRef["kind"]; key: string; rev: number; hash: string };

const actor: Actor = { kind: "agent", id: "agent_01HZX8K3Q9OLD", name: "Older build" };

export class OldBuild {
  readonly #sql: SqlDriver;
  readonly #blobs: BlobStore;
  readonly #now: () => string;

  constructor(sql: SqlDriver, blobs: BlobStore, now: () => string) {
    this.#sql = sql;
    this.#blobs = blobs;
    this.#now = now;
  }

  async #node(id: string): Promise<NodeRow & { site_id: string; body: string }> {
    const row = await this.#sql.get<NodeRow & { site_id: string; body: string }>(
      "SELECT id, site_id, kind, key, rev, hash, body FROM nodes WHERE id = ?",
      [id],
    );
    if (!row) throw new Error(`no node ${id}`);
    return row;
  }

  /** The node with another title, or `body` as it was once. */
  async update(id: string, change: string | { body: string }): Promise<{ body: string }> {
    const at = await this.#node(id);
    const next =
      typeof change === "string"
        ? { ...JSON.parse(at.body), title: change, rev: at.rev + 1 }
        : JSON.parse(change.body);
    await this.#sql.run(
      "UPDATE nodes SET rev = ?, hash = ?, body = ?, updated_at = ? WHERE id = ? AND rev = ?",
      [next.rev, await nodeHash(next), JSON.stringify(next), this.#now(), id, at.rev],
    );
    return { body: at.body };
  }

  /** A new node like `id`: `next` is its id, slug or path. */
  async insert(id: string, next: { id: string; key: string }): Promise<void> {
    const at = await this.#node(id);
    const old = JSON.parse(at.body) as { slug: string };
    const node = { ...old, id: next.id, slug: next.key, title: next.key, rev: 1 };
    const key = at.key.split(old.slug).join(next.key);
    await this.#sql.run(
      "INSERT INTO nodes (id, site_id, kind, key, rev, hash, body, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)",
      [
        next.id,
        at.site_id,
        at.kind,
        key,
        await nodeHash(node),
        JSON.stringify(node),
        this.#now(),
        this.#now(),
      ],
    );
  }

  async remove(id: string): Promise<void> {
    await this.#sql.run("DELETE FROM nodes WHERE id = ?", [id]);
  }

  /** Every node read, on the newest snapshot it saw: no guard, so it may fork the chain. */
  async snapshot(siteId: string): Promise<string> {
    const started = new Date(this.#now());
    const parent = await this.#sql.get<{ id: string }>(
      "SELECT id FROM snapshots WHERE site_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
      [siteId],
    );
    const rows = await this.#sql.all<NodeRow & { body: string }>(
      "SELECT id, kind, key, rev, hash, body FROM nodes WHERE site_id = ? ORDER BY id",
      [siteId],
    );
    const before = parent
      ? await this.#sql.all<{ id: string; kind: NodeRef["kind"]; rev: number; hash: string }>(
          `SELECT json_extract(e.value, '$[0]') AS id, json_extract(e.value, '$[1]') AS kind,
             json_extract(e.value, '$[2]') AS rev, json_extract(e.value, '$[3]') AS hash
           FROM snapshots AS s, json_each(s.tree, '$.buckets') AS t
           JOIN snapshot_buckets AS b ON b.site_id = s.site_id AND b.hash = json_extract(t.value, '$[1]'),
             json_each(b.body, '$.refs') AS e WHERE s.id = ? ORDER BY 1`,
          [parent.id],
        )
      : [];
    const refs = rows.map(({ id, kind, rev, hash }) => ({ id, kind, rev, hash }));
    const diff = diffNodeRefs(before, refs);
    const stored = new Set(before.map((r) => r.hash));
    const fresh = rows.filter((r) => !stored.has(r.hash));
    for (const r of fresh) await putNodeBody(this.#blobs, siteId, r.hash, r.body);
    const tree = await buildTree(
      rows.map((r) => [r.id, r.kind, r.rev, r.hash, new TextEncoder().encode(r.body).length]),
      undefined,
    );
    const id = newId(ID_PREFIX.snapshot);
    const at = this.#now();
    const site = rows.find((r) => r.id === siteId);
    const body = {
      schemaVersion: 1,
      id,
      siteId,
      ...(parent ? { parentId: parent.id } : {}),
      siteRev: site?.rev ?? 1,
      reason: "agentMutation",
      actor,
      summary: {
        added: diff.added.length,
        changed: diff.changed.length,
        removed: diff.removed.length,
      },
      createdAt: at,
    };
    const here = { sql: "EXISTS (SELECT 1 FROM snapshots WHERE id = ?)", params: [id] };
    const history = [
      ...diff.added.map((r) => ({ ...r, change: "added" })),
      ...diff.changed.map((c) => ({ ...c.after, change: "changed" })),
      ...diff.removed.map((r) => ({ ...r, change: "removed" })),
    ].map(
      (r): SqlStatement => ({
        sql: "INSERT INTO node_history (site_id, node_id, snapshot_id, kind, change, rev, hash, reason, actor, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'agentMutation', ?, ?)",
        params: [siteId, r.id, id, r.kind, r.change, r.rev, r.hash, JSON.stringify(actor), at],
      }),
    );
    await this.#sql.batch([
      {
        sql: "INSERT INTO snapshots (id, site_id, parent_id, site_rev, body, created_at, root, tree, node_count, body_bytes, published) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)",
        params: [
          id,
          siteId,
          parent?.id ?? null,
          body.siteRev,
          JSON.stringify(body),
          at,
          tree.root,
          tree.tree,
          tree.nodeCount,
          tree.bodyBytes,
        ],
      },
      ...bucketStatements(siteId, tree, at),
      ...history,
      ...gcGuard(
        siteId,
        fresh.map((r) => r.hash),
        started,
        here,
      ),
    ]);
    return id;
  }
}
