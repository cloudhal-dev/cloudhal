/**
 * RFC-0010, in pack groups since RFC-0059 2a (#674, amended 2026-12-12), on the read side: the
 * site's snapshot source loads a published snapshot from its render packs (no per-node reads),
 * reads a group without a pack node by node and writes only that pack in the background (for the
 * published snapshot only, never for previews), and a render after one edit fetches only the
 * changed groups: the rest come from the isolate's pack cache.
 */
import type { ContentEntry, Site } from "@cloudhal/core-contracts";
import {
  layoutKey,
  mintPreviewToken,
  PACK_KINDS,
  packCache,
  packGroups,
  packKey,
  readLayout,
  SiteGraphStore,
  seedStarterSite,
  snapshotLeaves,
  writeLayout,
} from "@cloudhal/core-ts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { beforeEach, describe, expect, it } from "vitest";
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

/** A starter site; with `groups`, cut into that many pack groups as a larger site would be. */
async function setup(groups?: number) {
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
  if (groups) {
    const probe = await store.createSnapshot(site.id, { actor, reason: "manual" });
    const bytes = (await leaves(probe.id)).reduce((n, l) => n + l.bytes, 0);
    await writeLayout(blobs, site.id, { g: groups, bytes });
  }
  /** Snapshot `id`'s pack keys under the site's layout. */
  const packKeys = async (id: string) => {
    const g = (await readLayout(blobs, site.id))?.g ?? 1;
    return (await packGroups(await leaves(id), g)).map((p) => packKey(site.id, p.id)).sort();
  };
  const publish = async () => {
    const snap = await store.createSnapshot(site.id, { actor, reason: "publish" });
    await store.publish((await store.getSite(site.id)) as Site, snap.id);
    return snap;
  };
  return { blobs, store, site, packKeys, publish };
}

const nodeReads = (blobs: CountingBlobs) => blobs.gets.filter((k) => k.startsWith("nodes/"));

describe("render packs in the renderer", () => {
  beforeEach(() => packCache.clear());

  it("loads a published snapshot from its packs without per-node reads", async () => {
    const { blobs, store, site, packKeys } = await setup();
    const snap = await store.createSnapshot(site.id, { actor, reason: "publish" });
    // a small site is one group: the pointer and one pack
    const keys = await packKeys(snap.id);
    expect(keys).toHaveLength(1);
    blobs.gets = [];
    const source = await SnapshotSource.open(store, snap.id);
    expect((await source.pageByPath("/about"))?.path).toBe("/about");
    expect(nodeReads(blobs)).toEqual([]);
    expect([...blobs.gets].sort()).toEqual([layoutKey(site.id), ...keys].sort());
  });

  it("reads a group without its pack node by node, and writes that pack alone", async () => {
    const { blobs, store, packKeys, publish } = await setup(16);
    const snap = await publish();
    const [gone] = await packKeys(snap.id);
    if (!gone) throw new Error("no pack");
    await blobs.delete(gone);
    blobs.gets = [];
    blobs.puts = [];
    const source = await SnapshotSource.open(store, snap.id);
    const tasks: Promise<unknown>[] = [];
    source.persistBundle((t) => tasks.push(t));
    expect((await source.pageByPath("/about"))?.path).toBe("/about");
    expect(nodeReads(blobs).length).toBeGreaterThan(0);
    expect(nodeReads(blobs).length).toBeLessThan(snap.nodes.length);
    await Promise.all(tasks);
    expect(blobs.puts).toEqual([gone]);
    packCache.clear();
    blobs.gets = [];
    await (await SnapshotSource.open(store, snap.id)).pageByPath("/about");
    expect(nodeReads(blobs)).toEqual([]);
  });

  it("after one edit, a render fetches only the changed groups", async () => {
    const { blobs, store, site, packKeys, publish } = await setup(16);
    const first = await publish();
    await (await SnapshotSource.open(store, first.id)).pageByPath("/about");
    const post = (await store.listContentEntries(site.id, "posts"))[0] as ContentEntry;
    await store.updateContentEntry({ ...post, title: "Retitled" });
    const second = await publish();
    const before = new Set(await packKeys(first.id));
    const changed = (await packKeys(second.id)).filter((k) => !before.has(k));
    blobs.gets = [];
    await (await SnapshotSource.open(store, second.id)).pageByPath("/about");
    expect(nodeReads(blobs)).toEqual([]);
    expect(blobs.gets.filter((k) => k !== layoutKey(site.id)).sort()).toEqual(changed);
    expect(changed.length).toBeLessThanOrEqual(2);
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
      expect(bundle?.get(ref.hash)).toEqual(await store.readSnapshotNode(ref, site.id));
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
    // RFC-0059 2b: resolving loads nothing (health, media and `search.json` need no load); the
    // write-back starts when a render's load ends.
    expect(tasks).toHaveLength(0);
    if (live.kind !== "published") throw new Error("not published");
    await live.source.pages();
    expect(tasks).toHaveLength(1);
    await Promise.all(tasks);
    expect((await store.readSnapshotBundle(history))?.size).toBe(history.nodes.length);
  });
});
