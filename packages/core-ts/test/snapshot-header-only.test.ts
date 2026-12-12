/**
 * RFC-0059 phase 1b-3 (#685): a snapshot row with a tree stores its header only, on better-sqlite3.
 *
 * - An agent edit's row is a small header whose size does not grow with the site (N = 50 and 500).
 * - The v1 reads (`getSnapshot`, `latestSnapshot`, `listSnapshots`, `snapshotRefs.many`) and the
 *   `@1` export rebuild `nodes` from the tree.
 * - The built-in automations read the live refs from the tree.
 * - `snapshotFormat` answers `tree/1` only once no row is left to convert, invalid or inline.
 * The backfill's strip pass and every writer's rows are covered by `snapshot-backfill.test.ts`,
 * `sync-bundle-v2.test.ts`, `snapshot-trees.test.ts` and the releases suite.
 */
import type { ContentEntry, SnapshotV1 } from "@cloudhal/core-contracts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import { graphBuiltinSources } from "../src/automations.ts";
import { SiteGraphStore, seedStarterSite, snapshotFormat } from "../src/index.ts";
import { exportSite } from "../src/sync.ts";
import { asUntreedRows, hasInlineNodes, withInlineNodes } from "./legacy-rows.ts";

const agent = { kind: "agent" as const, id: "agt_headers0001", name: "headers" };

async function setup(redirects = 0) {
  const sql = await BetterSqlite3Driver.open(":memory:");
  const blobs = new MemoryBlobStore();
  const store = new SiteGraphStore({ sql, blobs });
  await store.init();
  const site = await seedStarterSite(store, { name: "Headers", slug: "headers" });
  for (let i = 0; i < redirects; i++)
    await store.createRedirect({
      siteId: site.id,
      from: `/old/${i}`,
      to: "/about",
      status: 301,
      match: "exact",
      reason: "manual",
    });
  return { sql, blobs, store, site };
}

const bodyOf = async (sql: BetterSqlite3Driver, id: string) =>
  (await sql.get<{ body: string }>("SELECT body FROM snapshots WHERE id = ?", [id]))?.body ?? "";

/** The row an agent edit writes after a first snapshot, on a site with `n` extra nodes. */
async function editRow(n: number) {
  const { sql, store, site } = await setup(n);
  await store.createSnapshot(site.id, { actor: agent, reason: "agentMutation" });
  const entry = (await store.listContentEntries(site.id))[0] as ContentEntry;
  await store.updateContentEntry({ ...entry, title: "An agent's edit" });
  const snap = await store.createSnapshot(site.id, { actor: agent, reason: "agentMutation" });
  return { sql, store, snap, body: await bodyOf(sql, snap.id) };
}

describe("header-only snapshot rows (#685)", () => {
  it("an agent edit writes a small header whose size does not grow with the site", async () => {
    const small = await editRow(50);
    const large = await editRow(500);
    expect(large.snap.nodes.length - small.snap.nodes.length).toBe(450);
    for (const { sql, store, snap, body } of [small, large]) {
      expect(JSON.parse(body)).not.toHaveProperty("nodes");
      expect(await hasInlineNodes(sql, snap.id)).toBe(false);
      expect(new TextEncoder().encode(body).length).toBeLessThan(2048);
      expect(await store.getSnapshot(snap.id)).toEqual(snap);
    }
    // Ids are fixed-length, so the two headers differ by a few digits at most.
    expect(Math.abs(large.body.length - small.body.length)).toBeLessThan(16);
  });

  it("the v1 reads and the @1 export rebuild nodes from the tree", async () => {
    const { sql, blobs, store, site } = await setup();
    const a = await store.createSnapshot(site.id, { actor: agent, reason: "agentMutation" });
    const entry = (await store.listContentEntries(site.id))[0] as ContentEntry;
    await store.updateContentEntry({ ...entry, title: "Second" });
    const b = await store.createSnapshot(site.id, { actor: agent, reason: "agentMutation" });
    expect(await hasInlineNodes(sql, a.id)).toBe(false);
    expect(await store.getSnapshot(a.id)).toEqual(a);
    expect(await store.latestSnapshot(site.id)).toEqual(b);
    expect(await store.listSnapshots(site.id)).toEqual([b, a]);
    expect(await store.snapshotRefs.many([b.id, "snap_nothere00001", a.id, b.id])).toEqual([
      b,
      undefined,
      a,
      b,
    ]);
    const bundle = await exportSite({ sql, blobs }, site.id);
    expect(bundle.snapshots.map((r) => JSON.parse(r.body) as SnapshotV1)).toEqual([a, b]);

    // Mixed rows read the same: one before trees, one from 0.14–0.16 (tree and nodes).
    await asUntreedRows(store, sql, [a.id]);
    await withInlineNodes(store, sql, [b.id]);
    expect(await store.listSnapshots(site.id)).toEqual([b, a]);
    expect(await store.snapshotRefs.many([a.id, b.id])).toEqual([a, b]);
    const again = await exportSite({ sql, blobs }, site.id);
    expect(again.snapshots.map((r) => JSON.parse(r.body) as SnapshotV1)).toEqual([a, b]);
  });

  it("the automations read the live refs from a header-only snapshot", async () => {
    const { sql, blobs, store, site } = await setup();
    const snap = await store.createSnapshot(site.id, { actor: agent, reason: "publish" });
    const live = await store.publish(site, snap.id);
    expect(live.publishedSnapshotId).toBe(snap.id);
    expect(await hasInlineNodes(sql, snap.id)).toBe(false);
    const sources = graphBuiltinSources({ sql, blobs });
    const input = { siteId: site.id, cutoff: "2999-01-01T00:00:00.000Z", limit: 100 };
    const page = await sources.staleEntries({ ...input, now: new Date() });
    const entries = snap.nodes.filter((n) => n.kind === "contentEntry").length;
    expect(entries).toBeGreaterThan(0);
    expect(page?.scanned).toBe(entries);
    // The same answer from the row as written before trees.
    await asUntreedRows(store, sql, [snap.id]);
    expect(await sources.staleEntries({ ...input, now: new Date() })).toEqual(page);
  });

  it("answers tree/1 only once no row is left to convert, invalid or with inline nodes", async () => {
    const { sql, store, site } = await setup();
    const snap = await store.createSnapshot(site.id, { actor: agent, reason: "agentMutation" });
    expect(await snapshotFormat(sql, site.id)).toBe("tree/1");
    await withInlineNodes(store, sql, [snap.id]);
    expect(await snapshotFormat(sql, site.id)).toBeUndefined();
    await asUntreedRows(store, sql, [snap.id]);
    expect(await snapshotFormat(sql, site.id)).toBeUndefined();
    await sql.run(
      "UPDATE snapshots SET root = 'invalid', body = json_remove(body, '$.nodes') WHERE id = ?",
      [snap.id],
    );
    expect(await snapshotFormat(sql, site.id)).toBeUndefined();
    expect(await snapshotFormat(sql, "site_nothere00001")).toBe("tree/1");
  });

  it("finds inline and invalid rows through migration 0049's partial indexes", async () => {
    const { sql, site } = await setup();
    const plan = async (q: string, params: unknown[]) =>
      (await sql.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${q}`, params as (string | number)[]))
        .map((r) => r.detail)
        .join("\n");
    expect(
      await plan(
        "SELECT 1 FROM snapshots WHERE site_id = ? AND CASE WHEN json_valid(body) THEN json_type(body, '$.nodes') END IS NOT NULL LIMIT 1",
        [site.id],
      ),
    ).toMatch(/snapshots_inline_nodes/);
    // The backfill's strip pass picks its rows the same way.
    expect(
      await plan(
        "UPDATE snapshots SET body = json_remove(body, '$.nodes') WHERE id IN (SELECT id FROM snapshots WHERE site_id = ? AND CASE WHEN json_valid(body) THEN json_type(body, '$.nodes') END IS NOT NULL AND root IS NOT NULL AND root <> 'invalid' LIMIT ?)",
        [site.id, 100],
      ),
    ).toMatch(/snapshots_inline_nodes/);
    expect(
      await plan("SELECT 1 FROM snapshots WHERE site_id = ? AND root = 'invalid' LIMIT 1", [
        site.id,
      ]),
    ).toMatch(/snapshots_invalid/);
    expect(
      await plan(
        "SELECT site_id FROM snapshots WHERE root IS NULL UNION SELECT site_id FROM snapshots WHERE CASE WHEN json_valid(body) THEN json_type(body, '$.nodes') END IS NOT NULL AND root <> 'invalid' LIMIT ?",
        [20],
      ),
    ).toMatch(/snapshots_untreed[\s\S]*snapshots_inline_nodes/);
  });
});
