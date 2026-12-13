/**
 * RFC-0059 phase 1b-2 (#684): the tree backfill and import trees, on better-sqlite3 and Miniflare D1.
 *
 * Rows written before trees are simulated by clearing the tree columns and the bucket records. The
 * backfill works newest first within its budget: rows, statements, and blob `head` calls. Sizes
 * learned before a budget stop are kept for the next run. Once the latest row is done, writes add
 * trees again. A row without a node list is set aside. An import builds the added snapshots' trees
 * and records their node history. 1b-3 (#685): a converted row keeps its header only, and rows that
 * have a tree but still carry `nodes` are stripped within the row budget; then the site's format is
 * `tree/1`.
 */
import type { ContentEntry, Page, SnapshotV1 } from "@cloudhal/core-contracts";
import { MemoryBlobStore, type SqlDriver } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { createMiniflareD1, onMiniflare } from "@cloudhal/storage/testing";
import { afterAll, describe, expect, it } from "vitest";
import {
  backfillSnapshotTrees,
  SiteGraphStore,
  seedStarterSite,
  snapshotFormat,
} from "../src/index.ts";
import { headNodeBody } from "../src/node-bodies.ts";
import type { TreeRef } from "../src/snapshot-tree.ts";
import { copySite } from "../src/sync.ts";
import { asUntreedRows, hasInlineNodes, withInlineNodes } from "./legacy-rows.ts";

const agent = { kind: "agent" as const, id: "agt_backfill001", name: "backfill" };

function backfillSuite(name: string, open: () => Promise<SqlDriver>) {
  describe(`snapshot tree backfill (${name})`, () => {
    async function setup(edits = 5) {
      const sql = await open();
      const blobs = new MemoryBlobStore();
      const store = new SiteGraphStore({ sql, blobs });
      await store.init();
      const site = await seedStarterSite(store, { name: "Backfill", slug: "backfill" });
      const entry = (await store.listContentEntries(site.id))[0] as ContentEntry;
      const page = (await store.listPages(site.id))[0] as Page;
      const snaps: SnapshotV1[] = [];
      let current = entry;
      let second = page;
      // An entry and a page per edit, so an older row misses two sizes at once.
      for (let i = 0; i < edits; i++) {
        current = await store.updateContentEntry({ ...current, title: `Edit ${i}` });
        second = await store.updatePage({ ...second, title: `Page edit ${i}` });
        snaps.push(await store.createSnapshot(site.id, { actor: agent, reason: "agentMutation" }));
      }
      // As if every row was written before trees.
      await asUntreedRows(store, sql);
      await sql.run("DELETE FROM snapshot_buckets");
      return { sql, blobs, store, site, entry, snaps };
    }

    const untreed = async (sql: SqlDriver, siteId: string) =>
      (
        await sql.all<{ id: string }>(
          "SELECT id FROM snapshots WHERE site_id = ? AND root IS NULL ORDER BY created_at DESC, rowid DESC",
          [siteId],
        )
      ).map((r) => r.id);

    async function expectTreesMatch(store: SiteGraphStore, blobs: MemoryBlobStore, id: string) {
      const snap = (await store.getSnapshot(id)) as SnapshotV1;
      const tree = (await store.snapshotRefs.treeRefs(id)) as TreeRef[];
      expect(tree.map(([i, kind, rev, hash]) => ({ id: i, kind, rev, hash }))).toEqual(snap.nodes);
      for (const r of tree) expect(r[4]).toBe((await headNodeBody(blobs, snap.siteId, r[3]))?.size);
    }

    it("converts newest first within the row budget, then resumes until done", async () => {
      const { sql, blobs, store, site } = await setup();
      const pending = await untreed(sql, site.id);
      expect(pending.length).toBe(5);
      const first = await backfillSnapshotTrees(sql, blobs, {
        budget: { rows: 2, ms: 60_000 },
      });
      expect(first.sites).toEqual([{ siteId: site.id, rows: 2, stripped: 0, done: false }]);
      expect(await snapshotFormat(sql, site.id)).toBeUndefined();
      expect(first.exhausted).toBe(true);
      expect(await untreed(sql, site.id)).toEqual(pending.slice(2));
      for (let i = 0; i < 20 && (await untreed(sql, site.id)).length > 0; i++)
        await backfillSnapshotTrees(sql, blobs, { budget: { rows: 2, ms: 60_000 } });
      expect(await untreed(sql, site.id)).toEqual([]);
      for (const id of pending) {
        await expectTreesMatch(store, blobs, id);
        expect(await hasInlineNodes(sql, id)).toBe(false); // #685: the header only
      }
      expect(await snapshotFormat(sql, site.id)).toBe("tree/1");
      const again = await backfillSnapshotTrees(sql, blobs);
      expect(again).toEqual({ sites: [], exhausted: false, invalid: 0, stripped: 0 });
    });

    it("strips nodes from rows that have a tree, within the row budget (#685)", async () => {
      const { sql, blobs, store, site, snaps } = await setup();
      // Undo the setup's untreeing: every row gets its tree back, then `nodes` as 0.14–0.16 wrote.
      await backfillSnapshotTrees(sql, blobs);
      await withInlineNodes(store, sql);
      const ids = snaps.map((s) => s.id);
      expect(await snapshotFormat(sql, site.id)).toBeUndefined();
      const first = await backfillSnapshotTrees(sql, blobs, { budget: { rows: 2, ms: 60_000 } });
      expect(first.sites).toEqual([{ siteId: site.id, rows: 0, stripped: 2, done: false }]);
      expect(first.stripped).toBe(2);
      const inline = async () => {
        let n = 0;
        for (const id of ids) if (await hasInlineNodes(sql, id)) n++;
        return n;
      };
      expect(await inline()).toBe(ids.length - 2);
      const rest = await backfillSnapshotTrees(sql, blobs);
      expect(rest.stripped).toBeGreaterThanOrEqual(ids.length - 2);
      expect(rest.sites.every((s) => s.done)).toBe(true);
      expect(await inline()).toBe(0);
      for (const s of snaps) expect(await store.getSnapshot(s.id)).toEqual(s);
      expect(await snapshotFormat(sql, site.id)).toBe("tree/1");
      expect(await backfillSnapshotTrees(sql, blobs)).toEqual({
        sites: [],
        exhausted: false,
        invalid: 0,
        stripped: 0,
      });
    });

    it("keeps sizes learned before a head budget stop, and writes trees once the latest has one", async () => {
      const { sql, blobs, store, site, entry } = await setup();
      // Old versions of the entry are not in the working copy, so their sizes need a head each.
      let runs = 0;
      let cached = 0;
      while ((await untreed(sql, site.id)).length > 0 && runs < 50) {
        await backfillSnapshotTrees(sql, blobs, { budget: { rows: 100, ms: 60_000, heads: 1 } });
        const n = await sql.get<{ n: number }>(
          "SELECT COUNT(*) AS n FROM snapshot_hash_bytes WHERE site_id = ?",
          [site.id],
        );
        cached = Math.max(cached, n?.n ?? 0);
        runs++;
      }
      expect(await untreed(sql, site.id)).toEqual([]);
      expect(cached).toBeGreaterThan(0);
      const left = await sql.get<{ n: number }>("SELECT COUNT(*) AS n FROM snapshot_hash_bytes");
      expect(left?.n).toBe(0);
      const current = (await store.getContentEntry(entry.id)) as ContentEntry;
      await store.updateContentEntry({ ...current, title: "After the backfill" });
      const next = await store.createSnapshot(site.id, { actor: agent, reason: "agentMutation" });
      expect(await store.snapshotRefs.treeRefs(next.id)).not.toBe("legacy");
      await expectTreesMatch(store, blobs, next.id);
    });

    it("sets aside a row without a node list", async () => {
      const { sql, blobs, store, site, snaps } = await setup(1);
      const bad = snaps[0] as SnapshotV1;
      await sql.run("UPDATE snapshots SET body = ? WHERE id = ?", ['{"broken":true}', bad.id]);
      const r = await backfillSnapshotTrees(sql, blobs);
      expect(r.invalid).toBe(1);
      expect(await untreed(sql, site.id)).toEqual([]);
      expect(await store.snapshotRefs.treeRefs(bad.id)).toBe("legacy");
      expect(await snapshotFormat(sql, site.id)).toBeUndefined();
    });
  });
}

backfillSuite("better-sqlite3", () => BetterSqlite3Driver.open(":memory:"));

onMiniflare("Cloudflare D1 (Miniflare)", () => {
  let d1: Awaited<ReturnType<typeof createMiniflareD1>> | undefined;
  backfillSuite("Cloudflare D1 (Miniflare)", async () => {
    await d1?.dispose();
    d1 = await createMiniflareD1();
    return new D1Driver(d1.db);
  });
  afterAll(async () => {
    await d1?.dispose();
  });
});

describe("import trees and node history", () => {
  it("builds the added snapshots' trees and records their history", async () => {
    const open = async () => {
      const sql = await BetterSqlite3Driver.open(":memory:");
      const blobs = new MemoryBlobStore();
      const store = new SiteGraphStore({ sql, blobs });
      await store.init();
      return { sql, blobs, store };
    };
    const src = await open();
    const dst = await open();
    const site = await seedStarterSite(src.store, { name: "Import", slug: "import" });
    const entry = (await src.store.listContentEntries(site.id))[0] as ContentEntry;
    const a = await src.store.createSnapshot(site.id, { actor: agent, reason: "agentMutation" });
    await src.store.updateContentEntry({ ...entry, title: "Changed before export" });
    const b = await src.store.createSnapshot(site.id, { actor: agent, reason: "agentMutation" });
    await copySite(src, dst, site.id);
    for (const id of [a.id, b.id]) {
      const snap = (await dst.store.getSnapshot(id)) as SnapshotV1;
      const tree = (await dst.store.snapshotRefs.treeRefs(id)) as TreeRef[];
      expect(tree.map(([i, kind, rev, hash]) => ({ id: i, kind, rev, hash }))).toEqual(snap.nodes);
      expect(snap).toEqual(id === a.id ? a : b);
      expect(await hasInlineNodes(dst.sql, id)).toBe(false); // #685: imported rows store headers
    }
    const history = await dst.sql.all<{ node_id: string; change: string }>(
      "SELECT node_id, change FROM node_history WHERE snapshot_id = ?",
      [b.id],
    );
    expect(history).toEqual([{ node_id: entry.id, change: "changed" }]);
  });
});
