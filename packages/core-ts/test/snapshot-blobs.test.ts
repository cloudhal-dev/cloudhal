/**
 * `createSnapshot` stores node bodies under `nodes/<hash>.json`. Bodies are content-addressed and
 * never deleted, so a snapshot only checks and writes the hashes its parent does not hold: an edit
 * to one node costs one blob round trip, not one per node of the site.
 */
import type { Actor, Site, SnapshotV1 } from "@cloudhal/core-contracts";
import { TICK_BUDGETS } from "@cloudhal/schedules";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import {
  exportSite,
  globalBodyKey,
  nodeBodyKey,
  SiteGraphStore,
  seedStarterSite,
} from "../src/index.ts";
import { ReleaseService, runScheduledTick } from "../src/releases.ts";

const ACTOR = { kind: "human" as const, id: "user_snapcount01" };

class CountingBlobs extends MemoryBlobStore {
  heads = 0;
  puts = 0;
  override async head(key: string) {
    this.heads++;
    return super.head(key);
  }
  override async put(...args: Parameters<MemoryBlobStore["put"]>) {
    this.puts++;
    return super.put(...args);
  }
}

describe("createSnapshot blob writes", () => {
  it("touches only the hashes the previous snapshot does not hold", async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    const blobs = new CountingBlobs();
    const store = new SiteGraphStore({ sql, blobs });
    await store.init();
    const site = await seedStarterSite(store, { name: "Counted", slug: "counted" });
    const first = await store.createSnapshot(site.id, { actor: ACTOR, reason: "manual" });
    expect(first.nodes.length).toBeGreaterThan(2);
    for (const n of first.nodes) expect(await blobs.get(`nodes/${n.hash}.json`)).not.toBeNull();

    blobs.heads = 0;
    blobs.puts = 0;
    const again = await store.createSnapshot(site.id, { actor: ACTOR, reason: "manual" });
    expect([blobs.heads, blobs.puts]).toEqual([0, 0]);
    expect(again.nodes).toEqual(first.nodes);

    const current = await store.getSite(site.id);
    if (!current) throw new Error("site missing");
    const renamed = await store.updateSite({ ...current, name: "Renamed" });
    const third = await store.createSnapshot(site.id, { actor: ACTOR, reason: "manual" });
    expect([blobs.heads, blobs.puts]).toEqual([1, 1]);
    const ref = third.nodes.find((n) => n.id === renamed.id);
    expect(ref?.hash).not.toBe(first.nodes.find((n) => n.id === renamed.id)?.hash);
    if (!ref) throw new Error("site ref missing");
    expect((await store.readSnapshotNode(ref, site.id)) as { name: string }).toMatchObject({
      name: "Renamed",
    });
  });
});

describe("bodies stored only under the site key (RFC-0059 §4.3, as B2 will write them)", () => {
  const T0 = Date.UTC(2026, 9, 12, 12, 0, 0);
  const T = T0 + 2 * 3_600_000;
  const human: Actor = { kind: "human", id: "user_01HZX8K3Q9CD", name: "Halil" };
  const agent: Actor = { kind: "agent", id: "agent_01HZX8K3Q9YZ", name: "Desk" };

  /** Moves every global body to `siteId`'s key, so only a reader that tries it finds them. */
  async function moveToSiteKeys(blobs: MemoryBlobStore, siteId: string): Promise<number> {
    let moved = 0;
    for (const key of await blobs.list("nodes/")) {
      const hash = key.slice("nodes/".length, -".json".length);
      if (key !== globalBodyKey(hash)) continue;
      await blobs.put(nodeBodyKey(siteId, hash), (await blobs.get(key)) as Uint8Array);
      await blobs.delete(key);
      moved++;
    }
    return moved;
  }

  it("are read by snapshot reads, diffs, exports and release apply", async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    const blobs = new MemoryBlobStore();
    const store = new SiteGraphStore({ sql, blobs, now: () => new Date(T0) });
    await store.init();
    const site = await seedStarterSite(store, { name: "Keyed", slug: "keyed" });
    const fresh = async () => (await store.getSite(site.id)) as Site;
    const first = await store.createSnapshot(site.id, { actor: human, reason: "publish" });
    await store.publish(await fresh(), first.id);
    await store.updateSite({ ...(await fresh()), name: "Renamed" });
    const second = await store.createSnapshot(site.id, { actor: human, reason: "manual" });
    const news = (await store.getTermBySlug(site.id, "category", "news"))?.id as string;
    const story = await store.createContentEntry({
      siteId: site.id,
      collection: "posts",
      slug: "keyed-story",
      locale: "en",
      status: "published",
      title: "Keyed story",
      body: { format: "markdown", value: "Only under the site key." },
      fields: {},
      tags: [],
      terms: { category: { ids: [news], primary: news } },
      author: human,
    });
    const svc = new ReleaseService({ graph: store, now: () => new Date(T0) });
    const { release } = await svc.create({
      siteId: site.id,
      set: [story.id],
      createdBy: agent,
      when: { at: new Date(T).toISOString() },
    });
    await svc.schedule(site.id, release.id, {
      expectedRev: release.rev,
      approval: {
        kind: "person",
        by: { id: human.id, name: "Halil" },
        at: new Date(T0).toISOString(),
      },
    });

    expect(await moveToSiteKeys(blobs, site.id)).toBeGreaterThan(second.nodes.length);
    for (const ref of second.nodes)
      expect((await store.readSnapshotNode(ref, site.id)).id).toBe(ref.id);
    // The site node's name changed: the diff reads both site bodies to keep it.
    const diff = await store.diffSnapshots(first.id, second.id);
    expect(diff.changed.map((c) => c.after.kind)).toContain("site");
    const bundle = await exportSite({ sql, blobs }, site.id);
    for (const ref of [...first.nodes, ...second.nodes])
      expect(bundle.blobs[ref.hash]).toBeDefined();

    const report = await runScheduledTick({
      sql,
      blobs,
      now: new Date(T + 41_000),
      trigger: "cron",
      wake: "minute",
      budget: TICK_BUDGETS.free,
      log: () => {},
    });
    expect(report).toMatchObject({ ran: 1, failed: 0 });
    const live = (await store.getSnapshot(
      (
        await fresh()
      ).publishedSnapshotId as string,
    )) as SnapshotV1;
    // The label comes from the pinned target's body, read under the site key.
    expect(live).toMatchObject({ reason: "scheduled", label: "Scheduled: Keyed story" });
    await sql.close();
  });
});
