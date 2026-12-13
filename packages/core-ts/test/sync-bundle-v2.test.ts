/**
 * RFC-0059 phase 1c-3 (#690): site bundles `@2`, on better-sqlite3. Snapshot headers travel with
 * their trees and each record once; `@1` bundles still import, and carry `nodes` rebuilt from the
 * trees of header-only rows; every imported snapshot gets its tree and stores its header (#685).
 */
import type { ContentEntry, Page, SnapshotV1 } from "@cloudhal/core-contracts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import { canonicalJson } from "../src/hash.ts";
import { SiteGraphStore, seedStarterSite } from "../src/index.ts";
import { headNodeBody } from "../src/node-bodies.ts";
import type { TreeRef } from "../src/snapshot-tree.ts";
import {
  bundleRecords,
  exportSite,
  importSite,
  manifestOf,
  SITE_BUNDLE_FORMAT_V2,
  type SiteBundleV2,
  type StoragePair,
  treeFromRecords,
  treeRecordHashes,
} from "../src/sync.ts";
import { asUntreedRows } from "./legacy-rows.ts";

const agent = { kind: "agent" as const, id: "agt_bundle0001", name: "bundles" };

async function pair() {
  const sql = await BetterSqlite3Driver.open(":memory:");
  const blobs = new MemoryBlobStore();
  const store = new SiteGraphStore({ sql, blobs });
  await store.init();
  return { sql, blobs, store };
}

/** A site with `edits` snapshots, each changing an entry and a page. */
async function history(edits = 4) {
  const src = await pair();
  const site = await seedStarterSite(src.store, { name: "Bundles", slug: "bundles" });
  let entry = (await src.store.listContentEntries(site.id))[0] as ContentEntry;
  let page = (await src.store.listPages(site.id))[0] as Page;
  const snaps: SnapshotV1[] = [];
  for (let i = 0; i < edits; i++) {
    entry = await src.store.updateContentEntry({ ...entry, title: `Edit ${i}` });
    page = await src.store.updatePage({ ...page, title: `Page ${i}` });
    snaps.push(
      (await src.store.createSnapshot(site.id, {
        actor: agent,
        reason: "agentMutation",
      })) as SnapshotV1,
    );
  }
  return { src, site, snaps };
}

type Row = Record<string, unknown>;
const snapshotRows = (s: StoragePair, siteId: string) =>
  s.sql.all<Row>(
    "SELECT id, site_id, parent_id, site_rev, body, created_at, root, tree, node_count, body_bytes FROM snapshots WHERE site_id = ? ORDER BY created_at, id",
    [siteId],
  );
const bucketRows = (s: StoragePair, siteId: string) =>
  s.sql.all<Row>(
    "SELECT hash, body, refs, bytes FROM snapshot_buckets WHERE site_id = ? ORDER BY hash",
    [siteId],
  );

/**
 * Every imported row has a tree whose refs are the source snapshot's `nodes`, sized by the stored
 * bodies, and stores its header only (#685).
 */
async function expectTreesMatchBodies(
  dst: Awaited<ReturnType<typeof pair>>,
  siteId: string,
  src: Awaited<ReturnType<typeof pair>>,
) {
  const rows = await snapshotRows(dst, siteId);
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) {
    expect(typeof row.root).toBe("string");
    expect(row.root).not.toBe("invalid");
    const body = JSON.parse(row.body as string) as SnapshotV1;
    expect(body.schemaVersion).toBe(1);
    expect(body.nodes).toBeUndefined();
    const nodes = (await src.store.getSnapshot(row.id as string))?.nodes;
    const tree = (await dst.store.snapshotRefs.treeRefs(row.id as string)) as TreeRef[];
    expect(tree.map(([id, kind, rev, hash]) => ({ id, kind, rev, hash }))).toEqual(nodes);
    for (const r of tree) expect(r[4]).toBe((await headNodeBody(dst.blobs, siteId, r[3]))?.size);
  }
}

describe("site bundles @2", () => {
  it("imports an @1 bundle with a tree for every snapshot and the header in the body", async () => {
    const { src, site, snaps } = await history();
    const bundle = await exportSite(src, site.id);
    expect(bundle.format).toBe("cloudhal.site-bundle@1");
    // The source rows store headers only; `@1` carries each as its whole v1 body (#685).
    expect(
      bundle.snapshots.map((r) => JSON.parse(r.body) as SnapshotV1).slice(-snaps.length),
    ).toEqual(snaps);
    for (const row of bundle.snapshots)
      expect(Object.keys(row).sort()).toEqual([
        "body",
        "created_at",
        "id",
        "parent_id",
        "site_id",
        "site_rev",
      ]);
    const dst = await pair();
    const result = await importSite(dst, bundle);
    expect(result.snapshots).toBe(snaps.length);
    await expectTreesMatchBodies(dst, site.id, src);
    // Built on import, not left to the backfill: the target's trees equal the source's.
    expect((await snapshotRows(dst, site.id)).map((r) => r.root)).toEqual(
      (await snapshotRows(src, site.id)).map((r) => r.root),
    );
    expect(await bucketRows(dst, site.id)).toEqual(await bucketRows(src, site.id));
  });

  it("exports headers and trees, and imports them as identical rows and records", async () => {
    const { src, site, snaps } = await history();
    const bundle = await exportSite(src, site.id, { format: SITE_BUNDLE_FORMAT_V2 });
    expect(bundle.format).toBe("cloudhal.site-bundle@2");
    for (const row of bundle.snapshots) {
      const header = JSON.parse(row.body) as Record<string, unknown>;
      expect(header.schemaVersion).toBe(2);
      expect(header.nodes).toBeUndefined();
      expect(header.refs).toEqual({
        format: "tree/1",
        root: row.root,
        count: row.node_count,
        bytes: row.body_bytes,
      });
      expect(row.body).toBe(canonicalJson(header));
    }
    const dst = await pair();
    const result = await importSite(dst, JSON.parse(JSON.stringify(bundle)) as SiteBundleV2);
    expect(result.snapshots).toBe(snaps.length);
    expect(await snapshotRows(dst, site.id)).toEqual(await snapshotRows(src, site.id));
    expect(await bucketRows(dst, site.id)).toEqual(await bucketRows(src, site.id));
    await expectTreesMatchBodies(dst, site.id, src);
    // Again: nothing to add.
    expect((await importSite(dst, bundle)).snapshots).toBe(0);
  });

  it("carries each record once, however many snapshots reach it", async () => {
    const { src, site } = await history(6);
    const bundle = await exportSite(src, site.id, { format: SITE_BUNDLE_FORMAT_V2 });
    const source = bundleRecords(bundle.buckets);
    const reached = bundle.snapshots.map((row) =>
      treeRecordHashes(treeFromRecords(manifestOf(row.tree as string), source)),
    );
    const distinct = new Set(reached.flat());
    expect(Object.keys(bundle.buckets).sort()).toEqual([...distinct].sort());
    expect(distinct.size).toBeLessThan(reached.reduce((n, r) => n + r.length, 0));
  });

  it("builds a tree for a row the backfill has not reached", async () => {
    const { src, site, snaps } = await history();
    const roots = await snapshotRows(src, site.id);
    const [oldest, second] = snaps as [SnapshotV1, SnapshotV1];
    await asUntreedRows(src.store, src.sql, [oldest.id, second.id]);
    const bundle = await exportSite(src, site.id, { format: SITE_BUNDLE_FORMAT_V2 });
    expect(bundle.snapshots.map((r) => r.root)).toEqual(roots.map((r) => r.root));
    expect(bundle.snapshots.map((r) => r.tree)).toEqual(roots.map((r) => r.tree));
    const header = JSON.parse(bundle.snapshots[0]?.body as string) as Record<string, unknown>;
    expect(header.schemaVersion).toBe(2);
    const dst = await pair();
    await importSite(dst, bundle);
    await expectTreesMatchBodies(dst, site.id, src);
  });

  it("keeps a row the backfill could not build as v1, and the import builds its tree", async () => {
    const { src, site, snaps } = await history();
    const bad = snaps[1] as SnapshotV1;
    await asUntreedRows(src.store, src.sql, [bad.id]);
    await src.sql.run("UPDATE snapshots SET root = 'invalid' WHERE id = ?", [bad.id]);
    const bundle = await exportSite(src, site.id, { format: SITE_BUNDLE_FORMAT_V2 });
    const row = bundle.snapshots.find((r) => r.id === bad.id);
    expect(row).toMatchObject({ root: null, tree: null, node_count: null, body_bytes: null });
    expect((JSON.parse(row?.body as string) as SnapshotV1).nodes).toEqual(bad.nodes);
    const dst = await pair();
    await importSite(dst, bundle);
    await expectTreesMatchBodies(dst, site.id, src);
  });

  it("refuses a bundle whose records or headers do not match their trees, writing nothing", async () => {
    const { src, site } = await history(2);
    const bundle = await exportSite(src, site.id, { format: SITE_BUNDLE_FORMAT_V2 });
    const [hash] = Object.keys(bundle.buckets) as [string];
    const first = bundle.snapshots[0] as SiteBundleV2["snapshots"][number];
    const header = JSON.parse(first.body) as { refs: { count: number } };
    const cases: [SiteBundleV2, string][] = [
      [
        { ...bundle, buckets: { ...bundle.buckets, [hash]: '{"refs":[],"v":1}' } },
        `snapshot tree record ${hash} does not match its content`,
      ],
      [
        { ...bundle, buckets: Object.fromEntries(Object.entries(bundle.buckets).slice(1)) },
        `snapshot tree record ${hash} is missing`,
      ],
      [
        { ...bundle, snapshots: [{ ...first, tree: `${first.tree} ` }] },
        `snapshot ${first.id}: its tree does not match its root`,
      ],
      [
        {
          ...bundle,
          snapshots: [
            {
              ...first,
              body: canonicalJson({ ...header, refs: { ...header.refs, count: 1 } }),
            },
          ],
        },
        `snapshot ${first.id}: its header counts other refs than its tree holds`,
      ],
    ];
    const dst = await pair();
    for (const [crafted, message] of cases) {
      await expect(importSite(dst, crafted)).rejects.toThrow(message);
      expect(await snapshotRows(dst, site.id)).toEqual([]);
    }
  });
});
