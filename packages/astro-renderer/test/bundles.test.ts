/**
 * RFC-0010, per bucket since RFC-0059 2a (#674), on the read side: the site's snapshot source loads
 * a published snapshot from its render packs (no per-node reads), reads a bucket without a pack
 * node by node, and writes only the missing packs in the background, for the published snapshot
 * only — never for previews.
 */
import {
  mintPreviewToken,
  PACK_KINDS,
  packKey,
  SiteGraphStore,
  seedStarterSite,
  snapshotLeaves,
} from "@cloudhal/core-ts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import { SiteResolver } from "../src/resolver.ts";
import { SnapshotSource } from "../src/source.ts";

const SECRET = "bundles-preview-secret-at-least-32-bytes";
const actor = { kind: "human" as const, id: "user_bundles001" };

class CountingBlobs extends MemoryBlobStore {
  gets: string[] = [];
  puts: string[] = [];
  override async get(key: string) {
    this.gets.push(key);
    return super.get(key);
  }
  override async put(...args: Parameters<MemoryBlobStore["put"]>) {
    this.puts.push(args[0]);
    return super.put(...args);
  }
}

async function setup() {
  const blobs = new CountingBlobs();
  const sql = await BetterSqlite3Driver.open(":memory:");
  const store = new SiteGraphStore({ sql, blobs });
  await store.init();
  const site = await seedStarterSite(store, { name: "Bundled", slug: "bundled" });
  const leaves = async (id: string) => {
    const out = await snapshotLeaves(sql, id);
    if (!Array.isArray(out)) throw new Error("no tree");
    return out;
  };
  return { blobs, store, site, leaves };
}

const nodeReads = (blobs: CountingBlobs) => blobs.gets.filter((k) => k.startsWith("nodes/"));

describe("render packs in the renderer", () => {
  it("loads a published snapshot from its packs without per-node reads", async () => {
    const { blobs, store, site, leaves } = await setup();
    const snap = await store.createSnapshot(site.id, { actor, reason: "publish" });
    blobs.gets = [];
    const source = await SnapshotSource.open(store, snap.id);
    expect((await source.pageByPath("/about"))?.path).toBe("/about");
    expect(nodeReads(blobs)).toEqual([]);
    const keys = (await leaves(snap.id)).map((l) => packKey(site.id, l.hash));
    expect([...blobs.gets].sort()).toEqual(keys.sort());
  });

  it("reads a bucket without its pack node by node, and writes that pack alone", async () => {
    const { blobs, store, site, leaves } = await setup();
    const snap = await store.createSnapshot(site.id, { actor, reason: "publish" });
    const [gone] = await leaves(snap.id);
    if (!gone) throw new Error("no leaf");
    await blobs.delete(packKey(site.id, gone.hash));
    blobs.gets = [];
    blobs.puts = [];
    const source = await SnapshotSource.open(store, snap.id);
    const tasks: Promise<unknown>[] = [];
    source.persistBundle((t) => tasks.push(t));
    expect((await source.pageByPath("/about"))?.path).toBe("/about");
    expect(nodeReads(blobs).length).toBeGreaterThan(0);
    expect(nodeReads(blobs).length).toBeLessThanOrEqual(gone.count);
    await Promise.all(tasks);
    expect(blobs.puts).toEqual([packKey(site.id, gone.hash)]);
    blobs.gets = [];
    await (await SnapshotSource.open(store, snap.id)).pageByPath("/about");
    expect(nodeReads(blobs)).toEqual([]);
  });

  it("without packs, loads node by node and writes them once", async () => {
    const { blobs, store, site } = await setup();
    const snap = await store.createSnapshot(site.id, { actor, reason: "manual" });
    blobs.gets = [];
    const source = await SnapshotSource.open(store, snap.id);
    const tasks: Promise<unknown>[] = [];
    source.persistBundle((t) => tasks.push(t));
    source.persistBundle((t) => tasks.push(t));
    expect((await source.pageByPath("/about"))?.path).toBe("/about");
    expect(nodeReads(blobs).length).toBeGreaterThan(0);
    await Promise.all(tasks);
    const bundle = await store.readSnapshotBundle(snap);
    const loaded = snap.nodes.filter((n) => PACK_KINDS.has(n.kind));
    expect(bundle?.size).toBe(loaded.length);
    for (const ref of loaded)
      expect(bundle?.get(ref.hash)).toEqual(await store.readSnapshotNode(ref));
    expect(blobs.puts.filter((k) => k.startsWith("bundles/"))).toEqual([]);
    // the next isolate reads the packs
    blobs.gets = [];
    await (await SnapshotSource.open(store, snap.id)).pageByPath("/about");
    expect(nodeReads(blobs)).toEqual([]);
  });

  it("the resolver persists the published snapshot's packs, never a preview's", async () => {
    const { store, site } = await setup();
    const tasks: Promise<unknown>[] = [];
    const resolver = new SiteResolver({
      store,
      siteId: site.id,
      previewSecret: SECRET,
      pointerTtlMs: 0,
      persistBundle: (t) => tasks.push(t),
    });
    // a snapshot published without packs (as a rollback to one never rendered would be)
    const history = await store.createSnapshot(site.id, { actor, reason: "manual" });
    const fresh = await store.getSite(site.id);
    await store.publish(fresh as NonNullable<typeof fresh>, history.id);
    const draft = await store.createSnapshot(site.id, { actor, reason: "manual" });

    const token = await mintPreviewToken(SECRET, {
      site: site.id,
      target: { snapshot: draft.id },
      ttlSeconds: 600,
    });
    const preview = await resolver.resolve(
      new Request(`https://site.example/?cloudhal-preview=${token}`),
    );
    expect(preview.kind).toBe("preview");
    expect(tasks).toHaveLength(0);

    const live = await resolver.resolve(new Request("https://site.example/"));
    expect(live).toMatchObject({ kind: "published", snapshotId: history.id });
    expect(tasks).toHaveLength(1);
    await Promise.all(tasks);
    expect((await store.readSnapshotBundle(history))?.size).toBe(history.nodes.length);
  });
});
