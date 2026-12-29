/**
 * What a snapshot's rows must be whoever made its tree (RFC-0059, amendment A2, #944): the tree is
 * the one all its refs build from nothing, split buckets included; its counts and sizes are theirs;
 * every record is there, is what its hash says, and has the media rows of its files; and the
 * history has one row per difference to the parent. `marks-oracle.ts` asks whether the refs are the
 * right ones; both together say that a patched tree equals a full read.
 */
import type { SqlDriver } from "@cloudhal/storage";
import { canonicalJson, sha256Hex } from "../src/hash.ts";
import { buildTree, treeRefs } from "../src/snapshot-tree.ts";
import { loadTree, storedTree } from "../src/snapshot-tree-sql.ts";

type Row = {
  parent_id: string | null;
  root: string;
  node_count: number;
  body_bytes: number;
  body: string;
};

const refsOf = async (sql: SqlDriver, id: string) => {
  const stored = await storedTree(sql, id);
  return stored?.kind === "tree"
    ? treeRefs(await loadTree(sql, stored.siteId, stored.manifest))
    : undefined;
};

/** A stored file's SHA-256: its row's `key`; none for an external one. */
const MEDIA = "CASE WHEN json_extract(body, '$.storage.kind') = 'blob' THEN key END";

/** What is wrong with snapshot `id` of the working copy, just written. */
export async function wellMade(sql: SqlDriver, siteId: string, id: string): Promise<string[]> {
  const row = await sql.get<Row>(
    "SELECT parent_id, root, node_count, body_bytes, body FROM snapshots WHERE id = ?",
    [id],
  );
  const stored = await storedTree(sql, id);
  if (!row || stored?.kind !== "tree") return [];
  const wrong: string[] = [];
  const say = (what: string) => wrong.push(`${siteId}/${id}: ${what}`);
  const tree = await loadTree(sql, siteId, stored.manifest);
  const refs = treeRefs(tree);
  const built = await buildTree(refs, undefined);
  if (built.root !== row.root) say("its tree is not the one its refs build");
  if (built.nodeCount !== row.node_count || built.bodyBytes !== row.body_bytes)
    say(`it counts ${row.node_count}/${row.body_bytes}, not ${built.nodeCount}/${built.bodyBytes}`);

  const nodes = new Map(
    (
      await sql.all<{ id: string; hash: string; bytes: number; blob: string | null }>(
        `SELECT id, hash, length(CAST(body AS BLOB)) AS bytes, CASE WHEN kind = 'asset' THEN ${MEDIA} END AS blob FROM nodes WHERE site_id = ?`,
        [siteId],
      )
    ).map((n) => [n.id, n]),
  );
  for (const [node, , , hash, bytes] of refs)
    if (nodes.get(node)?.hash === hash && nodes.get(node)?.bytes !== bytes)
      say(`${node} has ${nodes.get(node)?.bytes} bytes, not ${bytes}`);

  const records = new Map(
    (
      await sql.all<{ hash: string; body: string; blobs: number | null; media: string }>(
        `SELECT hash, body, blobs, (SELECT json_group_object(asset_id, sha256) FROM bucket_blobs AS m
           WHERE m.site_id = b.site_id AND m.bucket_hash = b.hash) AS media
         FROM snapshot_buckets AS b WHERE site_id = ?`,
        [siteId],
      )
    ).map((r) => [r.hash, r]),
  );
  for (const w of built.writes) {
    const r = records.get(w.hash);
    if (r?.body !== w.body || (await sha256Hex(canonicalJson(JSON.parse(r.body)))) !== w.hash)
      say(`record ${w.hash} is missing or not itself`);
  }
  for (const [key, leaf] of tree.leaves) {
    const r = records.get(tree.leafHashes.get(key) as string);
    if (!r?.blobs) continue; // left for the backfill, as an import's
    const media = JSON.parse(r.media) as Record<string, string>;
    for (const [node, kind, , hash] of leaf)
      if (kind === "asset" && nodes.get(node)?.hash === hash)
        if ((nodes.get(node)?.blob ?? undefined) !== media[node])
          say(`bucket ${key} names ${media[node]} as the media of ${node}`);
  }

  if (!row.parent_id) return wrong;
  // A parent folded or gone meanwhile compares with nothing.
  const parent = await refsOf(sql, row.parent_id).catch(() => undefined);
  if (!parent) return wrong;
  const before = new Map(parent.map((r) => [r[0], r]));
  const expected = new Map<string, string>();
  for (const [node, , , hash] of refs) {
    const was = before.get(node);
    if (was?.[3] !== hash) expected.set(node, `${was ? "changed" : "added"} ${hash}`);
    before.delete(node);
  }
  for (const [node, ref] of before) expected.set(node, `removed ${ref[3]}`);
  const history = new Map(
    (
      await sql.all<{ node_id: string; what: string }>(
        "SELECT node_id, change || ' ' || hash AS what FROM node_history WHERE snapshot_id = ?",
        [id],
      )
    ).map((h) => [h.node_id, h.what]),
  );
  for (const node of new Set([...expected.keys(), ...history.keys()]))
    if (expected.get(node) !== history.get(node))
      say(`the history says ${node} ${history.get(node)}, and it was ${expected.get(node)}`);
  const { summary } = JSON.parse(row.body) as { summary: Record<string, number> };
  for (const change of ["added", "changed", "removed"]) {
    const n = [...expected.values()].filter((x) => x.startsWith(`${change} `)).length;
    if (summary[change] !== n) say(`its summary counts ${summary[change]} ${change}, not ${n}`);
  }
  return wrong;
}
