/**
 * RFC-0059 phase 1b-1 (#672): snapshot ref trees. The format in memory (buckets by the first byte of
 * `sha256(id)`, leaves reused, the second level above `maxRefs`), and the store on better-sqlite3
 * and Miniflare D1. Every snapshot gets a tree that lists exactly its `nodes`, with each body's
 * byte length, and stores only its header (#685). An edit writes only the buckets it changes. A
 * parent written before trees leaves the next snapshot inline-only, and reads still answer.
 */
import type { ContentEntry, NodeRef, SnapshotV1 } from "@cloudhal/core-contracts";
import { MemoryBlobStore, type SqlDriver } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { createMiniflareD1, onMiniflare } from "@cloudhal/storage/testing";
import { afterAll, describe, expect, it } from "vitest";
import { headNodeBody, SiteGraphStore, seedStarterSite } from "../src/index.ts";
import {
  buildTree,
  idKey,
  type LoadedTree,
  parseManifest,
  type TreeRef,
  treeRefs,
} from "../src/snapshot-tree.ts";
import { bucketStatements, leafEntries } from "../src/snapshot-tree-sql.ts";
import { asUntreedRows, hasInlineNodes } from "./legacy-rows.ts";

const agent = { kind: "agent" as const, id: "agt_snaptrees01", name: "trees" };

/** A loaded tree from a built one, as `loadTree` would read it back. */
function loaded(built: Awaited<ReturnType<typeof buildTree>>, records: Map<string, string>) {
  for (const w of built.writes) records.set(w.hash, w.body);
  const manifest = parseManifest(built.tree);
  const leaves = new Map<string, readonly TreeRef[]>();
  const leafHashes = new Map<string, string>();
  const leaf = (key: string, hash: string) => {
    leaves.set(key, (JSON.parse(records.get(hash) as string) as { refs: TreeRef[] }).refs);
    leafHashes.set(key, hash);
  };
  for (const [key, hash, , , depth] of manifest.buckets) {
    if (depth === 1) leaf(key, hash);
    else
      for (const [k, h] of (JSON.parse(records.get(hash) as string) as { buckets: string[][] })
        .buckets)
        leaf(k as string, h as string);
  }
  return { manifest, leaves, leafHashes } satisfies LoadedTree;
}

const ref = (i: number, hash = "a"): TreeRef => [
  `ent_${String(i).padStart(6, "0")}`,
  "contentEntry",
  0,
  hash.repeat(64).slice(0, 64),
  100 + i,
];

describe("snapshot tree format", () => {
  it("is deterministic, keys buckets by sha256(id), and reuses unchanged leaves", async () => {
    const refs = Array.from({ length: 600 }, (_, i) => ref(i));
    const a = await buildTree(refs, undefined);
    const b = await buildTree([...refs].reverse(), undefined);
    expect(b.root).toBe(a.root);
    expect(a.nodeCount).toBe(600);
    expect(a.bodyBytes).toBe(refs.reduce((n, r) => n + r[4], 0));
    const manifest = parseManifest(a.tree);
    expect(manifest.buckets.length).toBe(a.writes.length);
    const first = refs[0] as TreeRef;
    const key = (await idKey(first[0])).slice(0, 2);
    const records = new Map<string, string>();
    const tree = loaded(a, records);
    expect(tree.leaves.get(key)?.some((r) => r[0] === first[0])).toBe(true);
    expect(treeRefs(tree)).toEqual([...refs].sort((x, y) => (x[0] < y[0] ? -1 : 1)));
    // One changed ref: one leaf written, the rest reused.
    const edited = refs.map((r, i) => (i === 7 ? ref(7, "b") : r));
    const c = await buildTree(edited, tree);
    expect(c.writes).toHaveLength(1);
    expect(c.root).not.toBe(a.root);
    // Back to the original refs: the original root again.
    expect((await buildTree(refs, loaded(c, records))).root).toBe(a.root);
  });

  it("splits a bucket over maxRefs by the second byte, and fails loud past the second level", async () => {
    const refs = Array.from({ length: 2000 }, (_, i) => ref(i));
    const built = await buildTree(refs, undefined, 4);
    const manifest = parseManifest(built.tree);
    expect(manifest.buckets.some((e) => e[4] === 2)).toBe(true);
    const records = new Map<string, string>();
    const tree = loaded(built, records);
    expect(treeRefs(tree)).toHaveLength(2000);
    expect([...tree.leaves.keys()].every((k) => k.length === 2 || k.length === 4)).toBe(true);
    // An edit inside a split bucket writes its leaf and that sub-manifest only.
    const edited = refs.map((r, i) => (i === 3 ? ref(3, "c") : r));
    const again = await buildTree(edited, tree, 4);
    expect(again.writes.length).toBeLessThanOrEqual(2);
    expect(treeRefs(loaded(again, records))).toHaveLength(2000);
    await expect(buildTree(refs, undefined, 1)).rejects.toThrow(/second level/);
  });
});

function treesSuite(name: string, open: () => Promise<SqlDriver>) {
  describe(`snapshot trees in the store (${name})`, () => {
    async function setup() {
      const sql = await open();
      const blobs = new MemoryBlobStore();
      const store = new SiteGraphStore({ sql, blobs });
      await store.init();
      const site = await seedStarterSite(store, { name: "Trees", slug: "trees" });
      return { sql, blobs, store, site };
    }

    const rowsOf = (sql: SqlDriver, siteId: string) =>
      sql.all<{ id: string; tree: string | null; node_count: number; body_bytes: number }>(
        "SELECT id, tree, node_count, body_bytes FROM snapshots WHERE site_id = ? ORDER BY created_at, rowid",
        [siteId],
      );

    it("gives every snapshot a tree equal to its inline nodes, with each body's bytes", async () => {
      const { sql, blobs, store, site } = await setup();
      await store.createSnapshot(site.id, { actor: agent, reason: "agentMutation" });
      const rows = await rowsOf(sql, site.id);
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        expect(row.tree).not.toBeNull();
        expect(await hasInlineNodes(sql, row.id)).toBe(false);
        const snap = (await store.getSnapshot(row.id)) as SnapshotV1;
        const tree = (await store.snapshotRefs.treeRefs(row.id)) as TreeRef[];
        expect(tree.map(([id, kind, rev, hash]) => ({ id, kind, rev, hash }))).toEqual(snap.nodes);
        expect(row.node_count).toBe(snap.nodes.length);
        let total = 0;
        for (const r of tree) {
          const head = await headNodeBody(blobs, snap.siteId, r[3]);
          expect(r[4]).toBe(head?.size);
          total += r[4];
        }
        expect(row.body_bytes).toBe(total);
        expect(await store.snapshotRefs.refs(row.id)).toEqual(snap.nodes);
      }
    });

    it("writes only the buckets an edit changes, and reads one bucket for one ref", async () => {
      const { sql, store, site } = await setup();
      const before = await store.createSnapshot(site.id, { actor: agent, reason: "agentMutation" });
      const count = async () =>
        (
          await sql.get<{ n: number }>(
            "SELECT COUNT(*) AS n FROM snapshot_buckets WHERE site_id = ?",
            [site.id],
          )
        )?.n ?? 0;
      const buckets = await count();
      const entry = (await store.listContentEntries(site.id))[0] as ContentEntry;
      await store.updateContentEntry({ ...entry, title: "Retitled by a tree test" });
      const after = await store.createSnapshot(site.id, { actor: agent, reason: "agentMutation" });
      expect(await count()).toBe(buckets + 1);
      expect(await store.snapshotRefs.ref(after.id, entry.id)).toEqual(
        after.nodes.find((n) => n.id === entry.id),
      );
      const diff = await store.diffSnapshots(before.id, after.id);
      expect(diff.changed.map((c) => c.after.id)).toEqual([entry.id]);
    });

    it("keeps a site whose latest snapshot has no tree inline-only, and still reads it", async () => {
      const { sql, store, site } = await setup();
      const first = await store.createSnapshot(site.id, { actor: agent, reason: "agentMutation" });
      // As if written before trees.
      await asUntreedRows(store, sql, [first.id]);
      const next = await store.createSnapshot(site.id, { actor: agent, reason: "agentMutation" });
      const row = (await rowsOf(sql, site.id)).find((r) => r.id === next.id);
      expect(row?.tree).toBeNull();
      // #685: without a tree the row keeps its full v1 body.
      expect(await hasInlineNodes(sql, next.id)).toBe(true);
      expect(await store.getSnapshot(next.id)).toEqual(next);
      expect(await store.snapshotRefs.treeRefs(next.id)).toBe("legacy");
      expect(await store.snapshotRefs.refs(next.id)).toEqual(next.nodes);
      const one = next.nodes[0] as NodeRef;
      expect(await store.snapshotRefs.ref(next.id, one.id)).toEqual(one);
      expect(await store.snapshotRefs.refs(first.id, { kinds: [one.kind] })).toEqual(
        first.nodes.filter((n) => n.kind === one.kind),
      );
    });
  });
}

treesSuite("better-sqlite3", () => BetterSqlite3Driver.open(":memory:"));

onMiniflare("Cloudflare D1 (Miniflare)", () => {
  let d1: Awaited<ReturnType<typeof createMiniflareD1>> | undefined;
  treesSuite("Cloudflare D1 (Miniflare)", async () => {
    await d1?.dispose();
    d1 = await createMiniflareD1();
    return new D1Driver(d1.db);
  });
  afterAll(async () => {
    await d1?.dispose();
  });
});

describe("leaf entries (RFC-0059 2a prep, #755)", () => {
  it("lists every leaf by key without its refs, sub-manifests resolved", async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    const store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
    await store.init();
    // A second level: buckets split above 8 refs.
    const refs = Array.from({ length: 2000 }, (_, i) => ref(i));
    const built = await buildTree(refs, undefined, 8);
    for (const st of bucketStatements("site_leaves00001", built, "2026-12-12T00:00:00.000Z"))
      await sql.run(st.sql, st.params);
    const manifest = parseManifest(built.tree);
    expect(manifest.buckets.some((e) => e[4] === 2)).toBe(true);
    const entries = await leafEntries(sql, "site_leaves00001", manifest);
    expect(entries.every((e) => e[4] === 1)).toBe(true);
    expect(entries.map((e) => e[0])).toEqual([...built.loaded.leaves.keys()].sort());
    for (const e of entries) {
      expect(e[1]).toBe(built.loaded.leafHashes.get(e[0]));
      expect(e[2]).toBe(built.loaded.leaves.get(e[0])?.length);
    }
    expect(entries.reduce((n, e) => n + e[2], 0)).toBe(2000);

    // Through the store: a starter site's snapshot, a legacy row, a missing one.
    const site = await seedStarterSite(store, { name: "Leaves", slug: "leaves" });
    const snap = await store.createSnapshot(site.id, { actor: agent, reason: "agentMutation" });
    const leaves = await store.snapshotRefs.leaves(snap.id);
    if (!Array.isArray(leaves)) throw new Error("no tree");
    expect(leaves.reduce((n, e) => n + e[2], 0)).toBe(snap.nodes.length);
    await asUntreedRows(store, sql, [snap.id]);
    expect(await store.snapshotRefs.leaves(snap.id)).toBe("legacy");
    expect(await store.snapshotRefs.leaves("snap_nothere00001")).toBeUndefined();
  });
});
