/**
 * #644 (#638 0.4): every snapshot records what it added, changed and removed per node in
 * `node_history`, in its own batch; one node's log and the removal times are indexed reads.
 * Run on better-sqlite3 and Miniflare D1 (`json_each` and the batch go through D1's binding).
 */
import type { ContentEntry, NodeRef, SnapshotV1 } from "@cloudhal/core-contracts";
import { MemoryBlobStore, type SqlDriver } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { createMiniflareD1, onMiniflare } from "@cloudhal/storage/testing";
import { afterAll, describe, expect, it } from "vitest";
import {
  deleteSiteData,
  historyEntry,
  nodeHistory,
  nodeHistoryStatements,
  removedAt,
  SiteGraphStore,
  seedStarterSite,
} from "../src/index.ts";

const agent = { kind: "agent" as const, id: "agt_history0001", name: "writer" };

function historySuite(name: string, open: () => Promise<SqlDriver>) {
  describe(`node_history (${name})`, () => {
    async function setup() {
      const sql = await open();
      const store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
      await store.init();
      const site = await seedStarterSite(store, { name: "History", slug: "history" });
      const entry = (await store.listContentEntries(site.id))[0] as ContentEntry;
      return { sql, store, site, entry };
    }
    const snap = (store: SiteGraphStore, siteId: string) =>
      store.createSnapshot(siteId, { actor: agent, reason: "agentMutation", label: "t" });

    it("records adds, changes and removals per node, newest first, in pages", async () => {
      const { sql, store, site, entry } = await setup();
      const first = await snap(store, site.id);
      const rows = await sql.get<{ n: number }>(
        "SELECT count(*) AS n FROM node_history WHERE snapshot_id = ? AND change = 'added'",
        [first.id],
      );
      expect(rows?.n).toBe(first.nodes.length);

      const edited = await store.updateContentEntry({ ...entry, title: "Edited once" });
      const second = await snap(store, site.id);
      await store.updateContentEntry({ ...edited, title: "Edited twice" });
      const third = await snap(store, site.id);
      // Nothing changed: no rows.
      const quiet = await snap(store, site.id);
      expect(nodeHistoryStatements(quiet, { added: [], changed: [], removed: [] })).toEqual([]);

      const log = await nodeHistory(sql, site.id, entry.id);
      expect(log.entries.map((e) => [e.snapshotId, e.change])).toEqual([
        [third.id, "changed"],
        [second.id, "changed"],
        [first.id, "added"],
      ]);
      expect(log.entries[0]).toMatchObject({
        kind: "contentEntry",
        reason: "agentMutation",
        actor: agent,
        hash: third.nodes.find((n) => n.id === entry.id)?.hash,
      });
      expect(log.cursor).toBeUndefined();

      const page1 = await nodeHistory(sql, site.id, entry.id, { limit: 2 });
      expect(page1.entries.map((e) => e.snapshotId)).toEqual([third.id, second.id]);
      const page2 = await nodeHistory(sql, site.id, entry.id, { limit: 2, cursor: page1.cursor });
      expect(page2.entries.map((e) => e.snapshotId)).toEqual([first.id]);
      expect(page2.cursor).toBeUndefined();
    });

    it("says when a node was removed, only while its latest row is the removal", async () => {
      const { sql, store, site, entry } = await setup();
      const pages = await store.listPages(site.id);
      const kept = pages[0];
      if (!kept) throw new Error("seed has no page");
      await snap(store, site.id);
      await store.deleteContentEntry(entry);
      const gone = await snap(store, site.id);
      await store.updatePage({ ...kept, title: "Still here" });
      await snap(store, site.id);
      const times = await removedAt(sql, site.id, [entry.id, kept.id, "ent_neverthere01"]);
      expect([...times]).toEqual([[entry.id, gone.createdAt]]);
      const log = await nodeHistory(sql, site.id, entry.id);
      expect(log.entries[0]).toMatchObject({ change: "removed", snapshotId: gone.id });
    });

    it("finds the version a hash names, never a removal (RFC-0059 §1.6)", async () => {
      const { sql, store, site, entry } = await setup();
      const first = await snap(store, site.id);
      await store.updateContentEntry({ ...entry, title: "Edited" });
      const second = await snap(store, site.id);
      const hashIn = (s: SnapshotV1) => s.nodes.find((n) => n.id === entry.id)?.hash as string;
      expect(await historyEntry(sql, site.id, entry.id, hashIn(first))).toMatchObject({
        snapshotId: first.id,
        change: "added",
        kind: "contentEntry",
        rev: entry.rev,
      });
      expect(await historyEntry(sql, site.id, entry.id, hashIn(second))).toMatchObject({
        snapshotId: second.id,
        change: "changed",
      });
      expect(await historyEntry(sql, site.id, entry.id, "f".repeat(64))).toBeUndefined();
      expect(await historyEntry(sql, "site_other000001", entry.id, hashIn(first))).toBeUndefined();
      // A removal names the hash the node had, but there is nothing to restore from it alone.
      const current = (await store.getContentEntry(entry.id)) as ContentEntry;
      await store.deleteContentEntry(current);
      const gone = await snap(store, site.id);
      expect((await historyEntry(sql, site.id, entry.id, hashIn(second)))?.snapshotId).toBe(
        second.id,
      );
      expect(gone.nodes.some((n) => n.id === entry.id)).toBe(false);
    });

    it("splits a large diff into statements that each stay small", async () => {
      const { sql, site } = await setup();
      const refs: NodeRef[] = Array.from({ length: 9000 }, (_, i) => ({
        id: `ent_bulk${String(i).padStart(8, "0")}`,
        kind: "contentEntry",
        rev: 1,
        hash: "a".repeat(64),
      }));
      const snapshot = {
        id: "snap_bulkhistory01",
        siteId: site.id,
        reason: "manual",
        actor: agent,
        createdAt: "2026-12-09T12:00:00.000Z",
      } as SnapshotV1;
      const statements = nodeHistoryStatements(snapshot, { added: refs, changed: [], removed: [] });
      expect(statements.length).toBeGreaterThan(1);
      for (const s of statements) {
        expect(s.params?.length).toBe(6);
        expect(String(s.params?.[5]).length).toBeLessThanOrEqual(512 * 1024);
      }
      await sql.batch(statements);
      const n = await sql.get<{ n: number }>(
        "SELECT count(*) AS n FROM node_history WHERE snapshot_id = ?",
        [snapshot.id],
      );
      expect(n?.n).toBe(9000);
    });

    it("goes with the site when the site is deleted", async () => {
      const { sql, store, site } = await setup();
      await snap(store, site.id);
      await deleteSiteData({ sql, blobs: store.blobs }, site.id);
      const n = await sql.get<{ n: number }>(
        "SELECT count(*) AS n FROM node_history WHERE site_id = ?",
        [site.id],
      );
      expect(n?.n).toBe(0);
    });
  });
}

historySuite("better-sqlite3", () => BetterSqlite3Driver.open(":memory:"));

onMiniflare("Cloudflare D1 (Miniflare)", () => {
  let d1: Awaited<ReturnType<typeof createMiniflareD1>> | undefined;
  historySuite("Cloudflare D1 (Miniflare)", async () => {
    await d1?.dispose();
    d1 = await createMiniflareD1();
    return new D1Driver(d1.db);
  });
  afterAll(async () => {
    await d1?.dispose();
  });
});
