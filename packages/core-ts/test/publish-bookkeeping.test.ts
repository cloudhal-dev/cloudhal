/**
 * #248: a publish rewrites the site node's live pointer, rev and updatedAt. `diffSnapshots` (MCP
 * `diff_snapshots`) left that in, as a "changed" site node `diff_node` cannot explain, while
 * `pendingChanges` (the publish approval) left it out. Both leave it out now, and both still list
 * a real settings change.
 */
import type { Actor, Site } from "@cloudhal/core-contracts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { seedStarterSite } from "../src/seed.ts";
import { onlyBookkeeping } from "../src/store/publish-bookkeeping.ts";
import { diffNodeRefs, SiteGraphStore } from "../src/store.ts";

const human: Actor = { kind: "human", id: "user_01HZX8K3Q9CD", name: "Halil" };

describe("publish bookkeeping in diffs (#248)", () => {
  let store: SiteGraphStore;
  let site: Site;
  let live: string;

  const snapshot = async () =>
    (await store.createSnapshot(site.id, { actor: human, reason: "publish" })).id;
  const current = async () => (await store.getSite(site.id)) as Site;
  const siteChanges = (d: { changed: { after: { kind: string } }[] }) =>
    d.changed.filter((c) => c.after.kind === "site");

  beforeEach(async () => {
    store = new SiteGraphStore({
      sql: await BetterSqlite3Driver.open(":memory:"),
      blobs: new MemoryBlobStore(),
    });
    await store.init();
    site = await seedStarterSite(store, { name: "Desk", slug: "desk" });
    live = await snapshot();
    await store.publish(site, live);
  });

  it("diff_snapshots leaves out a site node that a publish only re-pointed", async () => {
    const draft = await snapshot();
    // The two site nodes really differ: the draft's has the live pointer and a newer rev.
    const [a, b] = await Promise.all([store.getSnapshot(live), store.getSnapshot(draft)]);
    expect(siteChanges(diffNodeRefs(a?.nodes ?? [], b?.nodes ?? []))).toHaveLength(1);
    const diff = await store.diffSnapshots(live, draft);
    expect(siteChanges(diff)).toEqual([]);
    expect(diff).toEqual({ added: [], removed: [], changed: [] });
    expect(await store.pendingChanges(site.id)).toEqual(diff);
  });

  it("still lists a real settings change, in both diffs", async () => {
    await store.updateSite({ ...(await current()), name: "Desk & Co" });
    const draft = await snapshot();
    expect(siteChanges(await store.diffSnapshots(live, draft))).toHaveLength(1);
    expect(siteChanges(await store.pendingChanges(site.id))).toHaveLength(1);
  });

  it("onlyBookkeeping compares everything but the live pointer, rev and updatedAt", async () => {
    const s = await current();
    const bumped = {
      ...s,
      publishedSnapshotId: "snap_OTHER0000000000000000",
      rev: s.rev + 3,
      updatedAt: "2030-01-01T00:00:00Z",
    };
    expect(onlyBookkeeping(s, bumped)).toBe(true);
    expect(onlyBookkeeping(s, { ...bumped, name: "Other" })).toBe(false);
  });
});
