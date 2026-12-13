/**
 * RFC-0059 §1.5 (phase 1a, #671): snapshot reads by what the caller needs. Headers come without
 * refs, one ref or a filtered set comes out of SQLite (`json_remove`, `json_each`), and metadata
 * filters use migration 0042's indexed generated columns. Run on better-sqlite3 and Miniflare D1,
 * since the JSON functions and generated columns go through D1's binding.
 */
import type { ContentEntry } from "@cloudhal/core-contracts";
import { MemoryBlobStore, type SqlDriver } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { createMiniflareD1, onMiniflare } from "@cloudhal/storage/testing";
import { afterAll, describe, expect, it } from "vitest";
import { NotFoundError, SiteGraphStore, seedStarterSite } from "../src/index.ts";

const agent = { kind: "agent" as const, id: "agt_snaprefs001", name: "refs" };

function refsSuite(name: string, open: () => Promise<SqlDriver>) {
  describe(`SnapshotRefs (${name})`, () => {
    async function setup() {
      const sql = await open();
      const store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
      await store.init();
      const site = await seedStarterSite(store, { name: "Refs", slug: "refs" });
      const entry = (await store.listContentEntries(site.id))[0] as ContentEntry;
      const first = await store.createSnapshot(site.id, { actor: agent, reason: "agentMutation" });
      return { sql, store, refs: store.snapshotRefs, site, entry, first };
    }

    it("reads a header without refs, scoped to its site", async () => {
      const { refs, site, first } = await setup();
      const header = await refs.header(first.id);
      expect(header).toEqual(
        Object.fromEntries(Object.entries(first).filter(([k]) => k !== "nodes")),
      );
      expect(header && "nodes" in header).toBe(false);
      expect(await refs.headerOf(site.id, first.id)).toEqual(header);
      expect(await refs.headerOf("site_other0000001", first.id)).toBeUndefined();
      expect(await refs.header("snap_missing00001")).toBeUndefined();
    });

    it("reads one ref, refs by kind or id, and tells a missing snapshot from no match", async () => {
      const { refs, entry, first } = await setup();
      expect(await refs.ref(first.id, entry.id)).toEqual(
        first.nodes.find((n) => n.id === entry.id),
      );
      expect(await refs.ref(first.id, "ent_missing000001")).toBeUndefined();
      expect(await refs.refs(first.id)).toEqual(first.nodes);
      const entries = first.nodes.filter((n) => n.kind === "contentEntry");
      expect(await refs.refs(first.id, { kinds: ["contentEntry"] })).toEqual(entries);
      const two = entries.slice(0, 2).map((n) => n.id);
      expect(await refs.refs(first.id, { kinds: ["contentEntry"], ids: two })).toEqual(
        entries.slice(0, 2),
      );
      expect(await refs.refs(first.id, { kinds: ["redirect"], ids: two })).toEqual([]);
      expect(await refs.refs("snap_missing00001", { kinds: ["page"] })).toBeUndefined();
      expect(await refs.refs("snap_missing00001")).toBeUndefined();
    });

    it("diffs two snapshots, or everything against nothing", async () => {
      const { store, refs, site, entry, first } = await setup();
      await store.updateContentEntry({ ...entry, title: "Changed" });
      const second = await store.createSnapshot(site.id, { actor: agent, reason: "agentMutation" });
      const diff = await refs.diff(first.id, second.id);
      expect(diff.added).toEqual([]);
      expect(diff.removed).toEqual([]);
      expect(diff.changed.map((c) => c.after.id)).toContain(entry.id);
      expect((await refs.diff(undefined, first.id)).added).toEqual(first.nodes);
      await expect(refs.diff("snap_missing00001", first.id)).rejects.toBeInstanceOf(NotFoundError);
    });

    it("filters headers on the indexed metadata columns, newest first", async () => {
      const { store, refs, site, first } = await setup();
      const before = await store.createSnapshot(site.id, {
        actor: agent,
        reason: "manual",
        metadata: { "cloudhal.migration": "0002-tags", "cloudhal.migration.phase": "before" },
      });
      const after = await store.createSnapshot(site.id, {
        actor: agent,
        reason: "manual",
        metadata: {
          "cloudhal.migration": "0002-tags",
          "cloudhal.migration.id": before.id,
          "cloudhal.migration.phase": "after",
        },
      });
      const ids = (h: { id: string }[]) => h.map((s) => s.id);
      expect(ids(await refs.headers(site.id, { migration: "0002-tags" }))).toEqual([
        after.id,
        before.id,
      ]);
      expect(ids(await refs.headers(site.id, { migrationId: before.id }))).toEqual([after.id]);
      expect(ids(await refs.headers(site.id, { reason: "agentMutation" }))).toEqual([first.id]);
      expect(ids(await refs.headers(site.id, { reason: "manual", limit: 1 }))).toEqual([after.id]);
      expect(await refs.headers(site.id, { runId: "run_none000000001" })).toEqual([]);
      expect(ids(await refs.headers(site.id))).toEqual([after.id, before.id, first.id]);
    });

    it("answers metadata lookups from an index, not a scan of the bodies", async () => {
      const { sql } = await setup();
      const plan = await sql.all<{ detail: string }>(
        "EXPLAIN QUERY PLAN SELECT id FROM snapshots WHERE site_id = ? AND run_id = ? LIMIT 1",
        ["s", "r"],
      );
      expect(plan.map((r) => r.detail).join(" ")).toContain("snapshots_site_run");
    });
  });
}

refsSuite("better-sqlite3", () => BetterSqlite3Driver.open(":memory:"));

onMiniflare("Cloudflare D1 (Miniflare)", () => {
  let d1: Awaited<ReturnType<typeof createMiniflareD1>> | undefined;
  refsSuite("Cloudflare D1 (Miniflare)", async () => {
    await d1?.dispose();
    d1 = await createMiniflareD1();
    return new D1Driver(d1.db);
  });
  afterAll(async () => {
    await d1?.dispose();
  });
});
