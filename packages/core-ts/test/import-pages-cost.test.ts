/**
 * RFC-0063 "Phases" (#986): what one request of a push in pages costs does not grow with the site.
 * A counting store takes two sites, one twice the other, with small page limits: the same calls
 * (writes to the blob store too), and bytes that the limits bound.
 */
import type { Page } from "@cloudhal/core-contracts";
import { onMiniflare } from "@cloudhal/storage/testing";
import { afterAll, describe, expect, it } from "vitest";
import { PAGE_LIMITS, type PageLimits } from "../src/export-pages/index.ts";
import { type ImportRequests, type ObjectsUpload, siteImports } from "../src/import-pages/index.ts";
import { FIELDS_SUPPORTED } from "../src/references/definitions.ts";
import { SiteGraphStore } from "../src/store.ts";
import type { StoragePair } from "../src/sync.ts";
import { nodeInserts } from "../src/sync-nodes.ts";
import type { StoreFactory } from "../src/testing.ts";
import { counted, putBody, type RequestCost, redirectRow } from "./export-pages-kit.ts";
import { type ImportCall, localStore, push, richSite } from "./import-pages-kit.ts";
import { D1_LABEL, d1Backend, SQLITE_LABEL, sqliteBackend } from "./store-backends.ts";

const actor = { kind: "agent" as const, id: "agt_cost00000001", name: "cost" };
const LIMITS: PageLimits = { bytes: 12_000, rows: 20, refs: 200 };
/** Enough nodes that a tree has all its 256 buckets: a snapshot's row then grows no more. */
const SIZES = [
  { nodes: 1_500, snapshots: 5 },
  { nodes: 3_000, snapshots: 10 },
] as const;
/** For the calls alone, which Miniflare's D1 answers slowly. */
const SMALL_SIZES = [
  { nodes: 300, snapshots: 2 },
  { nodes: 700, snapshots: 4 },
] as const;

type Costs = Record<ImportCall, RequestCost>;

/** `imports` over a counting store, with the largest cost of one request, of each kind. */
function measured(to: StoragePair, siteId: string) {
  let now: RequestCost = { calls: 0, largest: 0, held: 0 };
  const zero = () => ({ calls: 0, largest: 0, held: 0 });
  const inner = counted(to, () => now);
  const { blobs } = inner;
  const over: StoragePair = {
    sql: {
      ...inner.sql,
      // A batch is one call; its statements count too, D1 allows a request 1,000 queries.
      batch: async (s) => {
        now.calls += s.length - 1;
        for (const { params = [] } of s)
          for (const p of params) if (typeof p === "string") now.held += p.length;
        return inner.sql.batch(s);
      },
    },
    blobs: Object.assign(Object.create(blobs) as typeof blobs, {
      put: (...args: Parameters<typeof blobs.put>) => {
        now.calls++;
        return to.blobs.put(...args);
      },
      delete: (key: string) => {
        now.calls++;
        return to.blobs.delete(key);
      },
    }),
  };
  const imports = siteImports(over, siteId, {
    limits: LIMITS,
    fieldTypes: FIELDS_SUPPORTED,
    landed: async () => {},
  });
  const max = {} as Costs;
  let requests = 0;
  const on =
    <A extends unknown[], R>(name: ImportCall, call: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      requests++;
      now = zero();
      const answer = await call(...args);
      // One call stores one body. How many share a request is chance (they fill it by size, in the
      // order of their hashes), so only the calls besides them are compared.
      if (name === "objects") now.calls -= (args[1] as ObjectsUpload).bodies?.length ?? 0;
      const most = max[name] ?? zero();
      max[name] = {
        calls: Math.max(most.calls, now.calls),
        largest: Math.max(most.largest, now.largest),
        held: Math.max(most.held, now.held),
      };
      return answer;
    };
  const watched: ImportRequests = {
    start: on("start", imports.start),
    missing: on("missing", imports.missing),
    objects: on("objects", imports.objects),
    nodes: on("nodes", imports.nodes),
    snapshots: on("snapshots", imports.snapshots),
    commit: on("commit", imports.commit),
  };
  return { imports: watched, max, requests: () => requests };
}

function costSuite(
  label: string,
  factory: StoreFactory,
  sizes: typeof SIZES | typeof SMALL_SIZES,
): void {
  describe(`what a request of a push costs (#986): ${label}`, () => {
    afterAll(() => factory.dispose?.());

    it("the same maximum per request at two site sizes", { timeout: 240_000 }, async () => {
      const { sql, blobs } = await factory.create();
      const store = new SiteGraphStore({ sql, blobs });
      await store.init();
      const seen: { max: Costs; requests: number }[] = [];
      for (const size of sizes) {
        const from = await localStore();
        const { siteId } = await richSite(from.store, `cost-${size.nodes}`);
        const rows = [];
        for (let i = 0; i < size.nodes; i++)
          rows.push(
            await redirectRow(siteId, i + size.nodes * 10, { pad: i % 7 === 0 ? 900 : 100 }),
          );
        await from.sql.batch(nodeInserts(rows));
        for (const row of rows) await putBody(from.blobs, row);
        await from.sql.run(
          "INSERT OR REPLACE INTO site_dirty (site_id, node_id, hash, at) VALUES (?, '*', 'x', '2027-01-01T00:00:00.000Z')",
          [siteId],
        );
        for (let i = 0; i < size.snapshots; i++) {
          const page = (await from.store.listPages(siteId))[0] as Page;
          await from.store.updatePage({ ...page, title: `Edit ${i}` });
          await from.store.createSnapshot(siteId, { actor, reason: "agentMutation" });
        }
        const { imports, max, requests } = measured({ sql, blobs }, siteId);
        const to = { sql, blobs, store };
        const run = () => push(from, to, siteId, { limits: LIMITS, imports, mode: "replace" });
        const result = await run();
        expect(result.nodes.inserted).toBeGreaterThan(size.nodes);
        expect(result.snapshots).toBe(size.snapshots);
        // Everything looked at that is there already: the dearest question.
        await sql.run("DELETE FROM snapshots WHERE site_id = ?", [siteId]);
        await sql.run("DELETE FROM snapshot_buckets WHERE site_id = ?", [siteId]);
        expect((await run()).blobs).toBe(0);
        seen.push({ max: { ...max }, requests: requests() });
      }
      const [small, large] = seen as [(typeof seen)[0], (typeof seen)[0]];
      expect(large.requests).toBeGreaterThan(small.requests * 1.8);
      const calls = ({ max }: { max: Costs }) =>
        Object.fromEntries(Object.entries(max).map(([call, cost]) => [call, cost.calls]));
      expect(calls(large)).toEqual(calls(small));
      // `missing` looks at each body with one call, and makes the same few besides.
      const { missing, ...others } = calls(large) as Record<ImportCall, number>;
      expect(missing).toBe(LIMITS.rows + 7);
      expect(others).toEqual({ start: 11, objects: 6, nodes: 11, snapshots: 9, commit: 28 });
      // With the real limits, where a page of nodes and of snapshots has more statements.
      expect(PAGE_LIMITS.rows * 2 + 100).toBeLessThan(1_000);
      if (sizes !== SIZES) return;
      for (const call of ["start", "missing", "objects", "nodes", "snapshots", "commit"] as const)
        for (const bytes of ["largest", "held"] as const) {
          const [a, b] = [small.max[call][bytes], large.max[call][bytes]];
          expect(b, `${call} ${bytes}`).toBeLessThan(a * 1.1 + 200);
        }
    });
  });
}

costSuite(SQLITE_LABEL, sqliteBackend(false), SIZES);
onMiniflare(D1_LABEL, () => costSuite(D1_LABEL, d1Backend(), SMALL_SIZES));
