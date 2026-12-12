/**
 * #642 (#638 0.5): a snapshot source reads bodies a few at a time without a bundle, and stops at
 * its load budget with an error that says so, from the bundle and node by node alike.
 */
import { SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import { SnapshotTooLargeError } from "../src/load-budget.ts";
import { SiteResolver } from "../src/resolver.ts";
import { SnapshotSource } from "../src/source.ts";

const actor = { kind: "human" as const, id: "user_loadbudget1" };

/** Counts how many `nodes/` reads are in flight at once. */
class SlowBlobs extends MemoryBlobStore {
  inFlight = 0;
  peak = 0;
  override async get(key: string) {
    if (!key.startsWith("nodes/")) return super.get(key);
    this.inFlight++;
    this.peak = Math.max(this.peak, this.inFlight);
    await new Promise((r) => setTimeout(r, 1));
    try {
      return await super.get(key);
    } finally {
      this.inFlight--;
    }
  }
}

async function setup(entries: number) {
  const blobs = new SlowBlobs();
  const store = new SiteGraphStore({ sql: await BetterSqlite3Driver.open(":memory:"), blobs });
  await store.init();
  const site = await seedStarterSite(store, { name: "Budget", slug: "budget" });
  for (let i = 0; i < entries; i++)
    await store.createContentEntry({
      siteId: site.id,
      collection: "posts",
      slug: `post-${i}`,
      locale: "en",
      status: "draft",
      title: `Post ${i}`,
      body: { format: "markdown", value: `# Post ${i}\n\n${"words ".repeat(200)}` },
      fields: {},
      tags: [],
      author: actor,
    });
  return { blobs, store, site };
}

describe("snapshot load budget (#642)", () => {
  it("reads node by node a few at a time, and the bundle written after matches", async () => {
    const { blobs, store, site } = await setup(40);
    const snap = await store.createSnapshot(site.id, { actor, reason: "manual" });
    const source = await SnapshotSource.open(store, snap.id);
    const tasks: Promise<unknown>[] = [];
    source.persistBundle((t) => tasks.push(t));
    expect((await source.pageByPath("/about"))?.path).toBe("/about");
    expect(blobs.peak).toBeGreaterThan(1);
    // core-ts reads at most BLOB_CONCURRENCY (6) at once; before #642 it was every node (~49).
    expect(blobs.peak).toBeLessThanOrEqual(8);
    await Promise.all(tasks);
    const bundle = await store.readSnapshotBundle(snap);
    expect(bundle?.size).toBe(snap.nodes.length);
    for (const ref of snap.nodes)
      expect(bundle?.get(ref.hash)).toEqual(await store.readSnapshotNode(ref, site.id));
  });

  it("stops at the byte budget node by node, and from a bundle", async () => {
    const { store, site } = await setup(5);
    const budget = { maxBytes: 2_000, maxNodes: 1_000 };
    const manual = await store.createSnapshot(site.id, { actor, reason: "manual" });
    const bare = await SnapshotSource.open(store, manual.id, { budget });
    await expect(bare.pageByPath("/about")).rejects.toBeInstanceOf(SnapshotTooLargeError);
    // A bundle over budget is an error too, not a silent fall back to node-by-node reads.
    const published = await store.createSnapshot(site.id, { actor, reason: "publish" });
    expect(await store.readSnapshotBundle(published)).toBeDefined();
    const bundled = await SnapshotSource.open(store, published.id, { budget });
    await expect(bundled.pageByPath("/about")).rejects.toThrow(/too large to load in one isolate/);
    // Within budget, the same snapshot loads.
    const roomy = await SnapshotSource.open(store, published.id, {
      budget: { maxBytes: 10_000_000, maxNodes: 1_000 },
    });
    expect((await roomy.pageByPath("/about"))?.path).toBe("/about");
  });

  it("stops at the node budget before reading a body", async () => {
    const { blobs, store, site } = await setup(3);
    const snap = await store.createSnapshot(site.id, { actor, reason: "manual" });
    blobs.peak = 0;
    const source = await SnapshotSource.open(store, snap.id, {
      budget: { maxBytes: 10_000_000, maxNodes: 2 },
    });
    await expect(source.pageByPath("/about")).rejects.toThrow(/nodes \(more than 2\)/);
    expect(blobs.peak).toBe(0);
  });

  it("the resolver passes its budget to every snapshot it opens", async () => {
    const { store, site } = await setup(2);
    const snap = await store.createSnapshot(site.id, { actor, reason: "manual" });
    const resolver = new SiteResolver({
      store,
      siteId: site.id,
      loadBudget: { maxBytes: 100, maxNodes: 1_000 },
    });
    const source = await resolver.snapshot(snap.id);
    await expect(source.pageByPath("/about")).rejects.toBeInstanceOf(SnapshotTooLargeError);
  });
});
