/** RFC-0059 §5.1 (#688): `snapshotV1ToV2`, the Snapshot contract's first forward migration. */
import { isValid, type SnapshotV1 } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { snapshotV1ToV2 } from "../src/snapshot-migrate.ts";
import { buildTree, treeRefs } from "../src/snapshot-tree.ts";

const hash = (c: string) => c.repeat(64);
const v1: SnapshotV1 = {
  schemaVersion: 1,
  id: "snap_01HZX8K3Q9KL",
  siteId: "site_01HZX8K3Q9EF",
  parentId: "snap_01HZX8K3Q9AA",
  siteRev: 12,
  reason: "agentMutation",
  label: "Edit",
  actor: { kind: "agent", id: "agent_01HZX8K3Q9YZ" },
  nodes: [
    { id: "site_01HZX8K3Q9EF", kind: "site", rev: 12, hash: hash("a") },
    { id: "page_01HZX8K3Q9GH", kind: "page", rev: 7, hash: hash("b") },
    { id: "entry_01HZX8K3Q9WX", kind: "contentEntry", rev: 2, hash: hash("b") },
  ],
  summary: { added: 1, changed: 1, removed: 0 },
  createdAt: "2026-10-07T21:00:00Z",
};
const bytes = new Map([
  [hash("a"), 120],
  [hash("b"), 3000],
]);

describe("snapshotV1ToV2", () => {
  it("keeps the header, drops nodes and names a tree that holds them", async () => {
    const { snapshot, tree } = await snapshotV1ToV2(v1, bytes);
    expect(isValid("snapshot", snapshot)).toBe(true);
    expect("nodes" in snapshot).toBe(false);
    const { nodes: _, schemaVersion: __, ...header } = v1;
    expect(snapshot).toEqual({
      ...header,
      schemaVersion: 2,
      refs: { format: "tree/1", root: tree.root, count: 3, bytes: 6120 },
    });
    expect(treeRefs(tree.loaded).map(([id, kind, rev, h]) => ({ id, kind, rev, hash: h }))).toEqual(
      [...v1.nodes].sort((a, b) => (a.id < b.id ? -1 : 1)),
    );
  });

  it("builds the same tree the store writes, and reuses a parent's records", async () => {
    const { tree } = await snapshotV1ToV2(v1, bytes);
    const direct = await buildTree(
      v1.nodes.map((n) => [n.id, n.kind, n.rev, n.hash, bytes.get(n.hash) as number]),
      undefined,
    );
    expect(tree.root).toBe(direct.root);
    const again = await snapshotV1ToV2({ ...v1, id: "snap_01HZX8K3Q9KM" }, bytes, tree.loaded);
    expect(again.tree.root).toBe(tree.root);
    expect(again.tree.writes).toEqual([]);
  });

  it("refuses to guess a missing body size", async () => {
    await expect(snapshotV1ToV2(v1, new Map([[hash("a"), 1]]))).rejects.toThrow(/no body size/);
  });
});
