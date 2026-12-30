/**
 * RFC-0063 phase 3 (#980): the refs an import reads and writes are those of the history's distinct
 * tree records, whatever its snapshots times their nodes are. Counted in what `JSON.parse` makes
 * and `JSON.stringify` takes, at two sizes, beside the import from before (`import-oracle/`).
 */
import type { Page } from "@cloudhal/core-contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seedStarterSite } from "../src/seed.ts";
import { exportSite, importSite, type SiteBundleV2 } from "../src/sync.ts";
import { localStore, redirectRow } from "./export-pages-kit.ts";
import { importSiteBefore } from "./import-oracle/plan.ts";

const actor = { kind: "agent" as const, id: "agt_cost00000002", name: "cost" };

async function history(size: { nodes: number; snapshots: number }): Promise<SiteBundleV2> {
  const from = await localStore();
  const site = await seedStarterSite(from.store, { name: "Cost", slug: "cost" });
  const start = await exportSite(from, site.id);
  for (let i = start.nodes.length; i < size.nodes; i++)
    start.nodes.push(await redirectRow(site.id, i));
  await importSite(from, start, { mode: "replace" });
  for (let i = 0; i < size.snapshots; i++) {
    const page = (await from.store.listPages(site.id))[0] as Page;
    await from.store.updatePage({ ...page, title: `Edit ${i}` });
    await from.store.createSnapshot(site.id, { actor, reason: "agentMutation" });
  }
  return exportSite(from, site.id, { format: "cloudhal.site-bundle@2" });
}

/** The refs in lists that `run` parses and writes out. */
async function refsHandled(run: () => Promise<unknown>) {
  const lists = (v: unknown): number => {
    const { refs, nodes } = (v ?? {}) as { refs?: unknown; nodes?: unknown };
    return (Array.isArray(refs) ? refs.length : 0) + (Array.isArray(nodes) ? nodes.length : 0);
  };
  const { parse, stringify } = JSON;
  const seen = { parsed: 0, written: 0 };
  vi.spyOn(JSON, "parse").mockImplementation((text, reviver) => {
    const value = parse(text, reviver);
    seen.parsed += lists(value);
    return value;
  });
  vi.spyOn(JSON, "stringify").mockImplementation(((value: unknown, ...rest: []) => {
    seen.written += lists(value);
    return stringify(value, ...rest);
  }) as typeof JSON.stringify);
  try {
    await run();
  } finally {
    vi.restoreAllMocks();
  }
  return seen;
}

afterEach(() => vi.restoreAllMocks());

describe("the refs an import handles (#980)", () => {
  it("are those of the distinct records, at two sizes", { timeout: 120_000 }, async () => {
    for (const size of [
      { nodes: 400, snapshots: 10 },
      { nodes: 800, snapshots: 20 },
    ]) {
      const bundle = await history(size);
      const distinct = Object.values(bundle.buckets)
        .map((text) => (JSON.parse(text) as { refs: unknown[] }).refs.length)
        .reduce((a, b) => a + b, 0);
      const all = size.nodes * size.snapshots;
      expect(bundle.snapshots.reduce((n, s) => n + (s.node_count ?? 0), 0)).toBe(all);
      // One bucket of a few refs per edit.
      expect(distinct).toBeLessThan(size.nodes + size.snapshots * 12);
      const to = await localStore();
      const now = await refsHandled(() => importSite(to, bundle));
      expect(now).toEqual({ parsed: distinct, written: distinct });
      const again = await refsHandled(() => importSite(to, bundle));
      expect(again).toEqual({ parsed: distinct, written: 0 });
      const then = await localStore();
      const before = await refsHandled(() => importSiteBefore(then, bundle));
      expect(before.parsed).toBeGreaterThanOrEqual(3 * all);
      expect(before.written).toBeGreaterThanOrEqual(all);
    }
  });
});
