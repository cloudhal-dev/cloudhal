/**
 * RFC-0059 phase 2a (#674), pack groups as amended on 2026-12-12: render packs on better-sqlite3
 * and Miniflare D1. The first publish writes every group and the layout pointer; a publish writes
 * only the groups that changed; a rollback writes none; a corrupt or foreign pack counts as
 * missing and is filled; the budgets still fire; a row without a tree answers `legacy`; nothing is
 * written under `bundles/`. Then the layout math (G, groups, hysteresis) and the isolate's cache.
 */
import type { ContentEntry, Site } from "@cloudhal/core-contracts";
import { MemoryBlobStore, type SqlDriver } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { createMiniflareD1, onMiniflare } from "@cloudhal/storage/testing";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  BundleBudgetError,
  groupCount,
  groupOf,
  layoutKey,
  nextLayout,
  PACK_KINDS,
  PackCache,
  packCache,
  packGroups,
  packKey,
  readLayout,
  SiteGraphStore,
  seedStarterSite,
  snapshotLeaves,
  writeLayout,
} from "../src/index.ts";

const actor = { kind: "human" as const, id: "user_packs00001" };

class CountingBlobs extends MemoryBlobStore {
  puts: string[] = [];
  gets: string[] = [];
  override async put(...args: Parameters<MemoryBlobStore["put"]>) {
    this.puts.push(args[0]);
    return super.put(...args);
  }
  override async get(key: string) {
    this.gets.push(key);
    return super.get(key);
  }
}

function packsSuite(name: string, open: () => Promise<SqlDriver>) {
  describe(`render packs (${name})`, () => {
    beforeEach(() => packCache.clear());

    /** A starter site cut into 16 groups (as a larger site would be), not yet published. */
    async function setup() {
      const sql = await open();
      const blobs = new CountingBlobs();
      const store = new SiteGraphStore({ sql, blobs });
      await store.init();
      const site = await seedStarterSite(store, { name: "Packs", slug: "packs" });
      const probe = await store.createSnapshot(site.id, { actor, reason: "manual" });
      const leaves = await snapshotLeaves(sql, probe.id);
      if (!Array.isArray(leaves)) throw new Error("no tree");
      await writeLayout(blobs, site.id, { g: 16, bytes: leaves.reduce((n, l) => n + l.bytes, 0) });
      const publish = async () => {
        const snap = await store.createSnapshot(site.id, { actor, reason: "publish" });
        await store.publish((await store.getSite(site.id)) as Site, snap.id);
        return snap;
      };
      /** The pack keys of snapshot `id` under the site's layout. */
      const packKeys = async (id: string) => {
        const all = (await snapshotLeaves(sql, id)) as Parameters<typeof packGroups>[0];
        const g = (await readLayout(blobs, site.id))?.g ?? 1;
        return (await packGroups(all, g)).map((p) => packKey(site.id, p.id)).sort();
      };
      const packPuts = () => blobs.puts.filter((k) => k.startsWith("packs/")).sort();
      return { sql, blobs, store, site, publish, packKeys, packPuts };
    }

    it("writes every group on the first publish, then only changed groups, none on rollback", async () => {
      const { blobs, store, site, publish, packKeys, packPuts } = await setup();
      blobs.puts = [];
      const first = await publish();
      const firstKeys = await packKeys(first.id);
      expect(firstKeys.length).toBeGreaterThan(1);
      expect(packPuts()).toEqual(firstKeys);
      const read = await store.readSnapshotPacks(first);
      if (read === "legacy") throw new Error("legacy");
      expect(read.missing).toEqual([]);
      const loaded = first.nodes.filter((n) => PACK_KINDS.has(n.kind));
      expect(read.bodies.size).toBe(new Set(loaded.map((n) => n.hash)).size);
      for (const ref of loaded)
        expect(read.bodies.get(ref.hash)).toEqual(await store.readSnapshotNode(ref, site.id));

      blobs.puts = [];
      const post = (await store.listContentEntries(site.id, "posts"))[0] as ContentEntry;
      await store.updateContentEntry({ ...post, title: "Retitled" });
      const second = await publish();
      // Only changed groups: the post's, and the site node's (every publish moves its
      // `publishedSnapshotId`), unless the two share a group.
      const fresh = (await packKeys(second.id)).filter((k) => !firstKeys.includes(k));
      expect(fresh.length).toBeGreaterThanOrEqual(1);
      expect(fresh.length).toBeLessThanOrEqual(2);
      expect(packPuts()).toEqual(fresh);
      const again = await store.readSnapshotPacks(second);
      expect(again !== "legacy" && again.missing).toEqual([]);

      blobs.puts = [];
      await store.rollback((await store.getSite(site.id)) as Site, first.id, actor);
      expect(packPuts()).toEqual([]);
      expect(blobs.puts.filter((k) => k.startsWith("bundles/"))).toEqual([]);
    });

    it("counts a corrupt or foreign pack as missing, fills it, and writes it back alone", async () => {
      const { blobs, store, publish, packKeys } = await setup();
      const snap = await publish();
      const [a, b, c] = await packKeys(snap.id);
      if (!a || !b || !c) throw new Error("three groups expected");
      await blobs.put(a, new TextEncoder().encode("{not json"));
      await blobs.put(b, (await blobs.get(c)) as Uint8Array); // another group's pack
      packCache.clear();
      const read = await store.readSnapshotPacks(snap);
      if (read === "legacy") throw new Error("legacy");
      expect(read.missing.length).toBeGreaterThanOrEqual(2);
      expect(await store.readSnapshotBundle(snap)).toBeUndefined();
      const filled = await store.readSnapshotPacks(snap, { fill: true });
      const loaded = snap.nodes.filter((n) => PACK_KINDS.has(n.kind));
      expect(filled !== "legacy" && filled.bodies.size).toBe(
        new Set(loaded.map((n) => n.hash)).size,
      );
      blobs.puts = [];
      const keys = read.missing.map((l) => l.key);
      expect(await store.writeSnapshotPacks(snap, { keys })).toBe(2);
      expect(blobs.puts.sort()).toEqual([a, b].sort());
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
      packCache.clear();
      await expect(store.readSnapshotPacks(snap, { maxBytes: 100 })).rejects.toBeInstanceOf(
        BundleBudgetError,
      );
      // cached packs count against the budget too
      await store.readSnapshotPacks(snap);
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

    it("a second load reads the layout pointer only: every pack comes from the cache", async () => {
      const { blobs, store, publish } = await setup();
      const snap = await publish();
      packCache.clear();
      await store.readSnapshotPacks(snap);
      blobs.gets = [];
      const read = await store.readSnapshotPacks(snap);
      expect(read !== "legacy" && read.missing).toEqual([]);
      expect(blobs.gets).toEqual([layoutKey(snap.siteId)]);
    });
  });
}

packsSuite("better-sqlite3", () => BetterSqlite3Driver.open(":memory:"));

onMiniflare("Cloudflare D1 (Miniflare)", () => {
  let d1: Awaited<ReturnType<typeof createMiniflareD1>> | undefined;
  packsSuite("Cloudflare D1 (Miniflare)", async () => {
    await d1?.dispose();
    d1 = await createMiniflareD1();
    return new D1Driver(d1.db);
  });
  afterAll(async () => {
    await d1?.dispose();
  });
});

describe("pack layout and cache", () => {
  it("picks G as a power of two by bytes, groups by the top bits of the key", () => {
    const k = 512 * 1024;
    expect([0, 1, k, k + 1, 13 * k, 1000 * k].map((b) => groupCount(b))).toEqual([
      1, 1, 1, 2, 16, 256,
    ]);
    expect(groupCount(13 * k, 256 * 1024)).toBe(32);
    expect([groupOf("ff", 1), groupOf("ff", 16), groupOf("0f", 16), groupOf("80ab", 2)]).toEqual([
      0, 15, 0, 1,
    ]);
  });

  it("moves G only when the bytes leave [0.5×, 2×] of the size it was picked at", () => {
    const at = { g: 4, bytes: 2_000_000 };
    expect(nextLayout(at, 1_000_000)).toEqual({ layout: at, moved: false });
    expect(nextLayout(at, 4_000_000)).toEqual({ layout: at, moved: false });
    expect(nextLayout(at, 4_000_001).moved).toBe(true);
    expect(nextLayout(at, 999_999)).toEqual({
      layout: { g: groupCount(999_999), bytes: 999_999 },
      moved: true,
    });
    expect(nextLayout(undefined, 10).layout).toEqual({ g: 1, bytes: 10 });
  });

  it("names a pack by its leaves, and the cache drops the least recent past its cap", async () => {
    const leaf = (key: string, hash: string) => ({ key, hash, count: 1, bytes: 1 });
    const [one] = await packGroups([leaf("00", "a".repeat(64)), leaf("01", "b".repeat(64))], 1);
    const [same] = await packGroups([leaf("00", "a".repeat(64)), leaf("01", "b".repeat(64))], 1);
    const [other] = await packGroups([leaf("00", "a".repeat(64)), leaf("01", "c".repeat(64))], 1);
    expect(one?.id).toBe(same?.id);
    expect(one?.id).not.toBe(other?.id);

    const cache = new PackCache(10);
    cache.set("a", new Uint8Array(4));
    cache.set("b", new Uint8Array(4));
    cache.get("a");
    cache.set("c", new Uint8Array(4));
    expect([cache.get("a"), cache.get("b"), cache.get("c")].map((x) => x !== undefined)).toEqual([
      true,
      false,
      true,
    ]);
    expect(cache.bytes).toBe(8);
    cache.set("huge", new Uint8Array(11));
    expect(cache.get("huge")).toBeUndefined();
  });
});
