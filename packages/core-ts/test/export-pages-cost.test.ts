/**
 * RFC-0063 "Phases" (#979): what one request of a paged export costs does not grow with the site.
 * A counting store reads two sites, one twice the other, with small page limits: the same calls,
 * and bytes that the limits bound.
 */
import type { Page } from "@cloudhal/core-contracts";
import { onMiniflare } from "@cloudhal/storage/testing";
import { afterAll, describe, expect, it } from "vitest";
import {
  type BundleLimits,
  bundleOverLimit,
  CLOUDFLARE_LIMITS,
  PAGE_LIMITS,
  type PageLimits,
} from "../src/export-pages/index.ts";
import { seedStarterSite } from "../src/seed.ts";
import { SiteGraphStore } from "../src/store.ts";
import { exportSite, importSite } from "../src/sync.ts";
import type { StoreFactory } from "../src/testing.ts";
import {
  localStore,
  measuredPages,
  type PageCall,
  pull,
  type RequestCost,
  redirectRow,
} from "./export-pages-kit.ts";
import { D1_LABEL, d1Backend, SQLITE_LABEL, sqliteBackend } from "./store-backends.ts";

const actor = { kind: "agent" as const, id: "agt_cost00000001", name: "cost" };
const LIMITS: PageLimits = { bytes: 12_000, rows: 20, refs: 200 };
/** Enough nodes that a tree has all its 256 buckets: a snapshot's row then grows no more. */
const SIZES = [
  { nodes: 1_500, snapshots: 5 },
  { nodes: 3_000, snapshots: 10 },
] as const;

/** `objects.ts` reads this many bodies at once: a whole group may be past the page's end. */
const AT_ONCE = 6;

type Seen = { max: Record<PageCall, RequestCost>; requests: number; body: number };

function costSuite(label: string, factory: StoreFactory): void {
  describe(`what a page costs (#979): ${label}`, () => {
    afterAll(() => factory.dispose?.());

    it("the same maximum per request at two site sizes", { timeout: 240_000 }, async () => {
      const { sql, blobs } = await factory.create();
      const store = new SiteGraphStore({ sql, blobs });
      await store.init();
      const seen: Seen[] = [];
      for (const size of SIZES) {
        const slug = `cost-${size.nodes}`;
        const site = await seedStarterSite(store, { name: "Cost", slug });
        const bundle = await exportSite({ sql, blobs }, site.id);
        for (let i = 0; i < size.nodes; i++)
          bundle.nodes.push(
            await redirectRow(site.id, i + size.nodes * 10, { pad: i % 7 === 0 ? 900 : 100 }),
          );
        await importSite({ sql, blobs }, bundle, { mode: "replace" });
        for (let i = 0; i < size.snapshots; i++) {
          const page = (await store.listPages(site.id))[0] as Page;
          await store.updatePage({ ...page, title: `Edit ${i}` });
          await store.createSnapshot(site.id, { actor, reason: "agentMutation" });
        }
        const { pages, max, requests } = measuredPages({ sql, blobs }, site.id, LIMITS);
        const to = await localStore();
        const result = await pull(to, pages, { siteId: site.id, objects: LIMITS.rows });
        expect(result.nodes.inserted).toBe(bundle.nodes.length);
        expect(result.snapshots).toBe(size.snapshots);
        const body = Math.max(...bundle.nodes.map((n) => Buffer.byteLength(n.body)));
        seen.push({ max: { ...max }, requests: requests(), body });
        // Today's bundle still carries this site, so nothing refuses it; a Free Worker's calls would.
        const refused = (limits?: BundleLimits) =>
          bundleOverLimit(sql, site.id, "cloudhal.site-bundle@1", limits);
        expect(await refused()).toBeUndefined();
        expect(await refused({ ...CLOUDFLARE_LIMITS, calls: 1_000 })).toBe(
          `${bundle.nodes.length} nodes in one snapshot`,
        );
        expect(await refused({ ...CLOUDFLARE_LIMITS, memoryBytes: 1_000 })).toMatch(/^over /);
        // The dearest objects are the ones that are nowhere: both keys of each are looked up.
        const nowhere = Array.from({ length: LIMITS.rows }, (_, i) => String(i).padStart(64, "0"));
        await pages.objects({ buckets: [], bodies: nowhere });
        expect(max.objects.calls).toBe(2 * LIMITS.rows + 1);
      }
      const [small, large] = seen as [Seen, Seen];
      expect(large.requests).toBeGreaterThan(small.requests * 1.8);
      const calls = ({ max }: Seen) =>
        Object.fromEntries(Object.entries(max).map(([call, cost]) => [call, cost.calls]));
      expect(calls(large)).toEqual(calls(small));
      expect(calls(large)).toEqual({
        head: 2,
        nodes: 3,
        refs: 2,
        snapshots: 4,
        objects: LIMITS.rows + 1,
        ledger: 3,
      });
      // With the real limits: 200 bodies under two keys, two reads of the records, the last import.
      expect(2 * PAGE_LIMITS.rows + 3).toBeLessThan(1_000);
      for (const call of ["head", "nodes", "refs", "ledger"] as const)
        expect(large.max[call], call).toEqual(small.max[call]);
      for (const bytes of ["largest", "held"] as const) {
        // Counts in the trees have a digit more at most: some 2%, for a site twice as large.
        expect(large.max.snapshots[bytes]).toBeLessThan(small.max.snapshots[bytes] * 1.05);
        expect(large.max.snapshots[bytes]).toBeGreaterThan(small.max.snapshots[bytes] * 0.95);
      }
      expect(large.max.nodes.held).toBeLessThan(LIMITS.bytes * 1.2);
      // Which bodies share a request is chance (they come by hash), so the two sites are held to the
      // limit and not to each other: the answer fills it, and the bodies read with the last one that
      // fitted are held too.
      for (const { max, body } of [small, large]) {
        expect(max.objects.largest).toBeGreaterThan(LIMITS.bytes * 0.9);
        expect(max.objects.largest).toBeLessThanOrEqual(LIMITS.bytes);
        expect(max.objects.held).toBeLessThan(LIMITS.bytes * 1.1 + AT_ONCE * body);
      }
      // One row, larger than the page: a header with a full tree.
      expect(large.max.snapshots.held).toBeLessThan(25_000);
    });
  });
}

costSuite(SQLITE_LABEL, sqliteBackend(false));
onMiniflare(D1_LABEL, () => costSuite(D1_LABEL, d1Backend()));
