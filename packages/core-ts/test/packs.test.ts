/**
 * RFC-0059 phase 2a (#674): render packs, one per leaf bucket, on better-sqlite3 and Miniflare D1.
 * The first publish writes every pack; a publish writes only changed leaves; a rollback none. A
 * corrupt or foreign pack counts as missing, the budgets still fire, a row without a tree answers
 * `legacy`, and nothing is written under `bundles/` any more.
 */
import type { ContentEntry, Site } from "@cloudhal/core-contracts";
import { MemoryBlobStore, type SqlDriver } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { createMiniflareD1 } from "@cloudhal/storage/testing";
import { afterAll, describe, expect, it } from "vitest";
import {
  BundleBudgetError,
  PACK_KINDS,
  packKey,
  SiteGraphStore,
  seedStarterSite,
  snapshotLeaves,
} from "../src/index.ts";

const actor = { kind: "human" as const, id: "user_packs00001" };

class CountingBlobs extends MemoryBlobStore {
  puts: string[] = [];
  override async put(...args: Parameters<MemoryBlobStore["put"]>) {
    this.puts.push(args[0]);
    return super.put(...args);
  }
}

function packsSuite(name: string, open: () => Promise<SqlDriver>) {
  describe(`render packs (${name})`, () => {
    async function setup() {
      const sql = await open();
      const blobs = new CountingBlobs();
      const store = new SiteGraphStore({ sql, blobs });
      await store.init();
      const site = await seedStarterSite(store, { name: "Packs", slug: "packs" });
      const publish = async () => {
        const snap = await store.createSnapshot(site.id, { actor, reason: "publish" });
        await store.publish((await store.getSite(site.id)) as Site, snap.id);
        return snap;
      };
      const packPuts = () => blobs.puts.filter((k) => k.startsWith("packs/"));
      return { sql, blobs, store, site, publish, packPuts };
    }

    it("writes every pack on the first publish, then only changed leaves, none on rollback", async () => {
      const { sql, blobs, store, site, publish, packPuts } = await setup();
      const first = await publish();
      const leaves = await snapshotLeaves(sql, first.id);
      if (!Array.isArray(leaves)) throw new Error("no tree");
      expect(packPuts().sort()).toEqual(leaves.map((l) => packKey(site.id, l.hash)).sort());
      const read = await store.readSnapshotPacks(first);
      if (read === "legacy") throw new Error("legacy");
      expect(read.missing).toEqual([]);
      const loaded = first.nodes.filter((n) => PACK_KINDS.has(n.kind));
      expect(read.bodies.size).toBe(new Set(loaded.map((n) => n.hash)).size);
      for (const ref of loaded)
        expect(read.bodies.get(ref.hash)).toEqual(await store.readSnapshotNode(ref));

      blobs.puts = [];
      const post = (await store.listContentEntries(site.id, "posts"))[0] as ContentEntry;
      await store.updateContentEntry({ ...post, title: "Retitled" });
      const second = await publish();
      // Only changed leaves: the post's, and the site node's (every publish changes its
      // `publishedSnapshotId`), unless the two share a bucket.
      const before = new Set(leaves.map((l) => l.hash));
      const after = (await snapshotLeaves(sql, second.id)) as { hash: string }[];
      const changed = after.filter((l) => !before.has(l.hash));
      expect(changed.length).toBeLessThanOrEqual(2);
      expect(packPuts().sort()).toEqual(changed.map((l) => packKey(site.id, l.hash)).sort());
      const again = await store.readSnapshotPacks(second);
      expect(again !== "legacy" && again.missing).toEqual([]);

      blobs.puts = [];
      await store.rollback((await store.getSite(site.id)) as Site, first.id, actor);
      expect(packPuts()).toEqual([]);
      expect(blobs.puts.filter((k) => k.startsWith("bundles/"))).toEqual([]);
    });

    it("counts a corrupt or foreign pack as missing, and fills it node by node", async () => {
      const { sql, blobs, store, site, publish } = await setup();
      const snap = await publish();
      const [a, b] = (await snapshotLeaves(sql, snap.id)) as { key: string; hash: string }[];
      if (!a || !b) throw new Error("two leaves expected");
      const enc = new TextEncoder();
      await blobs.put(packKey(site.id, a.hash), enc.encode("{not json"));
      const foreign = await blobs.get(packKey(site.id, b.hash));
      const text = new TextDecoder().decode(foreign as Uint8Array);
      await blobs.put(packKey(site.id, b.hash), enc.encode(text.replace(b.hash, a.hash)));
      const read = await store.readSnapshotPacks(snap);
      expect(read !== "legacy" && read.missing.map((l) => l.key)).toEqual([a.key, b.key]);
      expect(await store.readSnapshotBundle(snap)).toBeUndefined();
      const filled = await store.readSnapshotPacks(snap, { fill: true });
      const loaded = snap.nodes.filter((n) => PACK_KINDS.has(n.kind));
      expect(filled !== "legacy" && filled.bodies.size).toBe(
        new Set(loaded.map((n) => n.hash)).size,
      );
      // the read-through writes only the two
      blobs.puts = [];
      expect(await store.writeSnapshotPacks(snap, { keys: [a.key, b.key] })).toBe(2);
      expect(blobs.puts).toEqual(
        expect.arrayContaining([packKey(site.id, a.hash), packKey(site.id, b.hash)]),
      );
      expect((await store.readSnapshotBundle(snap))?.size).toBe(
        new Set(loaded.map((n) => n.hash)).size,
      );
    });

    it("stops at the budgets, and answers legacy for a row without a tree", async () => {
      const { sql, store, publish } = await setup();
      const snap = await publish();
      await expect(store.readSnapshotPacks(snap, { maxNodes: 2 })).rejects.toBeInstanceOf(
        BundleBudgetError,
      );
      await expect(store.readSnapshotPacks(snap, { maxBytes: 100 })).rejects.toBeInstanceOf(
        BundleBudgetError,
      );
      await sql.run(
        "UPDATE snapshots SET root = NULL, tree = NULL, node_count = NULL, body_bytes = NULL WHERE id = ?",
        [snap.id],
      );
      expect(await store.readSnapshotPacks(snap)).toBe("legacy");
      expect(await store.writeSnapshotPacks(snap)).toBe(0);
      expect(await store.readSnapshotBundle(snap)).toBeUndefined();
    });
  });
}

packsSuite("better-sqlite3", () => BetterSqlite3Driver.open(":memory:"));

let d1: Awaited<ReturnType<typeof createMiniflareD1>> | undefined;
packsSuite("Cloudflare D1 (Miniflare)", async () => {
  await d1?.dispose();
  d1 = await createMiniflareD1();
  return new D1Driver(d1.db);
});
afterAll(async () => {
  await d1?.dispose();
});
