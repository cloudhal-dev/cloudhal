/**
 * RFC-0059 §4.2 (phase 3a-A, #763): `bucket_blobs` written with new buckets, carried by release
 * apply, backfilled by `backfillBucketBlobs`, read by media GC as roots, and removed with the site.
 * Called by `describeSiteGraphStore`, so it runs on better-sqlite3 and Miniflare D1.
 */
import type { Actor, Asset, ContentEntry, Site } from "@cloudhal/core-contracts";
import { TICK_BUDGETS } from "@cloudhal/schedules";
import { describe, expect, it } from "vitest";
import { bucketBlobStatements } from "./bucket-blobs.ts";
import { backfillBucketBlobs } from "./bucket-blobs-backfill.ts";
import { releaseBucketBlobs } from "./bucket-blobs-release.ts";
import { makePng } from "./media/fixtures.ts";
import { nodeBodyKey } from "./node-bodies.ts";
import { ReleaseService, runScheduledTick } from "./releases.ts";
import { seedStarterSite } from "./seed.ts";
import { deleteSiteData } from "./site-delete.ts";
import { buildTree, idKey, type TreeRef } from "./snapshot-tree.ts";
import { bucketStatements, loadTree, storedTree } from "./snapshot-tree-sql.ts";
import type { SiteGraphStore } from "./store.ts";
import type { SuiteContext } from "./testing-taxonomy.ts";

const person: Actor = { kind: "human", id: "user_01HZX8K3Q9CD", name: "Halil" };
const robot: Actor = { kind: "agent", id: "agent_01HZX8K3Q9YZ", name: "Newsroom Agent" };
/** The suite store's clock starts here (`describeSiteGraphStore`). */
const T0 = Date.UTC(2026, 9, 7, 20, 0, 0);
const HOUR = 3_600_000;

type Row = { bucket_hash: string; asset_id: string; sha256: string };

export function bucketBlobsSuite(ctx: SuiteContext): void {
  describe("RFC-0059 §4.2 bucket_blobs", () => {
    const sql = () => ctx.sql();

    async function setup(): Promise<Site> {
      return seedStarterSite(ctx.store(), { name: "Blobs", slug: "blobs" });
    }

    async function upload(store: SiteGraphStore, siteId: string, size: number): Promise<Asset> {
      const r = await store.ingestAsset({
        siteId,
        bytes: makePng({ width: size, height: size }),
        filename: "image",
        uploadedBy: robot,
        source: { kind: "upload" },
      });
      return r.asset;
    }

    const rows = (siteId: string) =>
      sql().all<Row>(
        "SELECT bucket_hash, asset_id, sha256 FROM bucket_blobs WHERE site_id = ? ORDER BY asset_id, bucket_hash",
        [siteId],
      );
    const unrecorded = async (siteId: string) =>
      (
        await sql().get<{ n: number }>(
          "SELECT COUNT(*) AS n FROM snapshot_buckets WHERE site_id = ? AND blobs IS NULL",
          [siteId],
        )
      )?.n;

    /** The hash of the leaf of snapshot `id` that holds node `nodeId`. */
    async function leafOf(id: string, nodeId: string): Promise<string | undefined> {
      const stored = await storedTree(sql(), id);
      if (stored?.kind !== "tree") return undefined;
      const tree = await loadTree(sql(), stored.siteId, stored.manifest);
      for (const [key, refs] of tree.leaves)
        if (refs.some((r) => r[0] === nodeId)) return tree.leafHashes.get(key);
      return undefined;
    }

    it("a snapshot records its new buckets' asset blobs in its batch; an unchanged bucket is not rewritten", async () => {
      const store = ctx.store();
      const site = await setup();
      const asset = await upload(store, site.id, 6);
      const s1 = await store.createSnapshot(site.id, { actor: person, reason: "manual" });
      expect(await unrecorded(site.id)).toBe(0);
      const leaf = await leafOf(s1.id, asset.id);
      expect(await rows(site.id)).toContainEqual({
        bucket_hash: leaf,
        asset_id: asset.id,
        sha256: asset.sha256,
      });
      const before = await rows(site.id);
      // An edit to an entry in another bucket: the asset's leaf is reused, its rows stay as they are.
      const entry = (await store.listContentEntries(site.id))[0] as ContentEntry;
      await store.updateContentEntry({ ...entry, title: "Retitled" });
      const sameLeaf = (await leafOf(s1.id, entry.id)) === leaf;
      const s2 = await store.createSnapshot(site.id, { actor: person, reason: "manual" });
      if (!sameLeaf) {
        expect(await leafOf(s2.id, asset.id)).toBe(leaf);
        expect(await rows(site.id)).toEqual(before);
      }
      expect(await unrecorded(site.id)).toBe(0);
    });

    it("release apply carries rows: a pinned asset's blob, and an unchanged asset's row from the base leaf", async () => {
      const store = ctx.store();
      const site = await setup();
      const live = await store.createSnapshot(site.id, { actor: person, reason: "publish" });
      await store.publish((await store.getSite(site.id)) as Site, live.id);
      const asset = await upload(store, site.id, 7);
      const svc = new ReleaseService({ graph: store, now: () => new Date(T0) });
      const { release } = await svc.create({
        siteId: site.id,
        set: [asset.id],
        createdBy: robot,
        when: { at: new Date(T0 + 2 * HOUR).toISOString() },
      });
      await svc.schedule(site.id, release.id, {
        expectedRev: release.rev,
        approval: {
          kind: "person",
          by: { id: person.id, name: "Halil" },
          at: new Date(T0).toISOString(),
        },
      });
      const report = await runScheduledTick({
        sql: sql(),
        blobs: ctx.blobs(),
        now: new Date(T0 + 2 * HOUR + 41_000),
        trigger: "cron",
        wake: "minute",
        budget: TICK_BUDGETS.free,
        log: () => {},
      });
      expect(report.ran).toBe(1);
      const published = (await store.getSite(site.id)) as Site;
      expect(published.publishedSnapshotId).not.toBe(live.id);
      const leaf = await leafOf(published.publishedSnapshotId as string, asset.id);
      expect(await rows(site.id)).toContainEqual({
        bucket_hash: leaf,
        asset_id: asset.id,
        sha256: asset.sha256,
      });
      expect(await unrecorded(site.id)).toBe(0);
    });

    it("release apply copies an unchanged asset's row by id, and leaves a leaf unrecorded when its base leaf is", async () => {
      const siteId = "site_bucketblobs01";
      // Two ids in the same bucket, found by their key: an asset that stays and an entry that moves.
      const key = (await idKey("asset_bb_keep")).slice(0, 2);
      let entryId = "";
      for (let i = 0; !entryId; i++)
        if ((await idKey(`entry_bb_${i}`)).slice(0, 2) === key) entryId = `entry_bb_${i}`;
      const keep: TreeRef = ["asset_bb_keep", "asset", 1, "h-keep", 10];
      const base = await buildTree([keep, [entryId, "contentEntry", 1, "h-e1", 10]], undefined);
      const baseLeaf = base.loaded.leafHashes.get(key) as string;
      await sql().batch([
        ...bucketBlobStatements(siteId, [[baseLeaf, "asset_bb_keep", "sha-keep"]]),
        ...bucketStatements(
          siteId,
          { ...base, recorded: new Set(base.writes.map((w) => w.hash)) },
          new Date(T0).toISOString(),
        ),
      ]);
      const next = await buildTree(
        [keep, [entryId, "contentEntry", 2, "h-e2", 10], ["asset_bb_new", "asset", 1, "h-new", 10]],
        base.loaded,
      );
      const pinned = {
        item: { kind: "set", nodeKind: "asset", target: { hash: "h-new" } },
        blobSha: "sha-new",
      };
      const input = { sql: sql(), siteId, built: next, base: base.loaded, items: [pinned] };
      const out = await releaseBucketBlobs(input);
      const nextLeaf = next.loaded.leafHashes.get(key) as string;
      expect(out.rows).toContainEqual([nextLeaf, "asset_bb_keep", "sha-keep"]);
      expect(out.rows.map((r) => r[2]).sort()).toEqual(["sha-keep", "sha-new"]);
      expect([...out.recorded]).toEqual(expect.arrayContaining(next.writes.map((w) => w.hash)));
      // The base leaf not recorded yet: the new leaf is left for the backfill.
      await sql().run("UPDATE snapshot_buckets SET blobs = NULL WHERE site_id = ? AND hash = ?", [
        siteId,
        baseLeaf,
      ]);
      const later = await releaseBucketBlobs(input);
      expect(later.recorded.has(nextLeaf)).toBe(false);
      expect(later.rows.map((r) => r[1])).not.toContain("asset_bb_keep");
      // A pinned asset without a blob SHA is unknown, never "no blob".
      const blind = await releaseBucketBlobs({ ...input, items: [{ item: pinned.item }] });
      expect(blind.rows.map((r) => r[1])).not.toContain("asset_bb_new");
    });

    it("the backfill fills unrecorded buckets, resumes within its budget, and records a missing body as no blob", async () => {
      const store = ctx.store();
      const site = await setup();
      const kept = await upload(store, site.id, 8);
      const gone = await upload(store, site.id, 9);
      const lost = await upload(store, site.id, 10);
      const snap = await store.createSnapshot(site.id, { actor: person, reason: "manual" });
      const expected = (await rows(site.id)).filter((r) => r.asset_id !== lost.id);
      // `gone` leaves the working copy (its body is read from the blob store); `lost` loses its body.
      await store.deleteAsset(gone);
      await store.deleteAsset(lost);
      const lostRef = snap.nodes.find((n) => n.id === lost.id);
      await ctx.blobs().delete(nodeBodyKey(site.id, lostRef?.hash ?? ""));
      await sql().run("DELETE FROM bucket_blobs WHERE site_id = ?", [site.id]);
      await sql().run("UPDATE snapshot_buckets SET blobs = NULL WHERE site_id = ?", [site.id]);
      const total = (await unrecorded(site.id)) as number;
      expect(total).toBeGreaterThan(2);
      const first = await backfillBucketBlobs(sql(), ctx.blobs(), {
        siteId: site.id,
        budget: { buckets: 2, ms: 60_000 },
      });
      expect(first).toMatchObject({ done: false, scanned: 2 });
      expect(await unrecorded(site.id)).toBe(total - first.written);
      let missing = first.missing;
      for (let run = 0; run < 50 && (await unrecorded(site.id)) !== 0; run++)
        missing += (
          await backfillBucketBlobs(sql(), ctx.blobs(), { budget: { buckets: 5, ms: 60_000 } })
        ).missing;
      expect(await unrecorded(site.id)).toBe(0);
      expect(missing).toBe(1);
      expect(await rows(site.id)).toEqual(expected);
      expect((await rows(site.id)).map((r) => r.asset_id)).toEqual(
        expect.arrayContaining([kept.id, gone.id]),
      );
      const again = await backfillBucketBlobs(sql(), ctx.blobs(), { siteId: site.id });
      expect(again).toEqual({ done: true, scanned: 0, written: 0, missing: 0 });
    });

    it("the backfill stops on its read budget and goes on from the rows it kept", async () => {
      const store = ctx.store();
      const site = await setup();
      const a = await upload(store, site.id, 11);
      const b = await upload(store, site.id, 12);
      await store.createSnapshot(site.id, { actor: person, reason: "manual" });
      const expected = await rows(site.id);
      await store.deleteAsset(a);
      await store.deleteAsset(b);
      await sql().run("DELETE FROM bucket_blobs WHERE site_id = ?", [site.id]);
      await sql().run("UPDATE snapshot_buckets SET blobs = NULL WHERE site_id = ?", [site.id]);
      for (let run = 0; run < 50 && (await unrecorded(site.id)) !== 0; run++)
        await backfillBucketBlobs(sql(), ctx.blobs(), {
          siteId: site.id,
          budget: { buckets: 100, ms: 60_000, reads: 1 },
        });
      expect(await unrecorded(site.id)).toBe(0);
      expect(await rows(site.id)).toEqual(expected);
    });

    it("a record with more bodiless refs than the read budget (here none) is still recorded", async () => {
      const store = ctx.store();
      const site = await setup();
      const assets = [];
      for (let i = 0; i < 3; i++) assets.push(await upload(store, site.id, 20 + i));
      await store.createSnapshot(site.id, { actor: person, reason: "manual" });
      for (const a of assets) await store.deleteAsset(a);
      // Their bodies are gone too: every ref needs a read and leaves no row, run after run.
      const hashes = await sql().all<{ h: string }>(
        `SELECT DISTINCT json_extract(r.value, '$[3]') AS h FROM snapshot_buckets b, json_each(b.body, '$.refs') r
WHERE b.site_id = ? AND json_extract(r.value, '$[1]') = 'asset'`,
        [site.id],
      );
      expect(hashes.length).toBe(3);
      for (const { h } of hashes) await ctx.blobs().delete(nodeBodyKey(site.id, h));
      await sql().run("DELETE FROM bucket_blobs WHERE site_id = ?", [site.id]);
      await sql().run("UPDATE snapshot_buckets SET blobs = NULL WHERE site_id = ?", [site.id]);
      for (let run = 0; run < 10 && (await unrecorded(site.id)) !== 0; run++)
        await backfillBucketBlobs(sql(), ctx.blobs(), {
          siteId: site.id,
          budget: { buckets: 100, ms: 60_000, reads: 0 },
        });
      expect(await unrecorded(site.id)).toBe(0);
      expect(await rows(site.id)).toEqual([]);
    });

    it("media GC keeps a blob named only by bucket_blobs or by an active release, and collects it once unnamed", async () => {
      const store = ctx.store();
      const site = await setup();
      const byBucket = await upload(store, site.id, 13);
      await store.createSnapshot(site.id, { actor: person, reason: "manual" });
      await store.deleteAsset(byBucket);
      // A draft release pins an asset whose node is then deleted, never snapshotted (#763).
      const byRelease = await upload(store, site.id, 14);
      const svc = new ReleaseService({ graph: store, now: () => new Date(T0) });
      const { release } = await svc.create({
        siteId: site.id,
        set: [byRelease.id],
        createdBy: robot,
      });
      expect(release.state).toBe("draft");
      await store.deleteAsset(byRelease);
      const gc = (o = {}) => store.collectMediaGarbage(site.id, { graceHours: 0, ...o });
      expect((await gc()).collected).toEqual([]);
      // Unnamed, but within the grace: kept.
      await sql().run("DELETE FROM bucket_blobs WHERE site_id = ?", [site.id]);
      expect((await store.collectMediaGarbage(site.id)).collected).toEqual([]);
      expect((await gc()).collected).toEqual([byBucket.sha256]);
      await svc.cancel(site.id, release.id, { expectedRev: release.rev, by: person });
      expect((await gc()).collected).toEqual([byRelease.sha256]);
    });

    it("media GC skips a site whose snapshots hold media it cannot see, and says why (#769)", async () => {
      const store = ctx.store();
      const site = await setup();
      const held = await upload(store, site.id, 15);
      const snap = await store.createSnapshot(site.id, { actor: person, reason: "manual" });
      await store.deleteAsset(held);
      // The bucket's rows are the only root left; drop them so each gate alone holds the blob.
      await sql().run("DELETE FROM bucket_blobs WHERE site_id = ?", [site.id]);
      const gc = () => store.collectMediaGarbage(site.id, { graceHours: 0 });
      const root = await sql().get<{ root: string }>("SELECT root FROM snapshots WHERE id = ?", [
        snap.id,
      ]);
      for (const [set, undo, reason] of [
        [
          "UPDATE snapshots SET root = NULL WHERE id = ?",
          "UPDATE snapshots SET root = ? WHERE id = ?",
          "legacy_snapshots",
        ],
        [
          "UPDATE snapshots SET root = 'invalid' WHERE id = ?",
          "UPDATE snapshots SET root = ? WHERE id = ?",
          "invalid_snapshots",
        ],
      ] as const) {
        await sql().run(set, [snap.id]);
        expect(await gc()).toEqual({ collected: [], dryRun: false, skipped: reason });
        await sql().run(undo, [root?.root ?? null, snap.id]);
      }
      await sql().run("UPDATE snapshot_buckets SET blobs = NULL WHERE site_id = ?", [site.id]);
      expect((await gc()).skipped).toBe("bucket_blobs_pending");
      await sql().run("UPDATE snapshot_buckets SET blobs = 1 WHERE site_id = ?", [site.id]);
      expect(await gc()).toEqual({ collected: [held.sha256], dryRun: false });
    });

    it("site delete removes the site's rows", async () => {
      const store = ctx.store();
      const site = await setup();
      await upload(store, site.id, 15);
      await store.createSnapshot(site.id, { actor: person, reason: "manual" });
      expect((await rows(site.id)).length).toBeGreaterThan(0);
      await deleteSiteData({ sql: sql(), blobs: ctx.blobs() }, site.id);
      expect(await rows(site.id)).toEqual([]);
    });
  });
}
