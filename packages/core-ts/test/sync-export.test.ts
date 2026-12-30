/**
 * RFC-0063 phase 2 (#979): `exportSite` no longer holds every snapshot's refs, and answers the
 * bundle it answered before (`export-oracle.ts`), in both formats, on SQLite and Miniflare D1.
 */
import type { Asset, ContentEntry, Page, Site } from "@cloudhal/core-contracts";
import type { BlobStore, SqlDriver } from "@cloudhal/storage";
import { createTableReset, onMiniflare } from "@cloudhal/storage/testing";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { canonicalJson, nodeHash } from "../src/hash.ts";
import { nodeBodyKey } from "../src/node-bodies.ts";
import { seedStarterSite } from "../src/seed.ts";
import { SiteGraphStore } from "../src/store.ts";
import { exportSite, SITE_BUNDLE_FORMATS } from "../src/sync.ts";
import { readSnapshotRows, storedTrees } from "../src/sync-export-trees.ts";
import type { StoreFactory } from "../src/testing.ts";
import { exportSiteBefore } from "./export-oracle.ts";
import { asUntreedRows, withInlineNodes } from "./legacy-rows.ts";
import { D1_LABEL, d1Backend, SQLITE_LABEL, sqliteBackend } from "./store-backends.ts";

const actor = { kind: "agent" as const, id: "agt_export00001", name: "exports" };
const shaOf = (c: string) => c.repeat(64);

function exportSuite(label: string, factory: StoreFactory): void {
  describe(`exportSite without every snapshot's refs (#979): ${label}`, () => {
    let sql: SqlDriver;
    let blobs: BlobStore;
    let store: SiteGraphStore;
    const reset = createTableReset();

    beforeEach(async () => {
      ({ sql, blobs } = await factory.create());
      store = new SiteGraphStore({ sql, blobs });
      await reset(sql, () => store.init());
    });
    afterAll(() => factory.dispose?.());

    const same = async (siteId: string) => {
      for (const format of SITE_BUNDLE_FORMATS)
        for (const skipBlobs of [undefined, async (hash: string) => hash < "8"]) {
          const options = { format, ...(skipBlobs ? { skipBlobs } : {}) };
          const want = await exportSiteBefore({ sql, blobs }, siteId, options);
          const got = await exportSite({ sql, blobs }, siteId, options);
          // Text, so the order of keys and rows counts too.
          expect(JSON.stringify(got) === JSON.stringify(want), format).toBe(true);
          expect(got).toEqual(want);
        }
    };

    /** A site with `edits` snapshots; every second one also renames the image asset. */
    async function history(edits: number) {
      const site = await seedStarterSite(store, { name: "Export", slug: "export" });
      let entry = (await store.listContentEntries(site.id))[0] as ContentEntry;
      let page = (await store.listPages(site.id))[0] as Page;
      const ids: string[] = [];
      for (let i = 0; i < edits; i++) {
        entry = await store.updateContentEntry({ ...entry, title: `Edit ${i}` });
        page = await store.updatePage({ ...page, title: `Page ${i}` });
        if (i % 2) await assetRow(site.id, i);
        ids.push((await store.createSnapshot(site.id, { actor, reason: "agentMutation" })).id);
      }
      return { site, ids };
    }

    /** One asset node by hand: its content is the same in every version, its media type is not. */
    async function assetRow(siteId: string, rev: number): Promise<void> {
      const at = "2026-12-30T00:00:00.000Z";
      const asset = {
        id: "asset_export0000001",
        schemaVersion: 1,
        siteId,
        rev,
        kind: "image",
        sha256: shaOf("a"),
        bytes: 1000 + rev,
        mediaType: rev % 4 === 1 ? "image/png" : "image/webp",
        storage: { kind: "blob" },
        createdAt: at,
        updatedAt: at,
      } as unknown as Asset;
      const [body, hash] = [canonicalJson(asset), await nodeHash(asset)];
      await blobs.put(nodeBodyKey(siteId, hash), new TextEncoder().encode(body));
      await sql.batch([
        { sql: "DELETE FROM nodes WHERE id = ?", params: [asset.id] },
        {
          sql: "INSERT INTO nodes (id, site_id, kind, key, rev, hash, body, created_at, updated_at) VALUES (?, ?, 'asset', ?, ?, ?, ?, ?, ?)",
          params: [asset.id, siteId, asset.sha256, rev, hash, body, at, at],
        },
        {
          sql: "INSERT OR IGNORE INTO site_dirty (site_id, node_id) VALUES (?, ?)",
          params: [siteId, asset.id],
        },
      ]);
    }

    it("the same bundle with stored trees, inline nodes, no tree, and a tree that is not whole", async () => {
      const { site, ids } = await history(8);
      const bundle = await exportSite({ sql, blobs }, site.id);
      expect(bundle.media).toEqual([{ sha256: shaOf("a"), bytes: 1007, mediaType: "image/webp" }]);
      await same(site.id);
      await withInlineNodes(store, sql, ids.slice(0, 2));
      await same(site.id);
      await asUntreedRows(store, sql, ids.slice(2, 5));
      await same(site.id);
      await sql.run(
        "UPDATE snapshots SET root = 'invalid', tree = NULL, node_count = NULL, body_bytes = NULL WHERE id = ?",
        [ids[2] ?? null],
      );
      await same(site.id);
      // A record gone from the store: the row with inline nodes gets a new tree.
      const own = await sql.get<{ hash: string }>(
        `SELECT json_extract(e.value, '$[1]') AS hash FROM snapshots s, json_each(s.tree, '$.buckets') e
  WHERE s.id = ? AND NOT EXISTS (SELECT 1 FROM snapshots o, json_each(o.tree, '$.buckets') f
    WHERE o.id <> s.id AND json_extract(f.value, '$[1]') = json_extract(e.value, '$[1]')) LIMIT 1`,
        [ids[1] ?? null],
      );
      expect(own?.hash).toBeDefined();
      await sql.run("DELETE FROM snapshot_buckets WHERE hash = ?", [own?.hash ?? null]);
      await same(site.id);
      expect(
        (
          await exportSite({ sql, blobs }, site.id, { format: "cloudhal.site-bundle@2" })
        ).snapshots.filter((s) => s.tree === null).length,
      ).toBe(1);
    });

    it("the same bundle with folded snapshots and a takedown", async () => {
      const { site, ids } = await history(6);
      await store.publish((await store.getSite(site.id)) as Site, ids[5] as string);
      await sql.run(
        "UPDATE snapshots SET body = json_set(body, '$.squashedInto', ?) WHERE id IN (?, ?)",
        [ids[4] ?? null, ids[2] ?? null, ids[3] ?? null],
      );
      await same(site.id);
      const at = "2026-12-30T00:00:00.000Z";
      await sql.run(
        `INSERT INTO media_blobs (site_id, sha256, bytes, media_type, state, purge_reason, purge_legal, purged_by, purged_at, created_at, updated_at)
VALUES (?, ?, 1, 'image/png', 'purged', 'why', 1, 'human:x', ?, ?, ?)`,
        [site.id, shaOf("a"), at, at, at],
      );
      await same(site.id);
      const bundle = await exportSite({ sql, blobs }, site.id);
      expect(bundle.media).toBeUndefined();
      expect(bundle.snapshots).toHaveLength(4);
    });

    it("rows of one history share the refs of the records they share", async () => {
      const { site } = await history(6);
      const rows = await readSnapshotRows(sql, site.id);
      const stored = await storedTrees(sql, site.id, rows);
      const objects = new Set<unknown>();
      let refs = 0;
      for (const row of rows)
        for (const leaf of stored.treeOf(row)?.leaves.values() ?? []) {
          refs += leaf.length;
          for (const r of leaf) objects.add(r);
        }
      expect(refs).toBe(rows.reduce((n, r) => n + (r.node_count ?? 0), 0));
      const distinct = await sql.get<{ n: number }>(
        "SELECT sum(refs) AS n FROM snapshot_buckets WHERE site_id = ? AND body LIKE '%refs%'",
        [site.id],
      );
      expect(objects.size).toBeLessThanOrEqual(distinct?.n ?? 0);
      expect(objects.size).toBeLessThan(refs / 2);
    });
  });
}

exportSuite(SQLITE_LABEL, sqliteBackend(false));
onMiniflare(D1_LABEL, () => exportSuite(D1_LABEL, d1Backend()));
