/**
 * RFC-0059 §4.4 (#677): copies of a site whose snapshots were folded, in both bundle formats and
 * both directions: folded snapshots stay behind and the chain has no hole; a target's folds stay,
 * except the snapshot its site node is about to point production at.
 */
import type { Site } from "@cloudhal/core-contracts";
import { MemoryBlobStore, type SqlDriver } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { nodeHistory } from "../src/node-history.ts";
import { SiteGraphStore } from "../src/store.ts";
import { copySite, exportSite, importSite, type SiteBundle } from "../src/sync.ts";
import { DAY, foldedSession, person, SquashWorld } from "../src/testing-squash-kit.ts";
import { racingDriver } from "../src/testing-taxonomy.ts";

describe("copies of a site with squashed snapshots", () => {
  let sql: BetterSqlite3Driver;
  let blobs: MemoryBlobStore;
  const here = { sql: () => sql, blobs: () => blobs };
  const pair = () => ({ sql, blobs });
  const refusal = (snapshotId: string, squashedInto: string) => ({
    code: "snapshot_squashed",
    details: { snapshotId, squashedInto },
  });

  beforeEach(async () => {
    sql = await BetterSqlite3Driver.open(":memory:");
    blobs = new MemoryBlobStore();
    await new SiteGraphStore({ sql, blobs }).init();
  });

  it("a copy leaves it behind, in both formats, and the chain has no hole", async () => {
    const { w, a, b, c, live, draft } = await foldedSession(here, "copy");
    const parentOfFirst = (await w.store.snapshotRefs.header(a))?.parentId;
    for (const format of ["cloudhal.site-bundle@1", "cloudhal.site-bundle@2"] as const) {
      const bundle: SiteBundle = await exportSite(pair(), w.siteId, { format });
      const ids = bundle.snapshots.map((s) => s.id);
      expect(ids).not.toContain(a);
      expect(ids).not.toContain(b);
      const row = bundle.snapshots.find((s) => s.id === c);
      expect(row?.parent_id ?? undefined).toBe(parentOfFirst);
      expect(JSON.parse(row?.body ?? "{}").parentId).toBe(parentOfFirst);
      const sql = await BetterSqlite3Driver.open(":memory:");
      const blobs = new MemoryBlobStore();
      const store = new SiteGraphStore({ sql, blobs });
      await store.init();
      await importSite({ sql, blobs }, bundle);
      expect(await store.snapshotRefs.refs(c)).toEqual(await w.store.snapshotRefs.refs(c));
      const back = await store.rollback((await store.getSite(w.siteId)) as Site, c, person);
      expect(back.site.publishedSnapshotId).toBe(c);
      // Every version in the copy's history can be read there.
      const { entries } = await nodeHistory(sql, w.siteId, (await w.page()).id);
      expect(entries.map((e) => e.snapshotId)).toEqual(expect.arrayContaining([draft, live, c]));
      await sql.close();
    }
  });

  it("an import into a site that folded keeps the folds, but gets its live snapshot back whole", async () => {
    const { w, a, b, c, live } = await foldedSession(here, "pull");
    // The other installation has every snapshot, and has published one this one folded.
    const other = { sql: await BetterSqlite3Driver.open(":memory:"), blobs };
    const theirs = new SiteGraphStore({ ...other, now: () => new Date(w.now) });
    await theirs.init();
    await w.setting(undefined);
    const bundle = await exportSite(pair(), w.siteId);
    const target = JSON.parse(bundle.snapshots.find((s) => s.id === c)?.body ?? "{}");
    const at = async (id: string) => {
      const { squashedInto: _, ...header } = JSON.parse((await w.row(id)).body);
      return { ...header, nodes: target.nodes };
    };
    const rows = await Promise.all(
      [a, b].map(async (id) => {
        const body = await at(id);
        const parent_id = body.parentId ?? null;
        const row = { id, site_id: w.siteId, parent_id, site_rev: body.siteRev };
        return { ...row, created_at: body.createdAt, body: JSON.stringify(body) };
      }),
    );
    const full: SiteBundle = { ...bundle, snapshots: [...rows, ...bundle.snapshots] };
    await importSite(other, full);
    expect(await theirs.snapshotRefs.refs(a)).toHaveLength(target.nodes.length);
    // Same live snapshot: the folds stay.
    await copySite(other, pair(), w.siteId, { mode: "replace" });
    expect(await w.into(a, b)).toEqual([c, c]);
    // They publish the folded one: it comes back, as a snapshot that was live.
    await theirs.publish((await theirs.getSite(w.siteId)) as Site, a);
    await expect(
      importSite(pair(), await exportSite(pair(), w.siteId), { mode: "replace" }),
    ).resolves.toBeDefined();
    const bare = { ...(await exportSite(other, w.siteId)), snapshots: [] };
    await expect(importSite(pair(), bare, { mode: "replace" })).rejects.toMatchObject(
      refusal(a, c),
    );
    await copySite(other, pair(), w.siteId, { mode: "replace" });
    expect(await w.into(a, b)).toEqual([null, c]);
    expect((await w.row(a)).published).toBe(1);
    expect((await w.site()).publishedSnapshotId).toBe(a);
    expect(await w.store.snapshotRefs.refs(a)).toEqual(await theirs.snapshotRefs.refs(a));
    await w.setting("P30D");
    w.now += 2 * DAY;
    await w.released();
    expect(await w.squash()).not.toHaveProperty("busy");
    await w.sweep();
    expect(await w.into(a, b, live)).toEqual([null, c, null]);
    expect(await w.store.snapshotRefs.refs(a)).toHaveLength(target.nodes.length);
    await other.sql.close();
  });

  it("a fold between an import's plan and its write stops it; the rerun brings the nodes back", async () => {
    const w = await SquashWorld.make(here, "race");
    const [a, b] = (await w.edits("One", "Two")) as [string, string];
    const other = { sql: await BetterSqlite3Driver.open(":memory:"), blobs };
    const theirs = new SiteGraphStore({ ...other, now: () => new Date(w.now) });
    await theirs.init();
    await copySite(pair(), other, w.siteId);
    await theirs.publish((await theirs.getSite(w.siteId)) as Site, a);
    w.now += 31 * DAY;
    const racing = racingDriver(sql, async () => {
      expect(await w.squash()).toMatchObject({ folded: 1 });
    });
    const copy = (to: SqlDriver) =>
      copySite(other, { sql: to, blobs }, w.siteId, { mode: "replace", history: "target" });
    await expect(copy(racing)).rejects.toMatchObject({ code: "gc_in_progress" });
    expect(await w.into(a, b)).toEqual([b, null]);
    expect((await w.site()).publishedSnapshotId).toBeUndefined();
    await copy(sql);
    expect(await w.into(a, b)).toEqual([null, null]);
    expect((await w.site()).publishedSnapshotId).toBe(a);
    await other.sql.close();
  });
});
